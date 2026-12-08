import api from "@forge/api";
import { isReviewTask } from "./assess";
import { createReviewTasks, headline, outstanding, presentFor, recordDecision, viewAssessment } from "./actions";
import { getPage, userCanViewPage } from "./confluence";
import { fetchIssues } from "./jira";
import { summaryOf } from "./resolvers";
import { allAssessments, assessmentsForIssue, assessmentsForPage, getAssessment, parseId } from "./store";
import { enqueue } from "./trigger";
import { graphConfigured, graphItemsForPage } from "./twg";
import type { Assessment } from "./types";
import { issueKeyOf, itemIdOf, pageIdOf } from "./validate";

// Rovo "Impact Analyst" actions. Inputs arrive as top-level payload fields; the context says where
// the user is chatting (a Confluence page, a Jira issue, or nowhere in particular). Everything is
// filtered through what the user can open, and every change lands in the audit trail under their name.

interface ActionContext {
  jira?: { issueKey?: string };
  confluence?: { contentId?: string | number };
  principal?: { accountId?: string };
  accountId?: string;
}
interface ActionPayload {
  pageId?: string | number;
  issueKey?: string;
  assessmentId?: string;
  itemIds?: string;
  itemId?: string;
  decision?: string;
  note?: string;
  context?: ActionContext;
}

function withContext(payload: ActionPayload, context?: ActionContext): ActionPayload {
  return { ...payload, context: { ...payload?.context, ...context } };
}
const pageFrom = (p: ActionPayload) => pageIdOf(p.pageId ?? p.context?.confluence?.contentId);
const issueFrom = (p: ActionPayload) => issueKeyOf(p.issueKey ?? p.context?.jira?.issueKey);
const actorFrom = (p: ActionPayload) => p.context?.principal?.accountId ?? p.context?.accountId ?? "unknown (via Rovo)";

/** Compact, model-friendly view of an assessment. */
function describe(a: Assessment) {
  return {
    assessmentId: a.id,
    page: a.pageTitle,
    pageUrl: a.pageUrl,
    change: `version ${a.fromVersion} to ${a.toVersion}`,
    assessedAt: a.createdAt,
    reviewStatus: a.status,
    headline: headline(a),
    changedClauses: a.changes.map((c) => ({
      clause: c.clauseId,
      heading: c.heading,
      kind: c.kind,
      ...(c.before ? { before: c.before.slice(0, 600) } : {}),
      ...(c.after ? { after: c.after.slice(0, 600) } : {}),
    })),
    items: a.items.map((i) =>
      i.restricted
        ? { itemId: i.id, restricted: true, note: "The user can't open this item." }
        : {
            itemId: i.id,
            kind: i.kind,
            title: i.title,
            url: i.url,
            clauses: i.clauses,
            ...(i.linkedFrom ? { linkedFrom: i.linkedFrom } : {}),
            assessment: i.verdict === "unassessed" ? "not assessed: needs review" : i.verdict,
            ...(i.reason ? { why: i.reason } : {}),
            ...(i.quoteNotFound ? { quoteCheck: "No quote found in the item itself backed the AI's verdict, so it was set to uncertain: a person needs to check it." } : {}),
            ...(i.action ? { suggestedCheck: i.action } : {}),
            ...(i.decision ? { decision: i.decision.value, decisionNote: i.decision.note } : {}),
            ...(i.taskKey ? { reviewTask: i.taskKey } : {}),
          },
    ),
    stillWaiting: outstanding(a).map((i) => i.id),
    ...(a.untouchedLinks ? { note: `${a.untouchedLinks} other linked issue(s) belong to clauses that did not change.` } : {}),
    ...(a.llm === "off" || a.llm === "ok" ? {} : { warning: "The automatic check didn't cover every item. Unassessed items need review." }),
  };
}

/** GET: what a controlled page's latest change affects, what reaches an issue, or what is waiting for review. */
async function findChangeImpactImpl(input: ActionPayload, ctx?: ActionContext) {
  const payload = withContext(input, ctx);
  const explicit = parseId(payload.assessmentId) ? await viewAssessment(payload.assessmentId) : undefined;
  if (explicit) return describe(explicit);

  const pageId = pageFrom(payload);
  const issueKey = issueFrom(payload);
  console.log(`[agent] findChangeImpact page=${pageId ?? "-"} issue=${issueKey ?? "-"}`);

  if (pageId) {
    const all = await assessmentsForPage(pageId);
    const pick = all.find((a) => a.status === "open") ?? all[0];
    const shown = pick ? await presentFor(pick) : undefined;
    if (!shown) {
      return (await userCanViewPage(pageId))
        ? { pageId, status: "No change of this page has been assessed yet. Offer assess-page-now." }
        : { error: "Page not found, or you can't open it." };
    }
    const result: Record<string, unknown> = { ...describe(shown), olderAssessments: all.filter((a) => a.id !== shown.id).slice(0, 5).map((a) => ({ assessmentId: a.id, status: a.status })) };
    if (graphConfigured()) {
      try {
        const known = new Set(shown.items.map((i) => i.id));
        const extra = (await graphItemsForPage(pageId)).filter((g) => !known.has(g.key));
        const titles = new Map((await fetchIssues(extra.map((g) => g.key), api.asUser())).filter((i) => !isReviewTask(i)).map((i) => [i.key, i.summary]));
        result.alsoConnectedInTeamworkGraph = extra.filter((g) => titles.has(g.key)).map((g) => ({ issueKey: g.key, title: titles.get(g.key), ...(g.through ? { linkedThrough: g.through } : {}) }));
      } catch (e) {
        console.warn("[agent] graph lookup failed", String(e));
      }
    }
    return result;
  }

  if (issueKey) {
    const found = await assessmentsForIssue(issueKey);
    const visible = (await Promise.all(found.slice(0, 10).map((a) => presentFor(a)))).filter((a): a is Assessment => Boolean(a));
    return {
      issueKey,
      changesReachingThisIssue: visible.map((a) => {
        const d = describe(a);
        return { ...d, items: d.items.filter((i) => i.itemId === issueKey) };
      }),
      ...(visible.length === 0 ? { status: "No assessed change of a controlled document lists this issue." } : {}),
    };
  }

  // Nothing in context: the open reviews.
  const all = (await allAssessments(100)).filter((a) => a.status === "open");
  const pages = [...new Set(all.map((a) => a.pageId))].slice(0, 30);
  const ok = new Set((await Promise.all(pages.map(async (id) => ((await userCanViewPage(id)) ? id : null)))).filter(Boolean));
  return { openReviews: all.filter((a) => ok.has(a.pageId)).slice(0, 20).map((a) => ({ ...summaryOf(a), assessmentId: a.id })) };
}

/** TRIGGER: assess the page's latest version now. */
async function assessPageNowImpl(input: ActionPayload, ctx?: ActionContext) {
  const payload = withContext(input, ctx);
  const pageId = pageFrom(payload);
  if (!pageId) return { error: "Which page? Open the controlled page, or give me its numeric page id." };
  let version: number;
  try {
    version = (await getPage(pageId, undefined, api.asUser())).version;
  } catch {
    return { error: "Page not found, or you can't open it." };
  }
  if (await getAssessment(`${pageId}:${version}`)) return { queued: false, note: `Version ${version} is already assessed. Use find-change-impact.` };
  if (version < 2) return { queued: false, note: "This is the first version of the page: there is nothing to compare it with yet." };
  await enqueue({ pageId, version, changedBy: actorFrom(payload) });
  return { queued: true, pageId, version, note: "Assessment started. Results are usually ready in about a minute; ask me again then." };
}

/** CREATE: review tasks for the items of an assessment, as the user. */
async function createImpactTasksImpl(input: ActionPayload, ctx?: ActionContext) {
  const payload = withContext(input, ctx);
  const a = await viewAssessment(payload.assessmentId);
  if (!a) return { ok: false, error: "I need the assessmentId from find-change-impact (and you must be able to open its page)." };
  const itemIds = (payload.itemIds ?? "").split(/[\s,;]+/).flatMap((v) => itemIdOf(v) ?? []);
  const res = await createReviewTasks(a.id, itemIds, actorFrom(payload), api.asUser());
  console.log(`[agent] createImpactTasks ${a.id}`, res.ok ? `${res.created.length} created` : res.reason);
  return res.ok ? { ok: true, created: res.created, failed: res.failed } : { ok: false, error: res.reason };
}

/** UPDATE: record the reviewer's decision on one item. */
async function recordImpactDecisionImpl(input: ActionPayload, ctx?: ActionContext) {
  const payload = withContext(input, ctx);
  const a = await viewAssessment(payload.assessmentId);
  const itemId = itemIdOf(payload.itemId);
  if (!a || !itemId) return { ok: false, error: "I need the assessmentId and itemId from find-change-impact." };
  const decision = String(payload.decision ?? "").toLowerCase().replace(/[\s_]+/g, "-");
  const value = decision === "confirmed" || decision === "affected" ? "confirmed" : decision === "no-impact" || decision === "not-affected" ? "no-impact" : undefined;
  if (!value) return { ok: false, error: 'decision must be "confirmed" or "no-impact".' };
  const res = await recordDecision(a.id, itemId, value, payload.note, actorFrom(payload));
  return res.ok ? { ok: true, assessmentId: a.id, itemId, decision: value } : { ok: false, error: res.reason };
}

function safely<A extends unknown[], R>(name: string, fn: (...args: A) => Promise<R>) {
  return async (...args: A): Promise<R | { ok: false; error: string }> => {
    try {
      return await fn(...args);
    } catch (e) {
      const msg = e instanceof Error ? `${e.name}: ${e.message}` : String(e);
      console.error(`[agent] ${name} failed`, msg);
      if (/NEEDS_AUTHENTICATION|NeedsAuthentication/i.test(msg)) {
        return { ok: false, error: "Compliance Change Impact needs your permission to act on your behalf. Open any Confluence page or Jira issue once and allow the app when asked, then try again." };
      }
      return { ok: false, error: `Couldn't complete ${name}. Details: ${msg.slice(0, 200)}` };
    }
  };
}

export const findChangeImpact = safely("find-change-impact", findChangeImpactImpl);
export const assessPageNow = safely("assess-page-now", assessPageNowImpl);
export const createImpactTasks = safely("create-review-tasks", createImpactTasksImpl);
export const recordImpactDecision = safely("record-review-decision", recordImpactDecisionImpl);
