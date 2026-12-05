import React, { useCallback, useEffect, useState } from "react";
import ForgeReconciler, { Button, Inline, Link, Lozenge, SectionMessage, Spinner, Stack, Text } from "@forge/react";
import { call, type IssueImpact } from "./api";
import { ChangeCard, ItemRow } from "./review";
import { timeAgo } from "./time";

/** Jira issue panel: changes to controlled documents that reach this issue, and the decision on each. */
function App() {
  const [impacts, setImpacts] = useState<IssueImpact[] | null>(null);
  const [hidden, setHidden] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await call("getIssueImpact");
      setImpacts(res.impacts);
      setHidden(res.hidden ?? 0);
      setError(res.error ?? null);
    } catch {
      setError("Couldn't load document changes. Try again in a moment.");
      setImpacts((i) => i ?? []);
    }
    setLoading(false);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  if (!impacts) return <Spinner label="Loading document changes" />;
  const refresh = (
    <Inline>
      <Button appearance="subtle" spacing="compact" isDisabled={loading} onClick={() => void load()}>
        {loading ? "Refreshing…" : "Refresh"}
      </Button>
    </Inline>
  );
  if (error) {
    return (
      <Stack space="space.100">
        <SectionMessage appearance="warning">
          <Text>{error}</Text>
        </SectionMessage>
        {refresh}
      </Stack>
    );
  }
  if (impacts.length === 0) {
    return (
      <Stack space="space.100">
        <SectionMessage appearance="information">
          <Text>
            {hidden > 0
              ? `${hidden} change${hidden === 1 ? "" : "s"} to a controlled document reach this issue, on a page you can't open.`
              : "No change to a controlled document reaches this issue. When a clause that names this issue changes, it shows up here."}
          </Text>
        </SectionMessage>
        {refresh}
      </Stack>
    );
  }

  return (
    <Stack space="space.300">
      {impacts.map(({ assessment: a, item, changes }) => (
        <Stack key={a.id} space="space.100">
          <Inline space="space.100" alignBlock="center" shouldWrap>
            {a.pageUrl ? <Link href={a.pageUrl} openNewTab>{a.pageTitle}</Link> : <Text weight="semibold">{a.pageTitle}</Text>}
            <Lozenge>{`Version ${a.fromVersion} → ${a.toVersion}`}</Lozenge>
            <Lozenge appearance={a.status === "closed" ? "success" : "inprogress"}>{a.status === "closed" ? "Review closed" : "Review open"}</Lozenge>
            <Text size="small" color="color.text.subtlest">{timeAgo(a.createdAt)}</Text>
          </Inline>
          {changes.slice(0, 3).map((c) => (
            <ChangeCard key={c.clauseId} change={c} />
          ))}
          <ItemRow assessmentId={a.id} item={item} closed={a.status === "closed"} onChanged={() => void load()} />
        </Stack>
      ))}
      {hidden > 0 && <Text size="small" color="color.text.subtle">{`${hidden} more on pages you can't open.`}</Text>}
      {refresh}
    </Stack>
  );
}

ForgeReconciler.render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
