import { checkClaims, resolveLinkedContent, type ChangeFact, type Finding, type Resolver, type Section } from "context-diff";
import { getPage, pagesCiting, type CitingPage } from "./confluence";
import { citesClause, diffPages } from "./diff";
import { fetchIssues, kindOfIssue, kindOfPage, searchIssues, type Issue } from "./jira";
import { forgeLlm } from "./llm";
import { buildPrompt } from "./prompt";
import { guardVerdict, itemSources, quoteIn } from "./quotes";
import type { Settings } from "./settings";
import { GENESIS } from "./store";
import type { Assessment, ClauseChange, ImpactItem, LlmState, Verdict } from "./types";

// Builds one assessment: what changed between two versions of a controlled page, which Jira
// issues and Confluence pages are traced to the changed clauses, and (optionally) which of them
// the model thinks the change really affects. Tracing is by lookup, never by the model, so an
// item can be judged "not affected" but is never left out.

interface Lookup {
  pageId: string;
  pageTitle: string;
  changes: ClauseChange[];
  keysByClause: Map<string, string[]>;
  projects: string[];
}

type Ref = { id: string; kind: string; title?: string; url?: string };

/** What each finder learned about an item, kept beside the merged refs. */
interface Found {
  issues: Map<string, Issue>;
  pages: Map<string, CitingPage>;
  clauses: Map<string, Set<string>>;
}

function finders(found: Found): Resolver<Lookup>[] {
  const trace = (id: string, clauses: string[]) => {
    const set = found.clauses.get(id) ?? new Set<string>();
    clauses.forEach((c) => set.add(c));
    found.clauses.set(id, set);
  };

  /** Issues named inside a changed clause ("Implemented by MED-12, verified by MED-31"). */
  const clauseLinks: Resolver<Lookup> = {
    name: "clause-links",
    priority: 0,
    async resolve({ keysByClause }) {
      const keys = [...new Set([...keysByClause.values()].flat())];
      const issues = (await fetchIssues(keys)).filter((i) => !isReviewTask(i));
      return issues.map((i): Ref => {
        found.issues.set(i.key, i);
        trace(i.key, [...keysByClause].filter(([, ks]) => ks.includes(i.key)).map(([c]) => c));
        return { id: i.key, kind: "jira:issue", title: i.summary };
      });
    },
  };

  /** Issues whose text or labels cite a changed clause id and name the controlled page. */
  const clauseReferences: Resolver<Lookup> = {
    name: "clause-references",
    priority: 1,
    async resolve({ changes, pageTitle, projects }) {
      const ids = changes.map((c) => c.clauseId).filter((c) => /^[A-Za-z0-9.\-]{2,30}$/.test(c) && /\d/.test(c)).slice(0, 12);
      if (ids.length === 0) return [];
      const scope = projects.length ? `project in (${projects.map((p) => `"${p}"`).join(",")}) AND ` : "";
      const jql = `${scope}(${ids.map((c) => `text ~ "\\"${c}\\""`).join(" OR ")}) ORDER BY updated DESC`;
      const issues = await searchIssues(jql, 30);
      const title = pageTitle.toLowerCase();
      return issues.flatMap((i): Ref[] => {
        const text = `${i.summary}\n${i.description}\n${i.labels.join(" ")}`;
        const cited = ids.filter((c) => citesClause(text, c));
        // A bare "7.3.2" can belong to any standard: the item must also name this document.
        if (isReviewTask(i) || cited.length === 0 || !text.toLowerCase().includes(title)) return [];
        found.issues.set(i.key, i);
        trace(i.key, cited);
        return [{ id: i.key, kind: "jira:issue", title: i.summary }];
      });
    },
  };

  /** Other Confluence pages (SOPs, work instructions) that cite a changed clause of this page. */
  const citingPages: Resolver<Lookup> = {
    name: "citing-pages",
    priority: 1,
    async resolve({ pageId, pageTitle, changes }) {
      const ids = changes.map((c) => c.clauseId).filter((c) => /\d/.test(c));
      const pages = await pagesCiting(pageId, pageTitle, ids);
      return pages.map((p): Ref => {
        const id = `page:${p.id}`;
        found.pages.set(id, p);
        trace(id, p.clauses);
        return { id, kind: "confluence:page", title: p.title, ...(p.url ? { url: p.url } : {}) };
      });
    },
  };

  return [clauseLinks, clauseReferences, citingPages];
}

const MAX_ITEMS = 60;

/** The app's own review tasks cite the document and are linked to the items: never trace them as affected work. */
/** The app's own review tasks: never traced, judged or suggested as affected items. */
export const isReviewTask = (i: Pick<Issue, "labels">) => i.labels.includes("change-impact");

/** Trace the changed clauses to items. Includes issues one link away (the tests of a requirement). */
export async function findItems(lookup: Lookup, siteUrl?: string): Promise<{ items: ImpactItem[]; texts: Map<string, string> }> {
  const found: Found = { issues: new Map(), pages: new Map(), clauses: new Map() };
  const { refs, errors } = await resolveLinkedContent(lookup, finders(found), { limit: MAX_ITEMS });
  for (const e of errors) console.warn(`[assess] finder ${e.resolver} failed`, String(e.error));

  const items: ImpactItem[] = refs.flatMap((ref): ImpactItem[] => {
    const clauses = [...(found.clauses.get(ref.id) ?? [])];
    const issue = found.issues.get(ref.id);
    if (issue) return [issueItem(issue, ref.via, clauses, siteUrl)];
    const page = found.pages.get(ref.id);
    if (!page) return [];
    const item: ImpactItem = { id: ref.id, source: "confluence", kind: kindOfPage(page.title), title: page.title, via: ref.via, clauses, verdict: "unassessed" };
    if (page.url) item.url = page.url;
    return [item];
  });

  // One hop along Jira issue links: a changed requirement's tests and sub-tasks.
  const known = new Set(items.map((i) => i.id));
  const parents = new Map<string, string>();
  for (const item of items) {
    for (const key of found.issues.get(item.id)?.linked ?? []) {
      if (!known.has(key) && !parents.has(key)) parents.set(key, item.id);
    }
  }
  const room = Math.max(0, MAX_ITEMS - items.length);
  if (parents.size && room) {
    try {
      for (const issue of await fetchIssues([...parents.keys()].slice(0, room))) {
        if (isReviewTask(issue)) continue;
        const parent = parents.get(issue.key)!;
        const parentClauses = items.find((i) => i.id === parent)?.clauses ?? [];
        found.issues.set(issue.key, issue);
        items.push({ ...issueItem(issue, ["issue-links"], parentClauses, siteUrl), linkedFrom: parent });
      }
    } catch (e) {
      console.warn("[assess] linked issues lookup failed", String(e));
    }
  }
  // Item text for the model.
  const texts = new Map(items.map((i) => [i.id, found.issues.get(i.id)?.description ?? found.pages.get(i.id)?.text ?? ""]));
  return { items, texts };
}

function issueItem(issue: Issue, via: string[], clauses: string[], siteUrl?: string): ImpactItem {
  const item: ImpactItem = {
    id: issue.key,
    source: "jira",
    kind: kindOfIssue(issue),
    title: issue.summary,
    issueType: issue.issueType,
    status: issue.status,
    project: issue.project,
    via,
    clauses,
    verdict: "unassessed",
  };
  if (siteUrl) item.url = `${siteUrl}/browse/${issue.key}`;
  return item;
}

export function verdictOf(f: Finding | undefined): Verdict {
  if (!f) return "unassessed";
  if (f.status === "ok") return "unaffected";
  if (f.status === "outdated" && f.confidence >= 0.5) return "affected";
  return "uncertain";
}

/** How an item is named in the prompt ("requirement: Title"). */
const headingOf = (i: Pick<ImpactItem, "kind" | "title">) => `${i.kind === "other" ? "item" : i.kind}: ${i.title}`;

/** Ask the model which items the change affects. Items it didn't judge stay "unassessed". */
export async function judge(changes: ClauseChange[], items: ImpactItem[], texts: Map<string, string>, pageId: string): Promise<LlmState> {
  if (items.length === 0) return "ok";
  const facts: ChangeFact[] = changes.map((c) => ({
    source: `confluence:${pageId}`,
    field: c.heading && c.heading !== c.clauseId ? `${c.clauseId} (${c.heading})` : c.clauseId,
    from: c.before ?? null,
    to: c.after ?? null,
  }));
  const sections: Section[] = items.map((i) => ({
    id: i.id,
    heading: headingOf(i),
    level: 0,
    text: (texts.get(i.id) ?? "").slice(0, 2000),
    range: [0, 0],
    complex: false,
  }));
  const { findings, failures } = await checkClaims({ facts, sections, llm: forgeLlm, buildPrompt, batchSize: 5, concurrency: 2 });
  for (const f of failures) console.warn(`[assess] model check failed for ${f.sectionIds.join(",")}`, String(f.error));
  const byId = new Map(findings.map((f) => [f.sectionId, f]));
  const clauseTexts = changes.flatMap((c) => [c.before ?? "", c.after ?? ""]);
  for (const item of items) {
    const f = byId.get(item.id);
    item.verdict = verdictOf(f);
    if (!f) continue;
    item.confidence = f.confidence;
    if (f.reason) item.reason = f.reason.slice(0, 600);
    if (f.suggestedText) item.action = f.suggestedText.slice(0, 400);
    const body = texts.get(item.id) ?? "";
    const heading = headingOf(item);
    const found = f.evidence.filter((e) => quoteIn(e, [item.title, heading, body, ...clauseTexts]));
    if (found.length) item.evidence = found.slice(0, 3).map((e) => e.slice(0, 300));
    item.verdict = guardVerdict(item.verdict, found, itemSources(item.title, heading, body));
    if (item.verdict !== verdictOf(f)) item.quoteNotFound = true;
  }
  const judged = items.filter((i) => i.verdict !== "unassessed").length;
  return judged === items.length ? "ok" : judged === 0 ? "failed" : "partial";
}

export type AssessOutcome =
  | { kind: "assessment"; assessment: Assessment }
  | { kind: "skipped"; reason: string };

/** Compare version `version` of the page with the one before it and build the assessment (not saved). */
export async function buildAssessment(pageId: string, version: number | undefined, settings: Settings, changedBy?: string): Promise<AssessOutcome> {
  const current = await getPage(pageId, version);
  if (current.version < 2) return { kind: "skipped", reason: "This is the first version of the page: there is nothing to compare it with yet." };
  const previous = await getPage(pageId, current.version - 1);
  const diff = diffPages(previous.doc, current.doc);
  if (diff.changes.length === 0) {
    return { kind: "skipped", reason: `Version ${current.version} changed no clause text (formatting or title only).` };
  }
  const lookup: Lookup = { pageId, pageTitle: current.title, changes: diff.changes, keysByClause: diff.keysByClause, projects: settings.projects };
  const { items, texts } = await findItems(lookup, current.siteUrl);
  let llm: LlmState = "off";
  if (settings.useLlm) {
    try {
      llm = await judge(diff.changes, items, texts, pageId);
    } catch (e) {
      console.error("[assess] model check failed", String(e));
      llm = "failed";
    }
  }
  const untouched = diff.untouchedKeys.filter((k) => !items.some((i) => i.id === k));
  const assessment: Assessment = {
    id: `${pageId}:${current.version}`,
    pageId,
    pageTitle: current.title,
    fromVersion: previous.version,
    toVersion: current.version,
    createdAt: new Date().toISOString(),
    changes: diff.changes,
    items: sortItems(items),
    untouchedLinks: untouched.length,
    status: "open",
    llm,
    logHead: GENESIS,
    logCount: 0,
  };
  if (current.url) assessment.pageUrl = current.url;
  if (current.siteUrl) assessment.siteUrl = current.siteUrl;
  if (changedBy) assessment.changedBy = changedBy;
  return { kind: "assessment", assessment };
}

const VERDICT_ORDER: Record<Verdict, number> = { affected: 0, unassessed: 1, uncertain: 2, unaffected: 3 };
const KIND_ORDER = { requirement: 0, test: 1, sop: 2, other: 3 } as const;

export function sortItems(items: ImpactItem[]): ImpactItem[] {
  return [...items].sort(
    (a, b) => VERDICT_ORDER[a.verdict] - VERDICT_ORDER[b.verdict] || KIND_ORDER[a.kind] - KIND_ORDER[b.kind] || a.id.localeCompare(b.id, undefined, { numeric: true }),
  );
}

/** Items a reviewer has to look at: everything except those judged "not affected". */
export function needsReview(item: ImpactItem): boolean {
  return item.verdict !== "unaffected";
}

/** "3 requirements, 2 tests and 1 SOP" for the items that need review. */
export function summarise(items: ImpactItem[]): string {
  const open = items.filter(needsReview);
  const count = (kind: ImpactItem["kind"]) => open.filter((i) => i.kind === kind).length;
  const parts = [
    [count("requirement"), "requirement", "requirements"],
    [count("test"), "test", "tests"],
    [count("sop"), "SOP", "SOPs"],
    [count("other"), "other item", "other items"],
  ] as const;
  const words = parts.filter(([n]) => n > 0).map(([n, one, many]) => `${n} ${n === 1 ? one : many}`);
  if (words.length === 0) return "no linked items";
  return words.length === 1 ? words[0]! : `${words.slice(0, -1).join(", ")} and ${words.at(-1)}`;
}
