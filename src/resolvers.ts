import api from "@forge/api";
import Resolver from "@forge/resolver";
import { addItem, auditTrail, closeReview, createReviewTasks, headline, outstanding, presentFor, recordDecision, reopenReview, viewAssessment } from "./actions";
import { isReviewTask, needsReview, summarise } from "./assess";
import { getPage, isControlled, userCanViewPage } from "./confluence";
import { fetchIssues } from "./jira";
import { getSettings } from "./settings";
import { allAssessments, assessmentsForIssue, assessmentsForPage, getAssessment, parseId } from "./store";
import { enqueue } from "./trigger";
import { graphConfigured, graphItemsForPage } from "./twg";
import type { Assessment, ClauseChange, ImpactItem } from "./types";
import { issueKeyOf, itemIdOf, pageIdOf } from "./validate";

const resolver = new Resolver();

type Ctx = { accountId?: string; extension?: { content?: { id?: string | number }; issue?: { key?: string } } };
type Payload = Record<string, unknown>;

export interface AssessmentSummary {
  id: string;
  pageId: string;
  pageTitle: string;
  pageUrl?: string;
  fromVersion: number;
  toVersion: number;
  createdAt: string;
  changedBy?: string;
  status: Assessment["status"];
  clauses: string[];
  items: number;
  toReview: number;
  outstanding: number;
  tasks: number;
  summary: string;
}

export function summaryOf(a: Assessment): AssessmentSummary {
  const s: AssessmentSummary = {
    id: a.id,
    pageId: a.pageId,
    pageTitle: a.pageTitle,
    fromVersion: a.fromVersion,
    toVersion: a.toVersion,
    createdAt: a.createdAt,
    status: a.status,
    clauses: a.changes.map((c) => c.clauseId),
    items: a.items.length,
    toReview: a.items.filter(needsReview).length,
    outstanding: outstanding(a).length,
    tasks: a.items.filter((i) => i.taskKey).length,
    summary: summarise(a.items),
  };
  if (a.pageUrl) s.pageUrl = a.pageUrl;
  if (a.changedBy) s.changedBy = a.changedBy;
  return s;
}

const actorOf = (context: unknown) => (context as Ctx).accountId ?? "unknown";

/** The page the user is on: is it controlled, and what did its latest change affect. */
resolver.define("getPageImpact", async ({ context }) => {
  const pageId = pageIdOf((context as Ctx).extension?.content?.id);
  if (!pageId) return { controlled: false };
  const [settings, all] = await Promise.all([getSettings(), assessmentsForPage(pageId)]);
  const controlled = all.length > 0 || (await isControlled(pageId, settings).catch(() => false));
  if (!controlled) return { controlled: false };
  // Always the latest change: closing its review must not swap in an older one. Earlier reviews
  // that are still open are listed under "Earlier changes" and worked from the change register.
  const pick = all[0];
  const assessment = pick ? await presentFor(pick) : undefined;
  // A published version newer than every assessment: say so, the review on screen is not the latest text.
  let unassessed: number | undefined;
  if (all.length) {
    const current = await getPage(pageId).then((p) => p.version).catch(() => 0);
    if (current > Math.max(...all.map((a) => a.toVersion))) unassessed = current;
  }
  console.log(`[ui] getPageImpact ${pageId}: ${all.length} assessment(s), showing ${assessment?.id ?? "none"}${unassessed ? `, v${unassessed} not assessed` : ""}`);
  return {
    controlled: true,
    ...(assessment ? { assessment, headline: headline(assessment) } : {}),
    history: all.map(summaryOf),
    graph: graphConfigured(),
    ...(unassessed ? { unassessed } : {}),
  };
});

resolver.define("getAssessment", async ({ payload }) => {
  const assessment = await viewAssessment((payload as Payload).id);
  return assessment ? { assessment, graph: graphConfigured() } : { error: "Assessment not found, or you can't open its page." };
});

/** Change register: every assessment whose page the user can open, newest first. */
resolver.define("listAssessments", async () => {
  const all = await allAssessments(200);
  const pageIds = [...new Set(all.map((a) => a.pageId))].slice(0, 60);
  const allowed = new Set((await Promise.all(pageIds.map(async (id) => ((await userCanViewPage(id)) ? id : null)))).filter(Boolean));
  return { assessments: all.filter((a) => allowed.has(a.pageId)).map(summaryOf) };
});

export interface IssueImpact {
  assessment: AssessmentSummary;
  item: ImpactItem;
  changes: ClauseChange[];
}

/** Jira issue panel: controlled-document changes that reach this issue. */
resolver.define("getIssueImpact", async ({ context }) => {
  const key = issueKeyOf((context as Ctx).extension?.issue?.key);
  if (!key) return { impacts: [], error: "Couldn't tell which issue this is." };
  const found = await assessmentsForIssue(key);
  const impacts: IssueImpact[] = [];
  let hidden = 0;
  for (const a of found.slice(0, 20)) {
    const item = a.items.find((i) => i.id === key);
    if (!item) continue;
    // Clause text comes from the Confluence page: only for people who can open it.
    if (!(await userCanViewPage(a.pageId))) {
      hidden++;
      continue;
    }
    const mine = a.changes.filter((c) => item.clauses.includes(c.clauseId));
    impacts.push({ assessment: summaryOf(a), item, changes: mine.length ? mine : a.changes });
  }
  console.log(`[ui] getIssueImpact ${key}: ${impacts.length} shown, ${hidden} hidden`);
  return { impacts, hidden };
});

/** Assess the page's latest version now (queued: the model check can take a minute). */
resolver.define("assessNow", async ({ context, payload }) => {
  const pageId = pageIdOf((context as Ctx).extension?.content?.id ?? (payload as Payload).pageId);
  if (!pageId) return { ok: false, reason: "Couldn't tell which page this is." };
  let version: number;
  try {
    version = (await getPage(pageId, undefined, api.asUser())).version;
  } catch {
    return { ok: false, reason: "Page not found, or you can't open it." };
  }
  if (await getAssessment(`${pageId}:${version}`)) return { ok: true, existing: true };
  if (version < 2) return { ok: false, reason: "This is the first version of the page: there is nothing to compare it with yet." };
  await enqueue({ pageId, version, changedBy: actorOf(context) });
  console.log(`[ui] assessNow ${pageId} v${version} queued`);
  return { ok: true, queued: true };
});

/** Mutations need an assessment the user may see. */
async function allowed(payload: Payload): Promise<string | undefined> {
  const id = payload.id;
  return (await viewAssessment(id)) ? (id as string) : undefined;
}
const DENIED = { ok: false, reason: "Assessment not found, or you can't open its page." };

resolver.define("createTasks", async ({ context, payload }) => {
  const id = await allowed(payload as Payload);
  if (!id) return DENIED;
  const raw = (payload as Payload).itemIds;
  const itemIds = (Array.isArray(raw) ? raw : []).flatMap((v) => itemIdOf(v) ?? []);
  const res = await createReviewTasks(id, itemIds, actorOf(context), api.asUser());
  console.log(`[ui] createTasks ${id}`, res.ok ? `${res.created.length} created, ${res.failed.length} failed` : res.reason);
  return res;
});

resolver.define("decide", async ({ context, payload }) => {
  const p = payload as Payload;
  const id = await allowed(p);
  const itemId = itemIdOf(p.itemId);
  if (!id || !itemId) return DENIED;
  if (p.value !== "confirmed" && p.value !== "no-impact") return { ok: false, reason: "Unknown decision." };
  return recordDecision(id, itemId, p.value, typeof p.note === "string" ? p.note : undefined, actorOf(context));
});

resolver.define("closeReview", async ({ context, payload }) => {
  const id = await allowed(payload as Payload);
  return id ? closeReview(id, actorOf(context)) : DENIED;
});

resolver.define("reopenReview", async ({ context, payload }) => {
  const id = await allowed(payload as Payload);
  return id ? reopenReview(id, actorOf(context)) : DENIED;
});

resolver.define("getLog", async ({ payload }) => {
  const id = (payload as Payload).id;
  const trail = parseId(id) ? await auditTrail(id as string) : undefined;
  return trail ?? { entries: [], verified: false, error: "Audit trail not available." };
});

export interface GraphSuggestion {
  key: string;
  title: string;
  issueType: string;
  through?: string;
}

/** Work items Teamwork Graph connects to the page that the assessment doesn't list yet. */
resolver.define("graphSuggestions", async ({ payload }) => {
  const id = await allowed(payload as Payload);
  if (!id) return { suggestions: [], error: DENIED.reason };
  if (!graphConfigured()) return { suggestions: [], error: "Teamwork Graph isn't set up for this app." };
  const a = (await getAssessment(id))!;
  try {
    const known = new Set(a.items.map((i) => i.id));
    const fresh = (await graphItemsForPage(a.pageId)).filter((g) => !known.has(g.key));
    const issues = new Map((await fetchIssues(fresh.map((g) => g.key), api.asUser())).map((i) => [i.key, i]));
    const suggestions: GraphSuggestion[] = fresh.flatMap((g) => {
      const issue = issues.get(g.key);
      return issue && !isReviewTask(issue) ? [{ key: g.key, title: issue.summary, issueType: issue.issueType, ...(g.through ? { through: g.through } : {}) }] : [];
    });
    return { suggestions };
  } catch (e) {
    console.warn(`[ui] graphSuggestions ${id} failed`, String(e));
    return { suggestions: [], error: "Teamwork Graph couldn't be reached. Try again in a moment." };
  }
});

resolver.define("addItem", async ({ context, payload }) => {
  const p = payload as Payload;
  const id = await allowed(p);
  const key = issueKeyOf(p.key);
  if (!id || !key) return DENIED;
  return addItem(id, key, actorOf(context), "teamwork-graph");
});

export const uiResolver = resolver.getDefinitions();
