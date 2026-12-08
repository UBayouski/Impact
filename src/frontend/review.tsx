import React, { useCallback, useEffect, useState } from "react";
import { Box, Button, Heading, Inline, Link, Lozenge, SectionMessage, Spinner, Stack, Tab, TabList, TabPanel, Tabs, Text, Textfield, User } from "@forge/react";
import { call, type Assessment, type AuditEntry, type GraphSuggestion } from "./api";
import type { ClauseChange, ImpactItem, ItemKind, Verdict } from "../types";
import { timeAgo } from "./time";

// The review of one assessment: affected items with decisions and tasks, the clause changes, the
// audit trail. Used in the page banner's dialog, the byline popup and the change register.

const VERDICT: Record<Verdict, { label: string; appearance: "removed" | "moved" | "success" | "new" }> = {
  affected: { label: "Likely affected", appearance: "removed" },
  uncertain: { label: "Possibly affected", appearance: "moved" },
  unassessed: { label: "Needs review", appearance: "new" },
  unaffected: { label: "Probably not affected", appearance: "success" },
};
const GROUPS: { kind: ItemKind; title: string }[] = [
  { kind: "requirement", title: "Requirements" },
  { kind: "test", title: "Tests" },
  { kind: "sop", title: "SOPs and procedures" },
  { kind: "other", title: "Other linked items" },
];

export const needsReview = (i: ImpactItem) => i.verdict !== "unaffected";
const waiting = (i: ImpactItem) => needsReview(i) && !i.decision && !i.taskKey;
/** Gets a task from "Create N review tasks": no task yet and not decided "no impact". */
const taskable = (i: ImpactItem) => needsReview(i) && !i.taskKey && i.decision?.value !== "no-impact";
const label = (i: ImpactItem) => (i.source === "jira" ? i.id : "Page");
const browse = (siteUrl: string | undefined, key: string) => `${siteUrl ?? ""}/browse/${key}`;

export function countsLine(items: ImpactItem[]): string {
  const open = items.filter(needsReview);
  const n = (k: ItemKind) => open.filter((i) => i.kind === k).length;
  const parts = [
    [n("requirement"), "requirement", "requirements"],
    [n("test"), "test", "tests"],
    [n("sop"), "SOP", "SOPs"],
    [n("other"), "other item", "other items"],
  ] as const;
  const words = parts.filter(([c]) => c > 0).map(([c, one, many]) => `${c} ${c === 1 ? one : many}`);
  if (words.length === 0) return "No linked item needs review.";
  const list = words.length === 1 ? words[0]! : `${words.slice(0, -1).join(", ")} and ${words.at(-1)}`;
  const left = open.filter(waiting).length;
  const progress = left === open.length ? "" : left === 0 ? " All have a decision or a review task." : ` ${left} still ${left === 1 ? "waits" : "wait"} for a decision or a review task.`;
  return `${list} ${open.length === 1 ? "needs" : "need"} review.${progress}`;
}

/** One affected item with its verdict, reason, decision controls and review task. */
export function ItemRow({ assessmentId, item, siteUrl, closed, onChanged }: { assessmentId: string; item: ImpactItem; siteUrl?: string; closed: boolean; onChanged: () => void }) {
  const [busy, setBusy] = useState(false);
  const [asking, setAsking] = useState(false);
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);

  const decide = async (value: "confirmed" | "no-impact") => {
    setBusy(true);
    setError(null);
    try {
      const res = await call("decide", { id: assessmentId, itemId: item.id, value, ...(note.trim() ? { note: note.trim() } : {}) });
      if (res.ok) {
        setAsking(false);
        onChanged();
      } else setError(res.reason ?? "Couldn't save the decision.");
    } catch {
      setError("Couldn't save the decision. Try again in a moment.");
    }
    setBusy(false);
  };
  const createTask = async () => {
    setBusy(true);
    setError(null);
    try {
      const res = await call("createTasks", { id: assessmentId, itemIds: [item.id] });
      if (!res.ok) setError(res.reason ?? "Couldn't create the task.");
      else if (res.failed?.length) setError(res.failed[0]!.reason);
      onChanged();
    } catch {
      setError("Couldn't create the task. Try again in a moment.");
    }
    setBusy(false);
  };

  if (item.restricted) {
    return (
      <Box padding="space.150" backgroundColor="elevation.surface.sunken">
        <Inline space="space.100" alignBlock="center">
          <Text color="color.text.subtle">Restricted item: you don't have access to it.</Text>
          <Lozenge appearance={VERDICT[item.verdict].appearance}>{VERDICT[item.verdict].label}</Lozenge>
        </Inline>
      </Box>
    );
  }
  const v = VERDICT[item.verdict];
  const url = item.url ?? (item.source === "jira" ? browse(siteUrl, item.id) : undefined);

  return (
    <Box padding="space.150" backgroundColor="elevation.surface.raised">
      <Stack space="space.100">
        <Inline space="space.100" alignBlock="center" shouldWrap>
          {url ? <Link href={url} openNewTab>{`${label(item)}: ${item.title}`}</Link> : <Text weight="semibold">{`${label(item)}: ${item.title}`}</Text>}
          <Lozenge appearance={v.appearance}>{v.label}</Lozenge>
          {item.clauses.map((c) => (
            <Lozenge key={c}>{`Clause ${c}`}</Lozenge>
          ))}
          {item.linkedFrom && <Lozenge>{`linked to ${item.linkedFrom}`}</Lozenge>}
          {item.via.includes("teamwork-graph") && <Lozenge appearance="inprogress">Teamwork Graph</Lozenge>}
        </Inline>
        {item.reason && <Text>{item.reason}</Text>}
        {item.action && (
          <Text color="color.text.subtle">
            <Text weight="semibold">Check: </Text>
            {item.action}
          </Text>
        )}
        {item.evidence?.slice(0, 2).map((quote) => (
          <Text key={quote} size="small" color="color.text.subtlest">{`“${quote}”`}</Text>
        ))}
        {item.quoteNotFound && (
          <Text size="small" color="color.text.warning">
            No quote found in the item itself backed the AI's verdict, so it was set to "possibly affected". Check this item yourself.
          </Text>
        )}

        {item.decision && (
          <Inline space="space.100" alignBlock="center" shouldWrap>
            <Lozenge appearance={item.decision.value === "confirmed" ? "removed" : "success"} isBold>
              {item.decision.value === "confirmed" ? "Impact confirmed" : "No impact"}
            </Lozenge>
            <User accountId={item.decision.by} />
            <Text size="small" color="color.text.subtle">{timeAgo(item.decision.at)}</Text>
            {item.decision.note && <Text size="small">{item.decision.note}</Text>}
          </Inline>
        )}
        {item.taskKey && (
          <Text size="small">
            Review task: <Link href={browse(siteUrl, item.taskKey)} openNewTab>{item.taskKey}</Link>
          </Text>
        )}

        {asking && (
          // Uncontrolled: a controlled field loses characters when typing is faster than the bridge round trip.
          <Textfield placeholder="Why is there no impact? Kept in the audit trail." defaultValue="" onChange={(e) => setNote(e.target.value)} />
        )}
        {error && (
          <SectionMessage appearance="error">
            <Text>{error}</Text>
          </SectionMessage>
        )}
        {!closed && (
          <Inline space="space.100" shouldWrap>
            {asking ? (
              <>
                <Button appearance="primary" spacing="compact" isDisabled={busy || note.trim().length < 3} onClick={() => void decide("no-impact")}>
                  Save "No impact"
                </Button>
                <Button spacing="compact" isDisabled={busy} onClick={() => setAsking(false)}>
                  Cancel
                </Button>
              </>
            ) : (
              <>
                {item.decision?.value !== "confirmed" && (
                  <Button spacing="compact" isDisabled={busy} onClick={() => void decide("confirmed")}>
                    Confirm impact
                  </Button>
                )}
                {item.decision?.value !== "no-impact" && (
                  <Button spacing="compact" isDisabled={busy} onClick={() => setAsking(true)}>
                    No impact…
                  </Button>
                )}
                {!item.taskKey && (
                  <Button appearance="subtle" spacing="compact" isDisabled={busy} onClick={() => void createTask()}>
                    Create review task
                  </Button>
                )}
              </>
            )}
          </Inline>
        )}
      </Stack>
    </Box>
  );
}

const KIND_LABEL: Record<ClauseChange["kind"], { text: string; appearance: "moved" | "success" | "removed" }> = {
  changed: { text: "Changed", appearance: "moved" },
  added: { text: "Added", appearance: "success" },
  removed: { text: "Removed", appearance: "removed" },
};

export function ChangeCard({ change }: { change: ClauseChange }) {
  const title = change.heading && change.heading !== change.clauseId ? change.heading : `Clause ${change.clauseId}`;
  return (
    <Box padding="space.150" backgroundColor="elevation.surface.raised">
      <Stack space="space.100">
        <Inline space="space.100" alignBlock="center" shouldWrap>
          <Heading size="xsmall">{title}</Heading>
          <Lozenge appearance={KIND_LABEL[change.kind].appearance}>{KIND_LABEL[change.kind].text}</Lozenge>
        </Inline>
        {change.before !== undefined && (
          <Box padding="space.100" backgroundColor="color.background.accent.red.subtlest">
            <Text>
              <Text weight="semibold">Before: </Text>
              {change.before || "(empty)"}
            </Text>
          </Box>
        )}
        {change.after !== undefined && (
          <Box padding="space.100" backgroundColor="color.background.accent.green.subtlest">
            <Text>
              <Text weight="semibold">Now: </Text>
              {change.after || "(empty)"}
            </Text>
          </Box>
        )}
      </Stack>
    </Box>
  );
}

const ACTION_TEXT: Record<AuditEntry["action"], string> = {
  assessed: "Change assessed",
  "task-created": "Review task created",
  decision: "Decision recorded",
  "item-added": "Item added",
  closed: "Review closed",
  reopened: "Review reopened",
};

function AuditTrail({ id, stamp }: { id: string; stamp: string }) {
  const [log, setLog] = useState<{ entries: AuditEntry[]; verified: boolean; error?: string } | null>(null);
  useEffect(() => {
    call("getLog", { id })
      .then(setLog)
      .catch(() => setLog({ entries: [], verified: false, error: "Couldn't load the audit trail." }));
  }, [id, stamp]);
  if (!log) return <Spinner label="Loading the audit trail" />;
  if (log.error) return <Text color="color.text.subtle">{log.error}</Text>;
  return (
    <Stack space="space.150">
      <Inline space="space.100" alignBlock="center" shouldWrap>
        <Lozenge appearance={log.verified ? "success" : "removed"} isBold>
          {log.verified ? "Integrity verified" : "Integrity check failed"}
        </Lozenge>
        <Text size="small" color="color.text.subtle">
          {log.entries.length} entries. Each one is hashed together with the one before it, so a changed or deleted entry is detected.
        </Text>
      </Inline>
      {log.entries.map((e) => (
        <Inline key={e.seq} space="space.100" alignBlock="center" shouldWrap>
          <Text size="small" color="color.text.subtlest">{`#${e.seq} · ${new Date(e.at).toLocaleString()}`}</Text>
          {e.actor === "app" ? <Lozenge>Automatic</Lozenge> : /^[0-9a-f:-]{10,}$/i.test(e.actor) ? <User accountId={e.actor} /> : <Text size="small">{e.actor}</Text>}
          <Text size="small" weight="semibold">{`${ACTION_TEXT[e.action] ?? e.action}${e.itemId ? ` (${e.itemId.replace(/^page:/, "page ")})` : ""}`}</Text>
          {e.detail && <Text size="small">{e.detail}</Text>}
        </Inline>
      ))}
    </Stack>
  );
}

function GraphFinder({ id, onChanged }: { id: string; onChanged: () => void }) {
  const [state, setState] = useState<{ suggestions: GraphSuggestion[]; error?: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const find = async () => {
    setBusy(true);
    try {
      setState(await call("graphSuggestions", { id }));
    } catch {
      setState({ suggestions: [], error: "Teamwork Graph couldn't be reached. Try again in a moment." });
    }
    setBusy(false);
  };
  const add = async (key: string) => {
    setBusy(true);
    const res = await call("addItem", { id, key }).catch(() => ({ ok: false }));
    if (res.ok) {
      setState((s) => (s ? { ...s, suggestions: s.suggestions.filter((x) => x.key !== key) } : s));
      onChanged();
    }
    setBusy(false);
  };
  return (
    <Stack space="space.100">
      <Inline space="space.100" alignBlock="center" shouldWrap>
        <Button spacing="compact" isDisabled={busy} onClick={() => void find()}>
          {busy ? "Looking…" : "Find more with Teamwork Graph"}
        </Button>
        <Text size="small" color="color.text.subtle">Work items the graph connects to this page that the page text doesn't name.</Text>
      </Inline>
      {state?.error && <Text size="small" color="color.text.subtle">{state.error}</Text>}
      {state && !state.error && state.suggestions.length === 0 && <Text size="small" color="color.text.subtle">Nothing new: every connected work item is already in the review.</Text>}
      {state?.suggestions.map((s) => (
        <Inline key={s.key} space="space.100" alignBlock="center" shouldWrap>
          <Link href={`/browse/${s.key}`} openNewTab>{`${s.key}: ${s.title}`}</Link>
          {s.issueType && <Lozenge>{s.issueType}</Lozenge>}
          {s.through && <Lozenge>{`linked to ${s.through}`}</Lozenge>}
          <Button spacing="compact" isDisabled={busy} onClick={() => void add(s.key)}>
            Add to review
          </Button>
        </Inline>
      ))}
    </Stack>
  );
}

export interface ViewProps {
  assessment: Assessment;
  graph?: boolean;
  /** Reload the assessment after a change. */
  onChanged: () => void;
  showPage?: boolean;
}

export function AssessmentView({ assessment: a, graph, onChanged, showPage = true }: ViewProps) {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const closed = a.status === "closed";
  const todo = a.items.filter(taskable);

  const run = useCallback(
    async (fn: () => Promise<{ ok: boolean; text: string }>) => {
      setBusy(true);
      setMessage(null);
      try {
        setMessage(await fn());
      } catch {
        setMessage({ ok: false, text: "That didn't work. Try again in a moment." });
      }
      onChanged();
      setBusy(false);
    },
    [onChanged],
  );
  const createAll = () =>
    run(async () => {
      const res = await call("createTasks", { id: a.id });
      if (!res.ok) return { ok: false, text: res.reason ?? "Couldn't create the tasks." };
      const made = res.created?.length ?? 0;
      const failed = res.failed ?? [];
      const assigned = (res.created ?? []).filter((c) => c.assignee).length;
      const owners = made === 0 ? "" : assigned === made ? " Each is assigned to the item's owner." : ` ${assigned} assigned to the item's owner, ${made - assigned} unassigned.`;
      return { ok: failed.length === 0, text: `${made} review task${made === 1 ? "" : "s"} created.${owners}${failed.length ? ` ${failed.length} failed: ${failed[0]!.reason}` : ""}` };
    });
  const close = () =>
    run(async () => {
      const res = await call("closeReview", { id: a.id });
      return res.ok ? { ok: true, text: "Review closed and recorded in the audit trail." } : { ok: false, text: res.reason ?? "Couldn't close the review." };
    });
  const reopen = () =>
    run(async () => {
      const res = await call("reopenReview", { id: a.id });
      return res.ok ? { ok: true, text: "Review reopened." } : { ok: false, text: res.reason ?? "Couldn't reopen the review." };
    });

  return (
    <Stack space="space.200">
      <Stack space="space.050">
        <Inline space="space.100" alignBlock="center" shouldWrap>
          {showPage && (a.pageUrl ? <Link href={a.pageUrl} openNewTab>{a.pageTitle}</Link> : <Text weight="semibold">{a.pageTitle}</Text>)}
          <Lozenge>{`Version ${a.fromVersion} → ${a.toVersion}`}</Lozenge>
          <Lozenge appearance={closed ? "success" : "inprogress"} isBold>
            {closed ? "Review closed" : "Review open"}
          </Lozenge>
        </Inline>
        <Inline space="space.100" alignBlock="center" shouldWrap>
          <Text size="small" color="color.text.subtle">{`Assessed ${timeAgo(a.createdAt)}`}</Text>
          {a.changedBy && /^[0-9a-f:-]{10,}$/i.test(a.changedBy) && (
            <>
              <Text size="small" color="color.text.subtle">Published by</Text>
              <User accountId={a.changedBy} />
            </>
          )}
        </Inline>
      </Stack>

      {(a.llm === "failed" || a.llm === "partial") && (
        <SectionMessage appearance="warning">
          <Text>The automatic check didn't cover every item. Items marked "Needs review" were not judged: review them by hand.</Text>
        </SectionMessage>
      )}
      {message && (
        <SectionMessage appearance={message.ok ? "success" : "warning"}>
          <Text>{message.text}</Text>
        </SectionMessage>
      )}

      <Tabs id={`tabs-${a.id}`}>
        <TabList>
          <Tab>{`Affected items (${a.items.filter(needsReview).length})`}</Tab>
          <Tab>{`What changed (${a.changes.length})`}</Tab>
          <Tab>Audit trail</Tab>
        </TabList>

        <TabPanel>
          <Box paddingBlockStart="space.200">
            <Stack space="space.200">
              <Text>
                {countsLine(a.items)}
                {a.untouchedLinks > 0 ? ` ${a.untouchedLinks} other linked issue${a.untouchedLinks === 1 ? " belongs" : "s belong"} to clauses that did not change.` : ""}
              </Text>
              <Inline space="space.100" shouldWrap>
                {!closed && todo.length > 0 && (
                  <Button appearance="primary" isDisabled={busy} onClick={() => void createAll()}>
                    {busy ? "Working…" : `Create ${todo.length} review task${todo.length === 1 ? "" : "s"}`}
                  </Button>
                )}
                {!closed && (
                  <Button isDisabled={busy} onClick={() => void close()}>
                    Close review
                  </Button>
                )}
                {closed && (
                  <Button isDisabled={busy} onClick={() => void reopen()}>
                    Reopen review
                  </Button>
                )}
              </Inline>
              {a.items.length === 0 && (
                <SectionMessage appearance="information">
                  <Text>No Jira issue or Confluence page is traced to the changed clauses. Name the issues inside the clause (for example "Implemented by MED-12") to trace them.</Text>
                </SectionMessage>
              )}
              {GROUPS.map(({ kind, title }) => {
                const items = a.items.filter((i) => i.kind === kind);
                if (items.length === 0) return null;
                return (
                  <Stack key={kind} space="space.100">
                    <Heading size="xsmall">{`${title} (${items.length})`}</Heading>
                    {items.map((i) => (
                      <ItemRow key={i.id} assessmentId={a.id} item={i} siteUrl={a.siteUrl} closed={closed} onChanged={onChanged} />
                    ))}
                  </Stack>
                );
              })}
              {graph && !closed && <GraphFinder id={a.id} onChanged={onChanged} />}
            </Stack>
          </Box>
        </TabPanel>

        <TabPanel>
          <Box paddingBlockStart="space.200">
            <Stack space="space.150">
              {a.changes.map((c) => (
                <ChangeCard key={c.clauseId} change={c} />
              ))}
            </Stack>
          </Box>
        </TabPanel>

        <TabPanel>
          <Box paddingBlockStart="space.200">
            <AuditTrail id={a.id} stamp={a.logHead} />
          </Box>
        </TabPanel>
      </Tabs>
    </Stack>
  );
}
