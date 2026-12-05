import React, { useCallback, useEffect, useState } from "react";
import ForgeReconciler, { Button, DynamicTable, EmptyState, Heading, Inline, Link, Lozenge, SectionMessage, Spinner, Stack, Text } from "@forge/react";
import { call, type Assessment, type AssessmentSummary } from "./api";
import { AssessmentView } from "./review";

type Filter = "open" | "closed" | "all";

/** Confluence global page: the change register. Every assessed change, its review state, and the review itself. */
function App() {
  const [list, setList] = useState<AssessmentSummary[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [filter, setFilter] = useState<Filter>("open");
  const [selected, setSelected] = useState<string | null>(null);
  const [detail, setDetail] = useState<{ assessment?: Assessment; graph?: boolean; error?: string } | null>(null);

  const loadList = useCallback(async () => {
    try {
      setList((await call("listAssessments")).assessments);
      setFailed(false);
    } catch {
      setFailed(true);
      setList((l) => l ?? []);
    }
  }, []);
  const loadDetail = useCallback(async (id: string) => {
    try {
      setDetail(await call("getAssessment", { id }));
    } catch {
      setDetail({ error: "Couldn't load the assessment. Try again in a moment." });
    }
  }, []);

  useEffect(() => {
    void loadList();
  }, [loadList]);

  const open = (id: string) => {
    setSelected(id);
    setDetail(null);
    void loadDetail(id);
  };
  const back = () => {
    setSelected(null);
    setDetail(null);
    void loadList();
  };

  if (selected) {
    return (
      <Stack space="space.200">
        <Inline>
          <Button appearance="subtle" spacing="compact" onClick={back}>
            ← Change register
          </Button>
        </Inline>
        {!detail && <Spinner label="Loading the assessment" />}
        {detail?.error && (
          <SectionMessage appearance="warning">
            <Text>{detail.error}</Text>
          </SectionMessage>
        )}
        {detail?.assessment && <AssessmentView assessment={detail.assessment} graph={Boolean(detail.graph)} onChanged={() => void loadDetail(selected)} />}
      </Stack>
    );
  }

  if (!list) return <Spinner label="Loading the change register" />;
  const shown = list.filter((a) => filter === "all" || a.status === filter);
  const count = (f: Filter) => list.filter((a) => f === "all" || a.status === f).length;

  const head = {
    cells: [
      { key: "page", content: "Controlled document" },
      { key: "change", content: "Change" },
      { key: "clauses", content: "Changed clauses" },
      { key: "review", content: "To review" },
      { key: "tasks", content: "Tasks" },
      { key: "status", content: "Review" },
      { key: "when", content: "Assessed" },
      { key: "open", content: "" },
    ],
  };
  const rows = shown.map((a) => ({
    key: a.id,
    cells: [
      { key: "page", content: a.pageUrl ? <Link href={a.pageUrl} openNewTab>{a.pageTitle}</Link> : <Text>{a.pageTitle}</Text> },
      { key: "change", content: <Text>{`v${a.fromVersion} → v${a.toVersion}`}</Text> },
      { key: "clauses", content: <Text>{`${a.clauses.slice(0, 5).join(", ")}${a.clauses.length > 5 ? "…" : ""}`}</Text> },
      { key: "review", content: <Text>{a.outstanding > 0 ? `${a.outstanding} waiting of ${a.toReview}` : `${a.toReview}`}</Text> },
      { key: "tasks", content: <Text>{String(a.tasks)}</Text> },
      { key: "status", content: <Lozenge appearance={a.status === "closed" ? "success" : "inprogress"}>{a.status === "closed" ? "Closed" : "Open"}</Lozenge> },
      { key: "when", content: <Text>{new Date(a.createdAt).toLocaleString()}</Text> },
      { key: "open", content: <Button spacing="compact" onClick={() => open(a.id)}>Review</Button> },
    ],
  }));

  return (
    <Stack space="space.300">
      <Stack space="space.100">
        <Heading size="large">Change register</Heading>
        <Text color="color.text.subtle">
          Every assessed change to a controlled document: which clauses changed, which Jira requirements, tests and
          procedures they reach, and where the review stands. You see the documents you can open.
        </Text>
      </Stack>
      {failed && (
        <SectionMessage appearance="warning">
          <Text>Couldn't load the register. Try again in a moment.</Text>
        </SectionMessage>
      )}
      <Inline space="space.100" shouldWrap>
        {(["open", "closed", "all"] as const).map((f) => (
          <Button key={f} spacing="compact" appearance={filter === f ? "primary" : "default"} onClick={() => setFilter(f)}>
            {`${f === "open" ? "Open reviews" : f === "closed" ? "Closed" : "All"} (${count(f)})`}
          </Button>
        ))}
        <Button appearance="subtle" spacing="compact" onClick={() => void loadList()}>
          Refresh
        </Button>
      </Inline>
      {shown.length === 0 ? (
        <EmptyState
          header={filter === "open" ? "No open reviews" : "Nothing here yet"}
          description="When a controlled page is published with changed clauses, the assessment appears here. Mark a page as controlled with the label set in the app settings."
        />
      ) : (
        <DynamicTable head={head} rows={rows} rowsPerPage={20} />
      )}
    </Stack>
  );
}

ForgeReconciler.render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
