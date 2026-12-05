import { describe, expect, it } from "vitest";
import type { AdfDoc, AdfNode } from "context-diff";
import { citesClause, clausesOf, diffPages, explicitClauseId, issueKeysIn, tidyLinks } from "../src/diff";

const h = (text: string, level = 2): AdfNode => ({ type: "heading", attrs: { level }, content: [{ type: "text", text }] });
const p = (...content: (string | AdfNode)[]): AdfNode => ({
  type: "paragraph",
  content: content.map((c) => (typeof c === "string" ? { type: "text", text: c } : c)),
});
const card = (url: string): AdfNode => ({ type: "inlineCard", attrs: { url } });
const doc = (...content: AdfNode[]): AdfDoc => ({ type: "doc", version: 1, content });

describe("explicitClauseId", () => {
  it("reads numbered and coded headings", () => {
    expect(explicitClauseId("7.3.2 Design inputs")).toBe("7.3.2");
    expect(explicitClauseId("§ 7.3 Design and development")).toBe("7.3");
    expect(explicitClauseId("Clause 7 Records")).toBe("7");
    expect(explicitClauseId("[REQ-12] Retention")).toBe("REQ-12");
    expect(explicitClauseId("REQ-12: Retention")).toBe("REQ-12");
  });
  it("ignores ordinary headings", () => {
    expect(explicitClauseId("Design inputs")).toBeNull();
    expect(explicitClauseId("2026 plan")).toBeNull();
    expect(explicitClauseId(null)).toBeNull();
  });
});

describe("issueKeysIn", () => {
  it("finds keys in text and smart links, without partial matches", () => {
    const keys = issueKeysIn([p("Implemented by MED-12, verified by MED-31 and ", card("https://x.atlassian.net/browse/MED-40?focus=1"))]);
    expect(keys.sort()).toEqual(["MED-12", "MED-31", "MED-40"]);
    expect(issueKeysIn([p("See XMED-12a and med-12")])).toEqual([]);
  });
});

describe("diffPages", () => {
  const before = doc(
    p("Scope of the quality system."),
    h("7.3.2 Design inputs"),
    p("Design inputs are reviewed within 30 days. Implemented by MED-12, verified by MED-31."),
    h("7.3.3 Design outputs"),
    p("Outputs are approved before release. Implemented by MED-14."),
    h("7.5 Old clause"),
    p("To be removed. MED-90."),
  );

  it("reports changed, added and removed clauses with their issue keys", () => {
    const after = doc(
      p("Scope of the quality system."),
      h("7.3.2 Design inputs"),
      p("Design inputs are reviewed within 14 days. Implemented by MED-12, verified by MED-31."),
      h("7.3.3 Design outputs"),
      p("Outputs are approved before release. Implemented by MED-14."),
      h("7.3.4 Design review"),
      p("A review is held at each stage. MED-50."),
    );
    const d = diffPages(before, after);
    expect(d.changes.map((c) => `${c.clauseId}:${c.kind}`).sort()).toEqual(["7.3.2:changed", "7.3.4:added", "7.5:removed"]);
    expect(d.keysByClause.get("7.3.2")!.sort()).toEqual(["MED-12", "MED-31"]);
    expect(d.keysByClause.get("7.5")).toEqual(["MED-90"]);
    expect(d.untouchedKeys).toEqual(["MED-14"]);
    const changed = d.changes.find((c) => c.clauseId === "7.3.2")!;
    expect(changed.before).toContain("30 days");
    expect(changed.after).toContain("14 days");
  });

  it("keeps a clause matched when its heading is reworded but its id stays", () => {
    const after = doc(...before.content.map((n) => (n.type === "heading" && n.content![0]!.text === "7.3.3 Design outputs" ? h("7.3.3 Design and development outputs") : n)));
    const d = diffPages(before, after);
    expect(d.changes.map((c) => `${c.clauseId}:${c.kind}`)).toEqual(["7.3.3:changed"]);
  });

  it("finds nothing when only whitespace differs", () => {
    const after = doc(...before.content.map((n) => (n.type === "paragraph" ? p(`${n.content![0]!.text}  `) : n)));
    expect(diffPages(before, after).changes).toEqual([]);
  });

  it("gives duplicate clause ids distinct keys", () => {
    const ids = clausesOf(doc(h("7.1 A"), p("x"), h("7.1 B"), p("y"))).map((c) => c.id);
    expect(ids).toEqual(["7.1", "7.1#2"]);
  });
});

describe("citesClause", () => {
  it("matches the clause id itself, not longer ids", () => {
    expect(citesClause("per ISO 13485 clause 7.3.2, inputs", "7.3.2")).toBe(true);
    expect(citesClause("see §7.3.", "7.3")).toBe(true);
    expect(citesClause("see 7.3.2", "7.3")).toBe(false);
    expect(citesClause("see 17.3", "7.3")).toBe(false);
    expect(citesClause("REQ-120 applies", "REQ-12")).toBe(false);
    expect(citesClause("REQ-12 applies", "REQ-12")).toBe(true);
  });
});

describe("tidyLinks", () => {
  it("shows a smart link as its issue key, once", () => {
    const site = "https://x.atlassian.net/browse";
    expect(tidyLinks(`Implemented by: MED-1 ${site}/MED-1, MED-2 ${site}/MED-2`)).toBe("Implemented by: MED-1, MED-2");
    expect(tidyLinks(`See ${site}/MED-3?focus=1 and MED-4 ${site}/MED-5.`)).toBe("See MED-3 and MED-4 MED-5.");
    expect(tidyLinks("No links, see https://example.com/browse")).toBe("No links, see https://example.com/browse");
  });
});
