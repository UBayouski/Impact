import api, { route } from "@forge/api";
import { extractText, type AdfNode } from "context-diff";
import { json, type Fetcher } from "./confluence";
import type { ItemKind } from "./types";

export interface Issue {
  key: string;
  summary: string;
  description: string;
  issueType: string;
  status: string;
  project: string;
  labels: string[];
  /** Keys of linked issues, sub-tasks and children listed on the issue. */
  linked: string[];
  /** Account id of the assignee, if any. */
  assignee?: string;
}

interface RawIssue {
  key: string;
  fields?: {
    summary?: string;
    description?: AdfNode | null;
    issuetype?: { name?: string };
    status?: { name?: string };
    project?: { key?: string };
    labels?: string[];
    issuelinks?: { inwardIssue?: { key?: string }; outwardIssue?: { key?: string } }[];
    subtasks?: { key?: string }[];
    assignee?: { accountId?: string } | null;
  };
}

const FIELDS = ["summary", "description", "issuetype", "status", "project", "labels", "issuelinks", "subtasks", "assignee"];
const KEY = /^[A-Z][A-Z0-9_]+-\d+$/;

function toIssue(raw: RawIssue): Issue {
  const f = raw.fields ?? {};
  const linked = [
    ...(f.issuelinks ?? []).flatMap((l) => [l.inwardIssue?.key, l.outwardIssue?.key]),
    ...(f.subtasks ?? []).map((s) => s.key),
  ].filter((k): k is string => Boolean(k));
  return {
    key: raw.key,
    summary: f.summary ?? "",
    description: f.description ? extractText(f.description).trim() : "",
    issueType: f.issuetype?.name ?? "",
    status: f.status?.name ?? "",
    project: f.project?.key ?? raw.key.split("-")[0]!,
    labels: f.labels ?? [],
    linked: [...new Set(linked)],
    ...(f.assignee?.accountId ? { assignee: f.assignee.accountId } : {}),
  };
}

const post = (body: unknown) => ({
  method: "POST",
  headers: { "Content-Type": "application/json", Accept: "application/json" },
  body: JSON.stringify(body),
});

/** Issues that exist and that `as` can read. Unknown or hidden keys are simply left out. */
export async function fetchIssues(keys: string[], as: Fetcher = api.asApp()): Promise<Issue[]> {
  const wanted = [...new Set(keys.filter((k) => KEY.test(k)))].slice(0, 100);
  if (wanted.length === 0) return [];
  const res = await as.requestJira(route`/rest/api/3/issue/bulkfetch`, post({ issueIdsOrKeys: wanted, fields: FIELDS }));
  if (res.ok) {
    const body = (await res.json()) as { issues?: RawIssue[] };
    return (body.issues ?? []).map(toIssue);
  }
  // Fall back to one request per key, so a bulk failure can't hide every item.
  console.warn(`[jira] bulkfetch failed (HTTP ${res.status}), reading ${wanted.length} issue(s) one by one`);
  const one = async (key: string) => {
    const r = await as.requestJira(route`/rest/api/3/issue/${key}?fields=${FIELDS.join(",")}`);
    return r.ok ? [toIssue((await r.json()) as RawIssue)] : [];
  };
  return (await Promise.all(wanted.map((k) => one(k).catch(() => [])))).flat();
}

/** Keys from the list that the current user can see. */
export async function visibleIssueKeys(keys: string[]): Promise<Set<string>> {
  if (keys.length === 0) return new Set();
  try {
    return new Set((await fetchIssues(keys, api.asUser())).map((i) => i.key));
  } catch {
    return new Set();
  }
}

export async function searchIssues(jql: string, max = 25, as: Fetcher = api.asApp()): Promise<Issue[]> {
  const res = await as.requestJira(route`/rest/api/3/search/jql`, post({ jql, maxResults: max, fields: FIELDS }));
  const body = await json<{ issues?: RawIssue[] }>(res);
  return (body.issues ?? []).map(toIssue);
}

/** Requirement, test or SOP, from labels first (they work on any site), then the issue type name. */
export function kindOfIssue(issue: Pick<Issue, "issueType" | "labels" | "summary">): ItemKind {
  const labels = issue.labels.map((l) => l.toLowerCase());
  const has = (re: RegExp) => labels.some((l) => re.test(l));
  if (has(/^(test|tests|test-case|verification|validation)$/)) return "test";
  if (has(/^(sop|procedure|work-instruction)$/)) return "sop";
  if (has(/^(requirement|requirements|req|spec)$/)) return "requirement";
  const type = issue.issueType.toLowerCase();
  if (/test|verification|validation/.test(type)) return "test";
  if (/sop|procedure/.test(type) || /\bSOP\b/.test(issue.summary)) return "sop";
  if (/requirement|story|epic|feature/.test(type)) return "requirement";
  return "other";
}

export function kindOfPage(title: string): ItemKind {
  return /\bSOP\b|procedure|work instruction/i.test(title) ? "sop" : "other";
}

/** Issue type to create review tasks with: "Task" if the project has it, else the first ordinary type. */
async function taskTypeId(project: string, as: Fetcher): Promise<string> {
  const res = await as.requestJira(route`/rest/api/3/issue/createmeta/${project}/issuetypes`);
  const body = await json<{ issueTypes?: { id: string; name: string; subtask?: boolean; hierarchyLevel?: number }[] }>(res);
  const types = (body.issueTypes ?? []).filter((t) => !t.subtask && (t.hierarchyLevel ?? 0) === 0);
  const pick = types.find((t) => t.name.toLowerCase() === "task") ?? types[0];
  if (!pick) throw new Error(`Project ${project} has no issue type a review task can use.`);
  return pick.id;
}

export interface NewTask {
  project: string;
  summary: string;
  description: AdfNode;
  labels: string[];
  /** Account id to assign the task to. If Jira refuses it (not assignable in that project), the task is created unassigned. */
  assignee?: string;
}

/**
 * Create a Jira issue. Runs as the reviewer when they press the button, as the app for automatic tasks.
 * `assigned` is false when an assignee was asked for but Jira refused it (HTTP 400) and the task was created
 * without one.
 */
export async function createTask(task: NewTask, as: Fetcher): Promise<{ key: string; assigned: boolean }> {
  const issuetype = { id: await taskTypeId(task.project, as) };
  const fields = { project: { key: task.project }, issuetype, summary: task.summary.slice(0, 250), description: task.description, labels: task.labels };
  if (task.assignee) {
    const res = await as.requestJira(route`/rest/api/3/issue`, post({ fields: { ...fields, assignee: { accountId: task.assignee } } }));
    // Only a rejected field (400: the owner can't be assigned in that project) is worth retrying without it.
    if (res.status !== 400) return { key: (await json<{ key: string }>(res)).key, assigned: true };
    console.warn("[jira] assignee refused (HTTP 400), creating the task unassigned");
    const retry = await as.requestJira(route`/rest/api/3/issue`, post({ fields }));
    return { key: (await json<{ key: string }>(retry)).key, assigned: false };
  }
  const res = await as.requestJira(route`/rest/api/3/issue`, post({ fields }));
  return { key: (await json<{ key: string }>(res)).key, assigned: false };
}

/** "Relates" link between the review task and the item under review. Best effort: link type names vary. */
export async function linkIssues(taskKey: string, itemKey: string, as: Fetcher): Promise<boolean> {
  try {
    const body = { type: { name: "Relates" }, inwardIssue: { key: taskKey }, outwardIssue: { key: itemKey } };
    const res = await as.requestJira(route`/rest/api/3/issueLink`, post(body));
    if (!res.ok) console.warn(`[jira] link ${taskKey} -> ${itemKey}: HTTP ${res.status}`);
    return res.ok;
  } catch (e) {
    console.warn(`[jira] link ${taskKey} -> ${itemKey} failed`, String(e));
    return false;
  }
}

/** Projects the user can see, for the settings pickers. */
export async function listProjects(): Promise<{ value: string; label: string }[]> {
  try {
    const res = await api.asUser().requestJira(route`/rest/api/3/project/search?maxResults=100&orderBy=name`);
    if (!res.ok) return [];
    const body = (await res.json()) as { values: { key: string; name: string }[] };
    return body.values.map((p) => ({ value: p.key, label: `${p.name} (${p.key})` }));
  } catch {
    return [];
  }
}
