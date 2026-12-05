import React, { useEffect, useState } from "react";
import ForgeReconciler, { Box, Button, Heading, HelperMessage, Inline, Label, SectionMessage, Select, Spinner, Stack, Text, Textfield, Toggle } from "@forge/react";
import { invoke } from "@forge/bridge";
import type { Settings } from "../settings";

type Option = { value: string; label: string };
interface Loaded {
  settings: Settings;
  defaults: Settings;
  projects: Option[];
  spaces: Option[];
}
const SAME: Option = { value: "", label: "The affected item's own project" };
const pick = (options: Option[], values: string[]) => values.map((v) => options.find((o) => o.value === v) ?? { value: v, label: v });

/** Jira admin page: which pages are controlled, where linked work is searched, how review tasks are made. */
function App() {
  const [data, setData] = useState<Loaded | null>(null);
  const [s, setS] = useState<Settings | null>(null);
  // The text box is uncontrolled (a controlled one loses fast typing); a new key shows a new saved value.
  const [labelKey, setLabelKey] = useState(0);
  const [status, setStatus] = useState<"idle" | "saving" | "saved" | "error">("idle");
  const [loadFailed, setLoadFailed] = useState(false);

  useEffect(() => {
    (invoke("getSettings") as Promise<Loaded>)
      .then((d) => {
        setData(d);
        setS(d.settings);
        setLabelKey((k) => k + 1);
      })
      .catch(() => setLoadFailed(true));
  }, []);

  if (loadFailed) {
    return (
      <SectionMessage appearance="error" title="Couldn't load settings">
        <Text>Reload the page to try again.</Text>
      </SectionMessage>
    );
  }
  if (!data || !s) return <Spinner label="Loading settings" />;

  const update = (patch: Partial<Settings>) => {
    setS({ ...s, ...patch });
    setStatus("idle");
  };
  const save = async () => {
    setStatus("saving");
    try {
      const res = (await invoke("saveSettings", s)) as { ok: boolean; settings: Settings };
      setS(res.settings);
      setLabelKey((k) => k + 1);
      setStatus("saved");
    } catch {
      setStatus("error");
    }
  };
  const nothingWatched = !s.label.trim() && s.spaces.length === 0;
  const taskOptions = [SAME, ...data.projects];

  return (
    <Stack space="space.300">
      <Stack space="space.100">
        <Heading size="large">Compliance Change Impact</Heading>
        <Text color="color.text.subtle">
          When a controlled Confluence page is published, the changed clauses are traced to the Jira requirements,
          tests and procedures that depend on them, and a review is opened with an audit trail.
        </Text>
      </Stack>

      <Inline space="space.100" alignBlock="center">
        <Toggle id="enabled" isChecked={s.enabled} onChange={() => update({ enabled: !s.enabled })} />
        <Label labelFor="enabled">Assess controlled pages automatically when they are published</Label>
      </Inline>

      <Section title="Which pages are controlled">
        <Stack space="space.050">
          <Label labelFor="label">Page label</Label>
          <Textfield key={labelKey} id="label" placeholder="controlled" defaultValue={s.label} onChange={(e) => update({ label: e.target.value })} />
          <HelperMessage>Pages with this Confluence label are under change control. Leave empty to use spaces only.</HelperMessage>
        </Stack>
        <Stack space="space.050">
          <Label labelFor="spaces">Spaces</Label>
          <Select
            inputId="spaces"
            isMulti
            placeholder="No whole spaces"
            options={data.spaces}
            value={pick(data.spaces, s.spaces)}
            onChange={(v: Option[] | null) => update({ spaces: (v ?? []).map((o) => o.value) })}
          />
          <HelperMessage>Every page in these spaces is controlled, with or without the label.</HelperMessage>
        </Stack>
        {nothingWatched && (
          <SectionMessage appearance="warning">
            <Text>No label and no space: no page is controlled, so nothing is assessed automatically.</Text>
          </SectionMessage>
        )}
      </Section>

      <Section title="Where linked work is found">
        <Stack space="space.050">
          <Label labelFor="projects">Jira projects searched for clause references</Label>
          <Select
            inputId="projects"
            isMulti
            placeholder="All projects"
            options={data.projects}
            value={pick(data.projects, s.projects)}
            onChange={(v: Option[] | null) => update({ projects: (v ?? []).map((o) => o.value) })}
          />
          <HelperMessage>
            Issues named inside a changed clause are always traced. This limits the extra search for issues that cite
            the clause number and the document title in their own text.
          </HelperMessage>
        </Stack>
        <Inline space="space.100" alignBlock="center">
          <Toggle id="llm" isChecked={s.useLlm} onChange={() => update({ useLlm: !s.useLlm })} />
          <Label labelFor="llm">Judge which linked items the change really affects (Forge LLM, data stays on Atlassian)</Label>
        </Inline>
        <Text size="small" color="color.text.subtlest">
          Off: every traced item is marked "Needs review". On or off, a traced item is never left out of the list.
        </Text>
      </Section>

      <Section title="Review tasks">
        <Stack space="space.050">
          <Label labelFor="taskProject">Create review tasks in</Label>
          <Select
            inputId="taskProject"
            options={taskOptions}
            value={taskOptions.find((o) => o.value === s.taskProject) ?? SAME}
            onChange={(o: Option | null) => update({ taskProject: o?.value ?? "" })}
          />
        </Stack>
        <Inline space="space.100" alignBlock="center">
          <Toggle id="auto" isChecked={s.autoTasks} onChange={() => update({ autoTasks: !s.autoTasks })} />
          <Label labelFor="auto">Create tasks automatically for items judged "Likely affected"</Label>
        </Inline>
        <Text size="small" color="color.text.subtlest">
          Automatic tasks are created by the app. Tasks a reviewer creates from the review are created under their name.
        </Text>
      </Section>

      {status === "saved" && (
        <SectionMessage appearance="success">
          <Text>Settings saved.</Text>
        </SectionMessage>
      )}
      {status === "error" && (
        <SectionMessage appearance="error">
          <Text>Couldn't save. Try again in a moment.</Text>
        </SectionMessage>
      )}
      <Inline space="space.100">
        <Button appearance="primary" isDisabled={status === "saving"} onClick={() => void save()}>
          {status === "saving" ? "Saving…" : "Save"}
        </Button>
        <Button appearance="subtle" isDisabled={status === "saving"} onClick={() => { setS(data.defaults); setLabelKey((k) => k + 1); setStatus("idle"); }}>
          Reset to defaults
        </Button>
      </Inline>
    </Stack>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <Box padding="space.200" backgroundColor="elevation.surface.sunken">
      <Stack space="space.200">
        <Heading size="small">{title}</Heading>
        {children}
      </Stack>
    </Box>
  );
}

ForgeReconciler.render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
