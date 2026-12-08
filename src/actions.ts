import api from "@forge/api";
import type { AdfNode } from "context-diff";
import { buildAssessment, needsReview, sortItems, summarise } from "./assess";
import { pageOwner, userCanViewPage, type Fetcher } from "./confluence";
import { createTask, fetchIssues, kindOfIssue, linkIssues, visibleIssueKeys } from "./jira";
import { getSettings } from "./settings";
import { appendLog, getAssessment, indexIssues, parseId, readLog, saveAssessment, verifyChain } from "./store";
import type { Assessment, AssessJob, AuditEntry, DecisionValue, ImpactItem, Result } from "./types";

// Everything that creates or changes an assessment. The UI resolvers and the Rovo agent call the
// same functions, so the audit trail records the same thing whichever way a reviewer works.

/** Assess one version of a page and store the result. Safe to call twice for the same version. */
export async function runAssessment(job: AssessJob): Promise<{ assessment?: Assessment; skipped?: string }> {
  const settings = await getSettings();
  if (job.version) {
    const existing = await getAssessment(`${job.pageId}:${job.version}`);
    if (existing) return { assessment: existing };
  }
  const outcome = await buildAssessment(job.pageId, job.version, settings, job.changedBy);
  if (outcome.kind === "skipped") {
    console.log(`[assess] page ${job.pageId}: skipped: ${outcome.reason}`);
    return { skipped: outcome.reason };
  }
  const a = outcome.assessment;
  // Queues can deliver twice, and a manual request can race the trigger.
  const existing = await getAssessment(a.id);
  if (existing) return { assessment: existing };

  await appendLog(a, {
    actor: "app",
    action: "assessed",
    detail: `Version ${a.fromVersion} to ${a.toVersion}: ${a.changes.length} clause(s) changed (${a.changes.map((c) => c.clauseId).join(", ")}); ${a.items.length} linked item(s); model check ${a.llm}.`,
  });
  await saveAssessment(a);
  await indexIssues(a.id, a.items.filter((i) => i.source === "jira").map((i) => i.id));
  console.log(`[assess] page ${a.pageId} v${a.toVersion}: ${a.changes.length} clause(s), ${a.items.length} item(s)`, a.items.map((i) => `${i.id}=${i.verdict}`));

  if (settings.autoTasks) {
    const ids = a.items.filter((i) => i.verdict === "affected").map((i) => i.id);
    if (ids.length) await createReviewTasks(a.id, ids, "app", api.asApp());
    return { assessment: (await getAssessment(a.id)) ?? a };
  }
  return { assessment: a };
}

const text = (t: string, marks?: AdfNode["marks"]): AdfNode => ({ type: "text", text: t, ...(marks ? { marks } : {}) });
const para = (...content: AdfNode[]): AdfNode => ({ type: "paragraph", content });
const strong = (t: string) => text(t, [{ type: "strong" }]);

/** Task description. Quotes the model's reason, never the clause text: the task may be visible to people who can't open the page. */
function taskDescription(a: Assessment, item: ImpactItem): AdfNode {
  const clauses = item.clauses.length ? item.clauses.join(", ") : a.changes.map((c) => c.clauseId).join(", ");
  const page = a.pageUrl ? text(a.pageTitle, [{ type: "link", attrs: { href: a.pageUrl } }]) : text(a.pageTitle);
  const content: AdfNode[] = [
    para(text("Controlled document "), page, text(` changed in version ${a.toVersion} (previous version ${a.fromVersion}). Changed clause(s): ${clauses}.`)),
    para(strong("Item to review: "), text(`${item.source === "jira" ? item.id : "Confluence page"}: ${item.title}`)),
  ];
  if (item.reason) content.push(para(strong("Why it may be affected: "), text(item.reason)));
  if (item.action) content.push(para(strong("Suggested check: "), text(item.action)));
  content.push(para(text(`Created by Compliance Change Impact. Assessment ${a.id}.`, [{ type: "em" }])));
  return { type: "doc", version: 1, content } as unknown as AdfNode;
}

export interface TaskOutcome {
  /** `assignee`: account id the task was assigned to; missing when it has no owner or Jira refused the owner. */
  created: { itemId: string; taskKey: string; assignee?: string }[];
  failed: { itemId: string; reason: string }[];
}

/**
 * One Jira review task per item, linked to the item. Items that already have a task are skipped.
 * `itemIds` empty = every item that needs review, except those decided "no impact".
 */
export async function createReviewTasks(id: string, itemIds: string[], actor: string, as: Fetcher): Promise<Result<TaskOutcome>> {
  const a = await getAssessment(id);
  if (!a) return { ok: false, reason: "That assessment no longer exists." };
  if (a.status === "closed") return { ok: false, reason: "This review is closed." };
  const settings = await getSettings();
  const wanted = itemIds.length ? new Set(itemIds) : null;
  const targets = a.items.filter((i) => !i.taskKey && (wanted ? wanted.has(i.id) : needsReview(i) && i.decision?.value !== "no-impact"));
  if (targets.length === 0) return { ok: true, created: [], failed: [] };

  const fallbackProject = settings.taskProject || a.items.find((i) => i.project)?.project;
  const batch = targets.slice(0, 40);
  // Who owns each item now: the Jira item's assignee, or the Confluence page's owner. Tasks go to them. Looked
  // up as the caller, so an item they can't open doesn't reveal its owner.
  const jiraOwners = new Map(
    (await fetchIssues(batch.filter((i) => i.source === "jira").map((i) => i.id), as).catch(() => [])).flatMap((i) => (i.assignee ? [[i.key, i.assignee] as const] : [])),
  );
  const pageOwners = new Map(
    await Promise.all(
      batch.filter((i) => i.source === "confluence").map(async (i) => [i.id, await pageOwner(i.id.replace(/^page:/, ""), as)] as const),
    ),
  );
  const ownerOf = (item: ImpactItem) => (item.source === "jira" ? jiraOwners.get(item.id) : pageOwners.get(item.id));
  const outcome: TaskOutcome = { created: [], failed: [] };
  for (const item of batch) {
    const project = settings.taskProject || item.project || fallbackProject;
    if (!project) {
      outcome.failed.push({ itemId: item.id, reason: "No Jira project to create the task in. Set one in the app settings." });
      continue;
    }
    try {
      const clauses = item.clauses.length ? ` ${item.clauses.join(", ")}` : "";
      const owner = ownerOf(item);
      const { key: taskKey, assigned } = await createTask(
        {
          project,
          summary: `Review ${item.source === "jira" ? item.id : item.title}: ${a.pageTitle}${clauses} changed (v${a.toVersion})`,
          description: taskDescription(a, item),
          labels: ["change-impact"],
          ...(owner ? { assignee: owner } : {}),
        },
        as,
      );
      if (item.source === "jira") await linkIssues(taskKey, item.id, as);
      item.taskKey = taskKey;
      outcome.created.push({ itemId: item.id, taskKey, ...(assigned && owner ? { assignee: owner } : {}) });
      const note = !owner ? "unassigned: the item has no owner" : assigned ? "assigned to the item's owner" : "unassigned: Jira refused the item's owner";
      await appendLog(a, { actor, action: "task-created", itemId: item.id, detail: `${taskKey} (${note})` });
      // Saved after every task: a failure later in the loop must not orphan the ones already created.
      await saveAssessment(a);
    } catch (e) {
      const reason = e instanceof Error ? e.message : String(e);
      console.warn(`[tasks] ${a.id} ${item.id} failed`, reason);
      outcome.failed.push({ itemId: item.id, reason: reason.slice(0, 200) });
    }
  }
  return { ok: true, ...outcome };
}

/** A reviewer's decision on one item. "No impact" needs a reason: that is what an auditor asks for. */
export async function recordDecision(id: string, itemId: string, value: DecisionValue, note: string | undefined, actor: string): Promise<Result> {
  const a = await getAssessment(id);
  if (!a) return { ok: false, reason: "That assessment no longer exists." };
  if (a.status === "closed") return { ok: false, reason: "This review is closed. Reopen it to change a decision." };
  const item = a.items.find((i) => i.id === itemId);
  if (!item) return { ok: false, reason: "That item isn't part of this assessment." };
  const reason = (note ?? "").trim().slice(0, 500);
  if (value === "no-impact" && reason.length < 3) return { ok: false, reason: "Say why there is no impact. The reason is kept in the audit trail." };
  item.decision = { value, by: actor, at: new Date().toISOString(), ...(reason ? { note: reason } : {}) };
  await appendLog(a, { actor, action: "decision", itemId, detail: `${value === "confirmed" ? "Impact confirmed" : "No impact"}${reason ? `: ${reason}` : ""}` });
  await saveAssessment(a);
  return { ok: true };
}

/** Items still waiting for a reviewer: they need review and have neither a decision nor a task. */
export function outstanding(a: Assessment): ImpactItem[] {
  return a.items.filter((i) => needsReview(i) && !i.decision && !i.taskKey);
}

export async function closeReview(id: string, actor: string): Promise<Result> {
  const a = await getAssessment(id);
  if (!a) return { ok: false, reason: "That assessment no longer exists." };
  if (a.status === "closed") return { ok: true };
  const left = outstanding(a);
  if (left.length) {
    return { ok: false, reason: `${left.length} item(s) still need a decision or a review task: ${left.slice(0, 5).map((i) => i.id.replace(/^page:/, "page ")).join(", ")}${left.length > 5 ? "…" : ""}.` };
  }
  a.status = "closed";
  a.closedBy = actor;
  a.closedAt = new Date().toISOString();
  await appendLog(a, { actor, action: "closed", detail: `Review closed with ${a.items.filter((i) => i.decision).length} decision(s) and ${a.items.filter((i) => i.taskKey).length} review task(s).` });
  await saveAssessment(a);
  return { ok: true };
}

export async function reopenReview(id: string, actor: string): Promise<Result> {
  const a = await getAssessment(id);
  if (!a) return { ok: false, reason: "That assessment no longer exists." };
  if (a.status === "open") return { ok: true };
  a.status = "open";
  delete a.closedBy;
  delete a.closedAt;
  await appendLog(a, { actor, action: "reopened" });
  await saveAssessment(a);
  return { ok: true };
}

/** Add an issue the finders missed (for example one Teamwork Graph suggested). Read as the user. */
export async function addItem(id: string, issueKey: string, actor: string, via = "added-by-reviewer"): Promise<Result> {
  const a = await getAssessment(id);
  if (!a) return { ok: false, reason: "That assessment no longer exists." };
  if (a.status === "closed") return { ok: false, reason: "This review is closed." };
  if (a.items.some((i) => i.id === issueKey)) return { ok: true };
  const [issue] = await fetchIssues([issueKey], api.asUser());
  if (!issue) return { ok: false, reason: `Issue ${issueKey} not found or not visible to you.` };
  const item: ImpactItem = {
    id: issue.key,
    source: "jira",
    kind: kindOfIssue(issue),
    title: issue.summary,
    issueType: issue.issueType,
    status: issue.status,
    project: issue.project,
    via: [via],
    clauses: [],
    verdict: "unassessed",
  };
  if (a.siteUrl) item.url = `${a.siteUrl}/browse/${issue.key}`;
  a.items = sortItems([...a.items, item]);
  await appendLog(a, { actor, action: "item-added", itemId: issue.key, detail: `Added to the review (${via}).` });
  await saveAssessment(a);
  await indexIssues(a.id, [issue.key]);
  return { ok: true };
}

/**
 * The assessment as the current user may see it: nothing unless they can open the page, and
 * linked items they can't open are reduced to "restricted item".
 */
export async function presentFor(a: Assessment, opts: { pageChecked?: boolean } = {}): Promise<Assessment | undefined> {
  if (!opts.pageChecked && !(await userCanViewPage(a.pageId))) return undefined;
  const jiraKeys = a.items.filter((i) => i.source === "jira").map((i) => i.id);
  const pages = a.items.filter((i) => i.source === "confluence");
  const [visibleKeys, visiblePages] = await Promise.all([
    visibleIssueKeys(jiraKeys),
    Promise.all(pages.map(async (p) => [p.id, await userCanViewPage(p.id.replace(/^page:/, ""))] as const)),
  ]);
  const pageOk = new Map(visiblePages);
  const items = a.items.map((i): ImpactItem => {
    const visible = i.source === "jira" ? visibleKeys.has(i.id) : pageOk.get(i.id);
    if (visible) return i;
    const hidden: ImpactItem = { id: i.id, source: i.source, kind: i.kind, title: "Restricted item", via: [], clauses: i.clauses, verdict: i.verdict, restricted: true };
    if (i.decision) hidden.decision = i.decision;
    if (i.taskKey) hidden.taskKey = i.taskKey;
    return hidden;
  });
  return { ...a, items };
}

export async function viewAssessment(id: unknown): Promise<Assessment | undefined> {
  if (!parseId(id)) return undefined;
  const a = await getAssessment(id as string);
  return a ? presentFor(a) : undefined;
}

export async function auditTrail(id: string): Promise<{ entries: AuditEntry[]; verified: boolean } | undefined> {
  const a = await getAssessment(id);
  if (!a || !(await userCanViewPage(a.pageId))) return undefined;
  const entries = await readLog(id);
  return { entries, verified: verifyChain(entries, a) };
}

export function headline(a: Assessment): string {
  const clauses = a.changes.map((c) => c.clauseId).join(", ");
  return `Version ${a.toVersion} changed ${a.changes.length} clause${a.changes.length === 1 ? "" : "s"} (${clauses}). Linked: ${summarise(a.items)}.`;
}
