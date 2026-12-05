import Resolver from "@forge/resolver";
import { listSpaces } from "./confluence";
import { listProjects } from "./jira";
import { DEFAULT_SETTINGS, getSettings, saveSettings, type Settings } from "./settings";

// Backend for the Jira admin page only (jira:adminPage is limited to Jira admins).
const resolver = new Resolver();

resolver.define("getSettings", async () => {
  const [settings, projects, spaces] = await Promise.all([getSettings(), listProjects(), listSpaces()]);
  return { settings, defaults: DEFAULT_SETTINGS, projects, spaces };
});

resolver.define("saveSettings", async ({ payload }) => {
  const saved = await saveSettings(payload as Partial<Settings>);
  console.log("[settings] saved");
  return { ok: true, settings: saved };
});

export const settingsResolver = resolver.getDefinitions();
