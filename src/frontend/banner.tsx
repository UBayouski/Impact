import React, { useCallback, useEffect, useState } from "react";
import ForgeReconciler, { Button, Inline, Modal, ModalBody, ModalFooter, ModalHeader, ModalTitle, ModalTransition, SectionMessage, Stack, Text, useProductContext } from "@forge/react";
import { call, type Assessment } from "./api";
import { AssessmentView, countsLine } from "./review";

/**
 * Confluence page banner: nothing on ordinary pages or when a review is closed; on a controlled
 * page whose latest change is still under review, one line saying what it reaches, with the full
 * review in a dialog (the banner area itself doesn't scroll).
 */
function App() {
  const context = useProductContext();
  const [assessment, setAssessment] = useState<Assessment | undefined>();
  const [graph, setGraph] = useState(false);
  const [open, setOpen] = useState(false);

  const load = useCallback(async () => {
    try {
      const res = await call("getPageImpact");
      setAssessment(res.assessment);
      setGraph(Boolean(res.graph));
    } catch {
      setAssessment(undefined); // The byline popup reports errors; the banner just stays hidden.
    }
  }, []);

  // The banner also renders on space pages, which have no content id.
  const pageId = (context?.extension as { content?: { id?: string } } | undefined)?.content?.id;
  useEffect(() => {
    if (pageId) void load();
  }, [pageId, load]);

  if (!assessment || assessment.status === "closed") return null;
  const clauses = assessment.changes.map((c) => c.clauseId);

  return (
    <>
      <SectionMessage appearance="warning" title={`Change under review: version ${assessment.toVersion} changed clause${clauses.length === 1 ? "" : "s"} ${clauses.slice(0, 6).join(", ")}${clauses.length > 6 ? "…" : ""}`}>
        <Stack space="space.100">
          <Text>{countsLine(assessment.items)}</Text>
          <Inline>
            <Button appearance="primary" spacing="compact" onClick={() => setOpen(true)}>
              Review impact
            </Button>
          </Inline>
        </Stack>
      </SectionMessage>
      <ModalTransition>
        {open && (
          <Modal onClose={() => setOpen(false)} width="x-large">
            <ModalHeader>
              <ModalTitle>Change impact</ModalTitle>
            </ModalHeader>
            <ModalBody>
              <AssessmentView assessment={assessment} graph={graph} onChanged={() => void load()} />
            </ModalBody>
            <ModalFooter>
              <Button onClick={() => setOpen(false)}>Done</Button>
            </ModalFooter>
          </Modal>
        )}
      </ModalTransition>
    </>
  );
}

ForgeReconciler.render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
