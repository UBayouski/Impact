/** How a clause differs between two versions of a controlled page. */
export type ChangeKind = "changed" | "added" | "removed";

export interface ClauseChange {
  /** "7.3.2" or "REQ-12" when the heading carries an id, else a slug of the heading. */
  clauseId: string;
  heading: string | null;
  kind: ChangeKind;
  before?: string;
  after?: string;
}

export type ItemKind = "requirement" | "test" | "sop" | "other";
/** What the automatic assessment says. "unassessed" = the model didn't judge it: treat as needing review. */
export type Verdict = "affected" | "uncertain" | "unaffected" | "unassessed";
export type DecisionValue = "confirmed" | "no-impact";

export interface Decision {
  value: DecisionValue;
  /** Atlassian account id of the reviewer. */
  by: string;
  at: string;
  note?: string;
}

/** A Jira issue or Confluence page that depends on a changed clause. */
export interface ImpactItem {
  /** Issue key, or "page:<id>" for a Confluence page. */
  id: string;
  source: "jira" | "confluence";
  kind: ItemKind;
  title: string;
  url?: string;
  issueType?: string;
  status?: string;
  project?: string;
  /** Finders that returned it, best first. */
  via: string[];
  /** For items found one issue link away: the item they are linked to. */
  linkedFrom?: string;
  /** Changed clauses this item is traced to. */
  clauses: string[];
  verdict: Verdict;
  confidence?: number;
  reason?: string;
  /** What the reviewer should check or update. */
  action?: string;
  evidence?: string[];
  /** The model's quotes weren't found in the clause or the item: its verdict was set back to "uncertain". */
  quoteNotFound?: boolean;
  decision?: Decision;
  /** Review task created for this item. */
  taskKey?: string;
  /** Set for a viewer who can't open the item: details are withheld. */
  restricted?: boolean;
}

export type LlmState = "ok" | "partial" | "failed" | "off";

/** One change of one controlled page (version N-1 to N) and everything it affects. KVS key: a:{pageId}:{version}. */
export interface Assessment {
  /** "{pageId}:{toVersion}" */
  id: string;
  pageId: string;
  pageTitle: string;
  pageUrl?: string;
  /** e.g. https://example.atlassian.net, for absolute links to Jira issues. */
  siteUrl?: string;
  fromVersion: number;
  toVersion: number;
  /** Account id of the person who published the change, when the event carried it. */
  changedBy?: string;
  createdAt: string;
  changes: ClauseChange[];
  items: ImpactItem[];
  /** Issues linked to clauses that did not change in this version. */
  untouchedLinks: number;
  status: "open" | "closed";
  closedBy?: string;
  closedAt?: string;
  llm: LlmState;
  /** Hash of the newest audit entry, and how many there are. */
  logHead: string;
  logCount: number;
}

/** Append-only audit record. KVS key: l:{assessmentId}:{seq}. Each entry's hash covers the one before it. */
export interface AuditEntry {
  seq: number;
  at: string;
  /** Account id, or "app" for automatic steps. */
  actor: string;
  action: "assessed" | "task-created" | "decision" | "item-added" | "closed" | "reopened";
  itemId?: string;
  detail?: string;
  prev: string;
  hash: string;
}

/** Job pushed by the trigger or a manual request, consumed by the worker. */
export interface AssessJob extends Record<string, unknown> {
  pageId: string;
  version?: number;
  changedBy?: string;
}

export type Result<T = unknown> = ({ ok: true } & T) | { ok: false; reason: string };
