#!/usr/bin/env node
// Demo data for Compliance Change Impact: a controlled requirements page for a medical-device
// team, the Jira requirements, tests and SOP task traced to its clauses, and an SOP page.
//
//   node scripts/seed.mjs            create project, space, issues, pages, label (idempotent)
//   node scripts/seed.mjs --change   publish a new version: clauses 7.3.2 and 7.3.5 change
//   node scripts/seed.mjs --reset    publish the original text again (to replay the demo)
//
// Reads ATLASSIAN_SITE, ATLASSIAN_EMAIL, ATLASSIAN_API_TOKEN from .env (and optional
// SEED_IMPACT_PROJECT, SEED_IMPACT_SPACE). Environment variables win.

import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const here = dirname(fileURLToPath(import.meta.url));
loadEnv(join(here, "..", ".env"));
// Same site and token as the sibling Sentinel checkout, if this repo has no .env of its own.
loadEnv(join(here, "..", "..", "sentinel", ".env"));

const SITE = required("ATLASSIAN_SITE").replace(/^https?:\/\//, "").replace(/\/$/, "");
const AUTH = "Basic " + Buffer.from(`${required("ATLASSIAN_EMAIL")}:${required("ATLASSIAN_API_TOKEN")}`).toString("base64");
const PROJECT = process.env.SEED_IMPACT_PROJECT ?? "MED";
const SPACE = process.env.SEED_IMPACT_SPACE ?? "QMS";
const LABEL = "controlled";
const DOC_TITLE = "QMS Design Control Requirements";
const SOP_TITLE = "SOP-012 Design Input Review";
const STATE_FILE = join(here, `.seed-state.${SITE}.json`);
const state = existsSync(STATE_FILE) ? JSON.parse(readFileSync(STATE_FILE, "utf8")) : {};
const save = () => writeFileSync(STATE_FILE, JSON.stringify(state, null, 2));

// The issues, in creation order. `links` are Jira issue links to earlier entries.
const ISSUES = [
  { id: "reqInputs", labels: ["requirement"], summary: "Design inputs are reviewed and approved within 30 days", text: "The design input record for each project is reviewed and approved by the project lead within 30 calendar days of creation. The approval is recorded in the design history file." },
  { id: "reqRisk", labels: ["requirement"], summary: "Design inputs include the risk management outputs", text: "Design inputs list the hazards and risk controls from the risk management file. This requirement does not depend on the review deadline." },
  { id: "testInputs", labels: ["test"], summary: "Verify the design input review deadline", text: "Test: create a design input record and confirm the system flags it as overdue when it is not approved after 30 days. Expected: an overdue flag on day 31.", links: ["reqInputs"] },
  { id: "sopTask", labels: ["sop"], summary: "Maintain SOP-012 Design Input Review", text: "Keep SOP-012 in line with the design input clause. The SOP currently says the project lead approves design inputs within 30 days." },
  { id: "reqOutputs", labels: ["requirement"], summary: "Design outputs are approved before release", text: "Design outputs are checked against the design inputs and approved before release to production." },
  { id: "reqRecords", labels: ["requirement"], summary: "Design records are retained for 5 years", text: "Design and development records are retained for 5 years after the device is last placed on the market." },
  { id: "testRecords", labels: ["test"], summary: "Verify design record retention", text: "Test: confirm that archived design records older than 5 years are the only ones eligible for deletion.", links: ["reqRecords"] },
  // Not named on the page: found because it cites the clause number and the document title.
  { id: "reqTraining", labels: ["requirement"], summary: "Train project leads on design input approval", text: `Project leads complete training on approving design inputs as required by ${DOC_TITLE}, clause 7.3.2, including the 30-day approval deadline.` },
];

const mode = process.argv[2] ?? "--seed";
if (mode === "--change") await publish(true);
else if (mode === "--reset") await publish(false);
else await seed();

// ---------------------------------------------------------------------------

async function seed() {
  const me = await api("GET", "/rest/api/3/myself");

  let project = await api("GET", `/rest/api/3/project/${PROJECT}`, undefined, { allow404: true });
  if (!project) {
    project = await api("POST", "/rest/api/3/project", {
      key: PROJECT,
      name: "Medical Device QMS",
      projectTypeKey: "software",
      projectTemplateKey: "com.pyxis.greenhopper.jira:gh-simplified-kanban-classic",
      leadAccountId: me.accountId,
      assigneeType: "UNASSIGNED",
    });
    log(`created Jira project ${PROJECT}`);
  } else log(`Jira project ${PROJECT} exists`);

  let space = (await api("GET", `/wiki/api/v2/spaces?keys=${SPACE}`)).results?.[0];
  if (!space) {
    await api("POST", "/wiki/rest/api/space", { key: SPACE, name: "Quality Management System" });
    space = (await api("GET", `/wiki/api/v2/spaces?keys=${SPACE}`)).results?.[0];
    log(`created Confluence space ${SPACE}`);
  } else log(`Confluence space ${SPACE} exists`);

  state.issues ??= {};
  const types = await api("GET", `/rest/api/3/issue/createmeta/${PROJECT}/issuetypes`);
  const list = types.issueTypes ?? types.values ?? [];
  const type = list.find((t) => t.name === "Task") ?? list.find((t) => !t.subtask);
  for (const spec of ISSUES) {
    if (state.issues[spec.id]) continue;
    const issue = await api("POST", "/rest/api/3/issue", {
      fields: { project: { key: PROJECT }, issuetype: { id: type.id }, summary: spec.summary, description: adfDoc([para(spec.text)]), labels: spec.labels },
    });
    state.issues[spec.id] = issue.key;
    save();
    log(`created ${issue.key} (${spec.labels[0]}): ${spec.summary}`);
    for (const target of spec.links ?? []) {
      await api("POST", "/rest/api/3/issueLink", { type: { name: "Relates" }, inwardIssue: { key: issue.key }, outwardIssue: { key: state.issues[target] } })
        .then(() => log(`linked ${issue.key} to ${state.issues[target]}`))
        .catch((e) => console.warn(`  couldn't link ${issue.key} to ${state.issues[target]}: ${e.message}`));
    }
  }

  if (!state.pageId) {
    const page = await api("POST", "/wiki/api/v2/pages", {
      spaceId: space.id,
      status: "current",
      title: DOC_TITLE,
      body: { representation: "atlas_doc_format", value: JSON.stringify(controlledPage(false)) },
    });
    state.pageId = page.id;
    state.pageUrl = `https://${SITE}/wiki${page._links?.webui ?? ""}`;
    save();
    log(`created controlled page ${page.id}`);
  } else log(`controlled page ${state.pageId} exists`);

  if (!state.labelled) {
    await api("POST", `/wiki/rest/api/content/${state.pageId}/label`, [{ prefix: "global", name: LABEL }]);
    state.labelled = true;
    save();
    log(`labelled the page "${LABEL}"`);
  }

  if (!state.sopPageId) {
    const page = await api("POST", "/wiki/api/v2/pages", {
      spaceId: space.id,
      status: "current",
      title: SOP_TITLE,
      body: { representation: "atlas_doc_format", value: JSON.stringify(sopPage()) },
    });
    state.sopPageId = page.id;
    save();
    log(`created SOP page ${page.id}`);
  } else log(`SOP page ${state.sopPageId} exists`);

  console.log(`
Done.
  Controlled page: ${state.pageUrl}
  Jira project:    https://${SITE}/jira/software/c/projects/${PROJECT}/issues

Next: node scripts/seed.mjs --change   (then reload the page: a "Change under review" banner appears within a minute)`);
}

/** Publish the changed or the original text as a new version of the controlled page. */
async function publish(changed) {
  if (!state.pageId) throw new Error("Run the seed first.");
  const page = await api("GET", `/wiki/api/v2/pages/${state.pageId}`);
  await api("PUT", `/wiki/api/v2/pages/${state.pageId}`, {
    id: state.pageId,
    status: "current",
    title: page.title,
    body: { representation: "atlas_doc_format", value: JSON.stringify(controlledPage(changed)) },
    version: { number: page.version.number + 1, message: changed ? "Shorter review deadline, QA approval, longer retention" : "Demo reset" },
  });
  log(`published version ${page.version.number + 1} of the controlled page (${changed ? "changed clauses 7.3.2 and 7.3.5" : "original text"})`);
  if (changed) console.log(`Watch: forge logs -e development\nThen open: ${state.pageUrl}`);
  else console.log("The reset is itself a change to clauses 7.3.2 and 7.3.5, so it is assessed too. Close that review, or ignore it.");
}

// ---------------------------------------------------------------------------

function controlledPage(changed) {
  const k = state.issues;
  const link = (key) => ({ type: "inlineCard", attrs: { url: `https://${SITE}/browse/${key}` } });
  // Plain keys for the app's trace, smart links so Teamwork Graph connects the page to the work items.
  const trace = (label, keys) => ({
    type: "paragraph",
    content: [{ type: "text", text: `${label}: ` }, ...keys.flatMap((key, i) => [{ type: "text", text: `${i ? ", " : ""}${key} ` }, link(key)])],
  });
  return adfDoc([
    para("Controlled document. Owner: Quality Assurance. Changes to this page are subject to change control: every published version is assessed for its impact on linked requirements, tests and procedures."),
    heading(2, "7.3.1 Design and development planning"),
    para("Each project has a design and development plan that names the stages, the reviews at each stage, and who is responsible."),
    heading(2, "7.3.2 Design inputs"),
    para(
      changed
        ? "Design inputs are recorded for every project and include functional, performance, safety and regulatory requirements. The design input record is reviewed and approved by the project lead and by Quality Assurance within 14 calendar days of creation."
        : "Design inputs are recorded for every project and include functional, performance, safety and regulatory requirements. The design input record is reviewed and approved by the project lead within 30 calendar days of creation.",
    ),
    para("Design inputs include the outputs of risk management."),
    trace("Implemented by", [k.reqInputs, k.reqRisk]),
    trace("Verified by", [k.testInputs]),
    trace("Procedure", [k.sopTask]),
    heading(2, "7.3.3 Design outputs"),
    para("Design outputs are checked against the design inputs and approved before release."),
    trace("Implemented by", [k.reqOutputs]),
    heading(2, "7.3.4 Design review"),
    para("A design review is held at the end of each stage named in the plan. Participants include a person independent of the stage under review."),
    heading(2, "7.3.5 Design records"),
    para(
      changed
        ? "Design and development records are retained for 10 years after the device is last placed on the market."
        : "Design and development records are retained for 5 years after the device is last placed on the market.",
    ),
    trace("Implemented by", [k.reqRecords]),
    trace("Verified by", [k.testRecords]),
  ]);
}

function sopPage() {
  return adfDoc([
    para(`This procedure implements ${DOC_TITLE}, clause 7.3.2.`),
    heading(2, "Purpose"),
    para("Describe how design inputs are reviewed and approved."),
    heading(2, "Procedure"),
    bullets([
      "The project lead creates the design input record.",
      "The project lead reviews and approves the record within 30 calendar days of creation.",
      "The approval is filed in the design history file.",
    ]),
    heading(2, "Records"),
    para("Approved design input records are kept in the design history file."),
  ]);
}

function adfDoc(content) {
  return { type: "doc", version: 1, content };
}
function para(text) {
  return { type: "paragraph", content: [{ type: "text", text }] };
}
function heading(level, text) {
  return { type: "heading", attrs: { level }, content: [{ type: "text", text }] };
}
function bullets(items) {
  return { type: "bulletList", content: items.map((t) => ({ type: "listItem", content: [para(t)] })) };
}

async function api(method, path, body, { allow404 = false } = {}) {
  const res = await fetch(`https://${SITE}${path}`, {
    method,
    headers: { Authorization: AUTH, Accept: "application/json", ...(body ? { "Content-Type": "application/json" } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (allow404 && res.status === 404) return null;
  const text = await res.text();
  if (!res.ok) throw new Error(`${method} ${path} → ${res.status}: ${text.slice(0, 400)}`);
  return text ? JSON.parse(text) : {};
}

function loadEnv(file) {
  if (!existsSync(file)) return;
  for (const line of readFileSync(file, "utf8").split(/\r?\n/)) {
    const m = /^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/.exec(line);
    if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^["']|["']$/g, "");
  }
}
function required(name) {
  const v = process.env[name];
  if (!v) {
    console.error(`Missing ${name}. Copy .env.example to .env and fill it in.`);
    process.exit(1);
  }
  return v;
}
function log(msg) {
  console.log(`✔ ${msg}`);
}
