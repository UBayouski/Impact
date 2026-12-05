import { createHash } from "node:crypto";
import { kvs, WhereConditions } from "@forge/kvs";
import type { Assessment, AuditEntry } from "./types";

// Forge KVS, one installation for Jira and Confluence:
//   a:{pageId}:{version}        assessment
//   l:{assessmentId}:{seq}      audit entry (append-only, hash-chained)
//   ix:{issueKey}               ids of assessments that list the issue

const pad = (n: number) => String(n).padStart(6, "0");
const assessmentKey = (pageId: string, version: number) => `a:${pageId}:${pad(version)}`;
const logKey = (id: string, seq: number) => `l:${id}:${pad(seq)}`;
const indexKey = (issueKey: string) => `ix:${issueKey}`;

export const GENESIS = "0".repeat(64);

export function parseId(id: unknown): { pageId: string; version: number } | undefined {
  const m = typeof id === "string" ? /^(\d{1,20}):(\d{1,6})$/.exec(id) : null;
  return m ? { pageId: m[1]!, version: Number(m[2]) } : undefined;
}

export async function getAssessment(id: string): Promise<Assessment | undefined> {
  const p = parseId(id);
  return p ? ((await kvs.get<Assessment>(assessmentKey(p.pageId, p.version))) ?? undefined) : undefined;
}

export async function saveAssessment(a: Assessment): Promise<void> {
  await kvs.set(assessmentKey(a.pageId, a.toVersion), a);
}

async function byPrefix<T>(prefix: string, max: number): Promise<T[]> {
  const out: T[] = [];
  let cursor: string | undefined;
  do {
    let q = kvs.query().where("key", WhereConditions.beginsWith(prefix)).limit(100);
    if (cursor) q = q.cursor(cursor);
    const page = await q.getMany<T>();
    out.push(...page.results.map((r) => r.value));
    cursor = page.nextCursor;
  } while (cursor && out.length < max);
  return out;
}

/** Assessments of one page, newest version first. */
export async function assessmentsForPage(pageId: string): Promise<Assessment[]> {
  return (await byPrefix<Assessment>(`a:${pageId}:`, 300)).sort((x, y) => y.toVersion - x.toVersion);
}

/** Every assessment, newest first. */
export async function allAssessments(max = 300): Promise<Assessment[]> {
  return (await byPrefix<Assessment>("a:", max)).sort((x, y) => y.createdAt.localeCompare(x.createdAt));
}

export async function assessmentsForIssue(issueKey: string): Promise<Assessment[]> {
  const ids = (await kvs.get<string[]>(indexKey(issueKey))) ?? [];
  const found = await Promise.all(ids.map((id) => getAssessment(id)));
  return found.filter((a): a is Assessment => Boolean(a)).sort((x, y) => y.createdAt.localeCompare(x.createdAt));
}

export async function indexIssues(assessmentId: string, issueKeys: string[]): Promise<void> {
  await Promise.all(
    issueKeys.map(async (key) => {
      const ids = (await kvs.get<string[]>(indexKey(key))) ?? [];
      if (ids.includes(assessmentId)) return;
      await kvs.set(indexKey(key), [assessmentId, ...ids].slice(0, 50));
    }),
  );
}

// --- Audit trail --------------------------------------------------------------------------------

/** The hash of an entry covers its content and the hash before it, so a changed or removed entry breaks the chain. */
export function entryHash(e: Omit<AuditEntry, "hash">): string {
  const canonical = JSON.stringify([e.seq, e.at, e.actor, e.action, e.itemId ?? "", e.detail ?? "", e.prev]);
  return createHash("sha256").update(canonical).digest("hex");
}

export function nextEntry(
  head: { logHead: string; logCount: number },
  entry: Pick<AuditEntry, "actor" | "action" | "itemId" | "detail">,
  at = new Date().toISOString(),
): AuditEntry {
  const base: Omit<AuditEntry, "hash"> = { seq: head.logCount + 1, at, actor: entry.actor, action: entry.action, prev: head.logHead };
  if (entry.itemId) base.itemId = entry.itemId;
  if (entry.detail) base.detail = entry.detail.slice(0, 1000);
  return { ...base, hash: entryHash(base) };
}

/** Append to the assessment's audit trail. Updates `a.logHead`/`a.logCount`; the caller saves `a`. */
export async function appendLog(a: Assessment, entry: Pick<AuditEntry, "actor" | "action" | "itemId" | "detail">): Promise<AuditEntry> {
  const e = nextEntry(a, entry);
  await kvs.set(logKey(a.id, e.seq), e);
  a.logHead = e.hash;
  a.logCount = e.seq;
  return e;
}

export async function readLog(assessmentId: string): Promise<AuditEntry[]> {
  return (await byPrefix<AuditEntry>(`l:${assessmentId}:`, 2000)).sort((x, y) => x.seq - y.seq);
}

/** Recompute the chain. True only if every entry is present, unaltered and ends at `head`. */
export function verifyChain(entries: AuditEntry[], head: { logHead: string; logCount: number }): boolean {
  if (entries.length !== head.logCount) return false;
  let prev = GENESIS;
  for (const [i, e] of entries.entries()) {
    const { hash, ...rest } = e;
    if (e.seq !== i + 1 || e.prev !== prev || entryHash(rest) !== hash) return false;
    prev = hash;
  }
  return prev === head.logHead;
}
