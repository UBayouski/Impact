import { kvs } from "@forge/kvs";

// Admin settings, edited on the Jira admin page. The app is one installation across Jira and
// Confluence (see app.compatibility in the manifest), so every module reads the same storage.

export interface Settings {
  /** Master switch for automatic assessment when a controlled page is published. */
  enabled: boolean;
  /** Pages with this Confluence label are controlled. Empty = label not used. */
  label: string;
  /** Every page in these spaces is controlled. */
  spaces: string[];
  /** Jira projects searched for items that cite a clause. Empty = all projects. */
  projects: string[];
  /** Project for review tasks. Empty = the affected item's own project. */
  taskProject: string;
  /** Create review tasks for items judged "affected" without waiting for a reviewer. */
  autoTasks: boolean;
  /** Let the model judge which linked items the change really affects. Off = every linked item needs review. */
  useLlm: boolean;
}

export const DEFAULT_SETTINGS: Settings = {
  enabled: true,
  label: "controlled",
  spaces: [],
  projects: [],
  taskProject: "",
  autoTasks: false,
  useLlm: true,
};

const KEY = "settings";

export async function getSettings(): Promise<Settings> {
  const stored = await kvs.get<Partial<Settings>>(KEY);
  return { ...DEFAULT_SETTINGS, ...(stored ?? {}) };
}

const PROJECT = /^[A-Z][A-Z0-9_]{0,19}$/;
const SPACE = /^[A-Z0-9~][A-Z0-9_~]{0,254}$/;

/** Validate and store. Returns the saved value. */
export async function saveSettings(input: Partial<Settings>): Promise<Settings> {
  const settings = cleanSettings(input);
  await kvs.set(KEY, settings);
  return settings;
}

export function cleanSettings(input: Partial<Settings>): Settings {
  const keys = (v: unknown, re: RegExp) =>
    [...new Set((Array.isArray(v) ? v : []).map((s) => String(s).trim().toUpperCase()).filter((s) => re.test(s)))];
  const label = String(input.label ?? DEFAULT_SETTINGS.label).trim().toLowerCase();
  const taskProject = String(input.taskProject ?? "").trim().toUpperCase();
  return {
    enabled: input.enabled !== false,
    // Confluence labels: no spaces, and nothing that could break out of a CQL string.
    label: /^[a-z0-9][a-z0-9_.:-]{0,49}$/.test(label) ? label : "",
    spaces: keys(input.spaces, SPACE),
    projects: keys(input.projects, PROJECT),
    taskProject: PROJECT.test(taskProject) ? taskProject : "",
    autoTasks: input.autoTasks === true,
    useLlm: input.useLlm !== false,
  };
}
