import { describe, expect, it, vi } from "vitest";

vi.mock("@forge/kvs", () => ({ kvs: {}, WhereConditions: {} }));
vi.mock("@forge/api", () => ({ default: {}, route: () => "", __getRuntime: () => ({}) }));
vi.mock("@forge/llm", () => ({ chat: vi.fn(), list: vi.fn() }));

import { sortItems, summarise, verdictOf } from "../src/assess";
import { stripMarkup } from "../src/confluence";
import { kindOfIssue, kindOfPage } from "../src/jira";
import { buildPrompt } from "../src/prompt";
import { cleanSettings } from "../src/settings";
import { GENESIS, nextEntry, parseId, verifyChain } from "../src/store";
import { collectItems, collectRelatedItems } from "../src/twg";
import type { AuditEntry, ImpactItem } from "../src/types";
import { itemIdOf } from "../src/validate";

const item = (id: string, kind: ImpactItem["kind"], verdict: ImpactItem["verdict"]): ImpactItem => ({ id, source: "jira", kind, title: id, via: [], clauses: [], verdict });

describe("audit chain", () => {
  const build = () => {
    const head = { logHead: GENESIS, logCount: 0 };
    const entries: AuditEntry[] = [];
    for (const detail of ["one", "two", "three"]) {
      const e = nextEntry(head, { actor: "app", action: "decision", itemId: "MED-1", detail }, "2026-12-04T10:00:00.000Z");
      entries.push(e);
      head.logHead = e.hash;
      head.logCount = e.seq;
    }
    return { head, entries };
  };
  it("verifies an untouched trail", () => {
    const { head, entries } = build();
    expect(verifyChain(entries, head)).toBe(true);
  });
  it("detects an edited, removed or reordered entry", () => {
    const { head, entries } = build();
    expect(verifyChain([entries[0]!, { ...entries[1]!, detail: "changed" }, entries[2]!], head)).toBe(false);
    expect(verifyChain([entries[0]!, entries[2]!], head)).toBe(false);
    expect(verifyChain(entries.slice(0, 2), head)).toBe(false);
    expect(verifyChain([entries[1]!, entries[0]!, entries[2]!], head)).toBe(false);
  });
});

describe("classification", () => {
  it("prefers labels, then the issue type", () => {
    expect(kindOfIssue({ issueType: "Task", labels: ["test"], summary: "x" })).toBe("test");
    expect(kindOfIssue({ issueType: "Task", labels: ["Requirement"], summary: "x" })).toBe("requirement");
    expect(kindOfIssue({ issueType: "Task", labels: ["sop"], summary: "x" })).toBe("sop");
    expect(kindOfIssue({ issueType: "Story", labels: [], summary: "x" })).toBe("requirement");
    expect(kindOfIssue({ issueType: "Test Case", labels: [], summary: "x" })).toBe("test");
    expect(kindOfIssue({ issueType: "Task", labels: [], summary: "Update SOP 12" })).toBe("sop");
    expect(kindOfIssue({ issueType: "Task", labels: ["latest"], summary: "x" })).toBe("other");
  });
  it("recognises procedure pages", () => {
    expect(kindOfPage("SOP-012 Design review")).toBe("sop");
    expect(kindOfPage("Design review procedure")).toBe("sop");
    expect(kindOfPage("Meeting notes")).toBe("other");
  });
});

describe("verdicts and summaries", () => {
  it("maps model findings without ever inventing 'unaffected'", () => {
    expect(verdictOf(undefined)).toBe("unassessed");
    expect(verdictOf({ sectionId: "a", status: "ok", reason: "", evidence: [], confidence: 0.9 })).toBe("unaffected");
    expect(verdictOf({ sectionId: "a", status: "outdated", reason: "", evidence: [], confidence: 0.9 })).toBe("affected");
    expect(verdictOf({ sectionId: "a", status: "outdated", reason: "", evidence: [], confidence: 0.3 })).toBe("uncertain");
    expect(verdictOf({ sectionId: "a", status: "uncertain", reason: "", evidence: [], confidence: 0.9 })).toBe("uncertain");
  });
  it("counts what needs review and orders affected items first", () => {
    const items = [item("MED-3", "test", "unaffected"), item("MED-2", "test", "affected"), item("MED-1", "requirement", "unassessed"), item("MED-10", "requirement", "affected")];
    expect(summarise(items)).toBe("2 requirements and 1 test");
    expect(sortItems(items).map((i) => i.id)).toEqual(["MED-10", "MED-2", "MED-1", "MED-3"]);
    expect(summarise([item("MED-3", "sop", "unaffected")])).toBe("no linked items");
  });
});

describe("prompt", () => {
  it("states old and new clause text and lists every item id", () => {
    const text = buildPrompt(
      [{ source: "confluence:1", field: "7.3.2", from: "within 30 days", to: "within 14 days" }, { source: "confluence:1", field: "7.3.4", from: null, to: "new clause" }],
      [{ id: "MED-12", heading: "requirement: Review inputs", level: 0, text: "Review within 30 days", range: [0, 0], complex: false }],
    );
    expect(text).toContain('OLD: "within 30 days"');
    expect(text).toContain('NEW: "within 14 days"');
    expect(text).toContain("7.3.4 was ADDED");
    expect(text).toContain('<item id="MED-12"');
  });
});

describe("input checks", () => {
  it("cleans settings", () => {
    const s = cleanSettings({ label: ' Controlled" OR x', spaces: ["qms", "bad key!"], projects: ["med", "1x"], taskProject: "med", autoTasks: true });
    expect(s.label).toBe("");
    expect(s.spaces).toEqual(["QMS"]);
    expect(s.projects).toEqual(["MED"]);
    expect(s.taskProject).toBe("MED");
    expect(s.autoTasks).toBe(true);
    expect(cleanSettings({ label: "Controlled-Doc" }).label).toBe("controlled-doc");
  });
  it("accepts only well-formed ids", () => {
    expect(parseId("123:5")).toEqual({ pageId: "123", version: 5 });
    expect(parseId("123")).toBeUndefined();
    expect(parseId("a:1")).toBeUndefined();
    expect(itemIdOf("med-12")).toBe("MED-12");
    expect(itemIdOf("page:77")).toBe("page:77");
    expect(itemIdOf("page:x")).toBeUndefined();
  });
  it("strips storage markup", () => {
    expect(stripMarkup("<p>Per <strong>7.3.2</strong> &amp; more</p><p>Next</p>")).toBe("Per 7.3.2 & more\nNext");
  });
});

describe("teamwork graph parsing", () => {
  const node = (key: string) => ({ __typename: "CypherQueryResultNode", id: "n", data: { __typename: "JiraWorkItem", id: `ari:issue/${key}`, key } });
  it("collects work items and what they are linked through", () => {
    const direct = { customQuery: { edges: [{ node: { columns: [{ key: "w", value: node("MED-12") }] } }, { node: { columns: [{ key: "w", value: node("MED-12") }] } }] } };
    expect(collectItems(direct)).toEqual([{ key: "MED-12" }]);
    const related = { customQuery: { edges: [{ node: { columns: [{ key: "r", value: node("MED-31") }, { key: "w", value: node("MED-12") }] } }] } };
    expect(collectRelatedItems(related)).toEqual([{ key: "MED-31", through: "MED-12" }]);
  });
});
