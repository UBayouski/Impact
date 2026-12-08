import api, { __getRuntime } from "@forge/api";

// Teamwork Graph: Jira work items the graph connects to a controlled page, including ones the
// page text never names (smart links from the issue side, and issues one link further away).
// New apps can't send raw Cypher, so the queries are registered once as persisted queries
// (scripts/register-twg-queries.js) and their keys set as Forge variables (comma-separated):
//   TWG_PAGE_ITEMS_QUERY, TWG_PAGE_RELATED_QUERY
// The graph API only works as a user, so this runs from the review screen and the Rovo agent,
// never from the background worker. Without the variables the feature is simply absent.

const RELATED = "jira_work_item_has_child_jira_work_item|jira_work_item_links_jira_work_item|jira_work_item_blocks_jira_work_item";

/** The Cypher behind each registered query; the registration script must use the same text. */
export const TWG_CYPHER = {
  pageItems: {
    pageToItem: "MATCH (p:ConfluencePage {ari: $pageAri})-[:content_entity_links_entity]->(w:JiraWorkItem) RETURN w LIMIT 50",
    itemToPage: "MATCH (w:JiraWorkItem)-[:content_entity_links_entity]->(p:ConfluencePage {ari: $pageAri}) RETURN w LIMIT 50",
  },
  pageRelated: {
    outgoing: `MATCH (p:ConfluencePage {ari: $pageAri})-[:content_entity_links_entity]->(w:JiraWorkItem) MATCH (w)-[:${RELATED}]->(r:JiraWorkItem) RETURN r, w LIMIT 50`,
    incoming: `MATCH (p:ConfluencePage {ari: $pageAri})-[:content_entity_links_entity]->(w:JiraWorkItem) MATCH (r:JiraWorkItem)-[:${RELATED}]->(w) RETURN r, w LIMIT 50`,
  },
};

const ENV = { pageItems: "TWG_PAGE_ITEMS_QUERY", pageRelated: "TWG_PAGE_RELATED_QUERY" } as const;

function queryKeys(kind: keyof typeof ENV): string[] {
  return (process.env[ENV[kind]] ?? "").split(/[\s,]+/).filter(Boolean);
}

export function graphConfigured(): boolean {
  return queryKeys("pageItems").length > 0 || queryKeys("pageRelated").length > 0;
}

// Operation names must look like company_operation, or the API answers 200 with errors.
const OPERATION = "impact_graphQuery";
const NODE = `id data { __typename
  ... on JiraWorkItem { id key }
  ... on ConfluencePage { id title } }`;
const QUERY = `query ${OPERATION}($queryKey: String!, $queryParams: CypherRequestParams) {
  customQuery(queryKey: $queryKey, queryParams: $queryParams, first: 25) {
    edges { node { columns { key value { __typename
      ... on CypherQueryResultNode { ${NODE} }
      ... on CypherQueryResultListNode { nodes { ${NODE} } }
    } } } }
  }
}`;

async function runQuery(queryKey: string, queryParams: Record<string, string>): Promise<unknown> {
  const res = await api.asUser().requestTeamworkGraph(QUERY, { queryKey, queryParams }, OPERATION);
  const body = (await res.json()) as { data?: unknown; errors?: { message: string; extensions?: { code?: string } }[] };
  // Failures often come back as HTTP 200 with errors and no data.
  if (!res.ok || body.errors?.length || !body.data) {
    const why = body.errors?.map((e) => [e.extensions?.code, e.message].filter(Boolean).join(": ")).join("; ") ?? "no data";
    throw new Error(`Teamwork Graph query ${queryKey}: HTTP ${res.status} ${why}`);
  }
  return body.data;
}

function cloudId(): string {
  const id = /site\/([0-9a-f-]+)/i.exec(__getRuntime().contextAri ?? "")?.[1];
  if (!id) throw new Error("Teamwork Graph: no cloud id in the runtime context");
  return id;
}

export interface GraphItem {
  key: string;
  /** For items one link away: the issue on the page they are linked to. */
  through?: string;
}

/** Work items the graph connects to the page: directly, and one issue link further. */
export async function graphItemsForPage(pageId: string): Promise<GraphItem[]> {
  const pageAri = `ari:cloud:confluence:${cloudId()}:page/${pageId}`;
  // One query failing must not hide what the others found; fail only when all of them fail.
  const run = async (kind: keyof typeof ENV) => {
    const settled = await Promise.allSettled(queryKeys(kind).map((k) => runQuery(k, { pageAri })));
    const ok: unknown[] = [];
    for (const s of settled) {
      if (s.status === "fulfilled") ok.push(s.value);
      else console.warn(`[twg] ${String(s.reason)}`);
    }
    return { ok, failed: settled.length - ok.length };
  };
  const [d, r] = await Promise.all([run("pageItems"), run("pageRelated")]);
  if (d.ok.length + r.ok.length === 0 && d.failed + r.failed > 0) throw new Error("Teamwork Graph: every query failed");
  const [direct, related] = [d.ok, r.ok];
  const items = new Map<string, GraphItem>();
  for (const item of direct.flatMap(collectItems)) items.set(item.key, item);
  for (const item of related.flatMap(collectRelatedItems)) if (!items.has(item.key)) items.set(item.key, item);
  console.log(`[twg] page ${pageId}: ${items.size} work item(s)`, [...items.values()].map((i) => (i.through ? `${i.key}<-${i.through}` : i.key)));
  return [...items.values()];
}

// --- Result parsing (pure, unit-tested) ---------------------------------------------------------

type Obj = Record<string, unknown>;

function dataNodes(v: unknown, out: Obj[] = []): Obj[] {
  if (!v || typeof v !== "object") return out;
  if (Array.isArray(v)) {
    v.forEach((x) => dataNodes(x, out));
    return out;
  }
  const o = v as Obj;
  if (typeof o.__typename === "string" && o.__typename !== "CypherQueryResultNode" && o.__typename !== "CypherQueryResultListNode" && "id" in o) out.push(o);
  Object.values(o).forEach((x) => dataNodes(x, out));
  return out;
}

function rows(data: unknown): { key: string; value: unknown }[][] {
  const edges = (data as { customQuery?: { edges?: { node?: { columns?: { key: string; value: unknown }[] } }[] } })?.customQuery?.edges ?? [];
  return edges.map((e) => e.node?.columns ?? []);
}

const keyOf = (o: Obj | undefined) => (o && o.__typename === "JiraWorkItem" && typeof o.key === "string" ? o.key : undefined);

/** Every JiraWorkItem in the result. */
export function collectItems(data: unknown): GraphItem[] {
  const keys = dataNodes(data).flatMap((o) => keyOf(o) ?? []);
  return [...new Set(keys)].map((key) => ({ key }));
}

/** Rows of (r = related item, w = item linked on the page). */
export function collectRelatedItems(data: unknown): GraphItem[] {
  return rows(data).flatMap((columns): GraphItem[] => {
    const col = (name: string) => keyOf(dataNodes(columns.find((c) => c.key === name)?.value)[0]);
    const key = col("r");
    const through = col("w");
    if (!key || key === through) return [];
    return [through ? { key, through } : { key }];
  });
}
