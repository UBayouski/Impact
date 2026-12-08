// Registers Compliance Change Impact's Teamwork Graph queries.
//
// The endpoint only accepts a logged-in browser session (API tokens are rejected), so:
//   1. Put the app's UUID (from manifest.yml, app.id) in APP_ID below.
//   2. Open https://<your-site>.atlassian.net in the browser, logged in as an app contributor.
//   3. Open DevTools → Console (F12). Chrome may ask you to type "allow pasting" first.
//   4. Paste this whole file and press Enter.
// It prints the `forge variables set` commands to run next. Re-running is safe: identical
// queries return the existing keys. The Cypher must match TWG_CYPHER in src/twg.ts.

(async () => {
  const APP_ID = "99d56170-36a1-4c51-9e56-c6c5c5046840";
  const RELATED =
    "jira_work_item_has_child_jira_work_item|jira_work_item_links_jira_work_item|jira_work_item_blocks_jira_work_item";
  const pageParam = [{ name: "pageAri", type: "ARI", required: true }];
  const PAGE = "MATCH (p:ConfluencePage {ari: $pageAri})-[:content_entity_links_entity]->(w:JiraWorkItem)";
  const variables = {
    TWG_PAGE_ITEMS_QUERY: [
      ["impact-page-links-items", `${PAGE} RETURN w LIMIT 50`, pageParam],
      ["impact-items-link-page", "MATCH (w:JiraWorkItem)-[:content_entity_links_entity]->(p:ConfluencePage {ari: $pageAri}) RETURN w LIMIT 50", pageParam],
    ],
    TWG_PAGE_RELATED_QUERY: [
      ["impact-related-out", `${PAGE} MATCH (w)-[:${RELATED}]->(r:JiraWorkItem) RETURN r, w LIMIT 50`, pageParam],
      ["impact-related-in", `${PAGE} MATCH (r:JiraWorkItem)-[:${RELATED}]->(w) RETURN r, w LIMIT 50`, pageParam],
    ],
  };

  const appId = `ari:cloud:ecosystem::app/${APP_ID}`;
  const commands = [];
  let failed = 0;
  for (const [variable, queries] of Object.entries(variables)) {
    const keys = [];
    for (const [name, cypher, paramsSchema] of queries) {
      const res = await fetch("/gateway/api/twg/cypher-queries", {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify({ appId, name, cypher, paramsSchema }),
      });
      const body = await res.json().catch(() => null);
      console.log(`${name}: HTTP ${res.status}`, body);
      if (body?.queryKey) keys.push(body.queryKey);
      else failed++;
    }
    // Quoted: in PowerShell an unquoted a,b becomes two arguments.
    if (keys.length) commands.push(`forge variables set -e development ${variable} "${keys.join(",")}"`);
  }
  console.log(`\nRun from the repo root (repeat with -e production), then redeploy:\n${commands.map((c) => `  ${c}`).join("\n")}`);
  if (failed) console.warn(`\n${failed} quer${failed === 1 ? "y" : "ies"} failed to register. Copy the output above and share it.`);
})();
