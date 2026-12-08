import React, { useCallback, useEffect, useState } from "react";
import ForgeReconciler, { Button, Inline, Lozenge, SectionMessage, Spinner, Stack, Text, useProductContext } from "@forge/react";
import { call, type Assessment, type AssessmentSummary } from "./api";
import { AssessmentView } from "./review";
import { timeAgo } from "./time";

type Loaded = { controlled: boolean; assessment?: Assessment; history?: AssessmentSummary[]; graph?: boolean; unassessed?: number };

/** Confluence byline popup: is this page under change control, and what did its latest change reach. */
function App() {
  const context = useProductContext();
  const [data, setData] = useState<Loaded | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<{ ok: boolean; text: string } | null>(null);
  const [starting, setStarting] = useState(false);

  const load = useCallback(async () => {
    try {
      setData(await call("getPageImpact"));
      setError(null);
    } catch {
      setError("Couldn't load the change impact. Try again in a moment.");
      setData((d) => d ?? { controlled: false });
    }
  }, []);

  useEffect(() => {
    if (context) void load();
  }, [context, load]);

  const assessNow = async () => {
    setStarting(true);
    try {
      const res = await call("assessNow");
      if (!res.ok) setStatus({ ok: false, text: res.reason ?? "Couldn't start the assessment." });
      else if (res.existing) {
        setStatus({ ok: true, text: "The latest version is already assessed." });
        void load();
      } else {
        setStatus({ ok: true, text: "Assessment started. Results usually appear within a minute; this view refreshes by itself." });
        for (const delay of [20_000, 45_000, 80_000]) setTimeout(() => void load(), delay);
        setTimeout(() => setStatus(null), 80_000);
      }
    } catch {
      setStatus({ ok: false, text: "Couldn't start the assessment. Try again in a moment." });
    }
    setStarting(false);
  };

  if (!data) return <Spinner label="Loading change impact" />;
  if (error) {
    return (
      <SectionMessage appearance="warning">
        <Text>{error}</Text>
      </SectionMessage>
    );
  }

  const assess = (
    <Stack space="space.100">
      {status && (
        <SectionMessage appearance={status.ok ? "information" : "warning"}>
          <Text>{status.text}</Text>
        </SectionMessage>
      )}
      <Inline>
        <Button spacing="compact" isDisabled={starting} onClick={() => void assessNow()}>
          {starting ? "Starting…" : "Assess the latest version"}
        </Button>
      </Inline>
    </Stack>
  );

  if (!data.controlled) {
    return (
      <Stack space="space.150">
        <SectionMessage appearance="information" title="Not a controlled page">
          <Text>
            Compliance Change Impact assesses pages that carry the controlled-document label or sit in a watched
            space. You can still compare this page's latest version with the previous one.
          </Text>
        </SectionMessage>
        {assess}
      </Stack>
    );
  }
  if (!data.assessment) {
    return (
      <Stack space="space.150">
        <SectionMessage appearance="success" title="Controlled page">
          <Text>No change has been assessed yet. The next time this page is published, the changed clauses are traced to the Jira requirements, tests and procedures that depend on them.</Text>
        </SectionMessage>
        {assess}
      </Stack>
    );
  }

  const older = (data.history ?? []).filter((h) => h.id !== data.assessment!.id).slice(0, 5);
  return (
    <Stack space="space.200">
      {data.unassessed && !status && (
        <SectionMessage appearance="warning" title={`Version ${data.unassessed} of this page is not assessed yet`}>
          <Text>{`The review below covers version ${data.assessment.toVersion}. New versions are usually assessed within a minute of publishing; you can also start it with "Assess the latest version" below.`}</Text>
        </SectionMessage>
      )}
      <AssessmentView assessment={data.assessment} graph={Boolean(data.graph)} onChanged={() => void load()} showPage={false} />
      {older.length > 0 && (
        <Stack space="space.050">
          <Text size="small" weight="semibold">Earlier changes</Text>
          {older.some((h) => h.status === "open") && (
            <Text size="small" color="color.text.subtle">Earlier reviews that are still open can be finished in the change register (Apps, then Change Impact).</Text>
          )}
          {older.map((h) => (
            <Inline key={h.id} space="space.100" alignBlock="center" shouldWrap>
              <Text size="small">{`Version ${h.fromVersion} → ${h.toVersion}: clause ${h.clauses.slice(0, 4).join(", ")}`}</Text>
              <Lozenge appearance={h.status === "closed" ? "success" : "inprogress"}>{h.status === "closed" ? "Closed" : "Open"}</Lozenge>
              <Text size="small" color="color.text.subtlest">{timeAgo(h.createdAt)}</Text>
            </Inline>
          ))}
        </Stack>
      )}
      {assess}
    </Stack>
  );
}

ForgeReconciler.render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
