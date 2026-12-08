import api, { route } from "@forge/api";
import type { AdfDoc } from "context-diff";
import { citesClause } from "./diff";
import type { Settings } from "./settings";

export type Fetcher = ReturnType<typeof api.asApp> | ReturnType<typeof api.asUser>;

export interface PageVersion {
  id: string;
  title: string;
  version: number;
  url?: string;
  /** e.g. https://example.atlassian.net */
  siteUrl?: string;
  doc: AdfDoc;
}

type Res = { ok: boolean; status: number; json(): Promise<unknown>; text(): Promise<string> };

export async function json<T>(res: Res): Promise<T> {
  if (!res.ok) throw new Error(`HTTP ${res.status}: ${(await res.text()).slice(0, 200)}`);
  return (await res.json()) as T;
}

interface PageResponse {
  id: string;
  title: string;
  version: { number: number };
  body: { atlas_doc_format: { value: string } };
  _links?: { webui?: string; base?: string };
}

/** One version of a page (the current one when `version` is omitted), with its body as ADF. */
export async function getPage(pageId: string, version?: number, as: Fetcher = api.asApp()): Promise<PageVersion> {
  const res = version
    ? await as.requestConfluence(route`/wiki/api/v2/pages/${pageId}?body-format=atlas_doc_format&version=${version}`)
    : await as.requestConfluence(route`/wiki/api/v2/pages/${pageId}?body-format=atlas_doc_format`);
  const page = await json<PageResponse>(res);
  const base = page._links?.base;
  const out: PageVersion = {
    id: String(page.id),
    title: page.title,
    version: page.version.number,
    doc: JSON.parse(page.body.atlas_doc_format.value) as AdfDoc,
  };
  if (base && page._links?.webui) out.url = base + page._links.webui;
  if (base) out.siteUrl = base.replace(/\/wiki\/?$/, "");
  return out;
}

/** Account id of the page's owner, or undefined if it can't be read. */
export async function pageOwner(pageId: string, as: Fetcher = api.asApp()): Promise<string | undefined> {
  try {
    const res = await as.requestConfluence(route`/wiki/api/v2/pages/${pageId}`);
    if (!res.ok) return undefined;
    const page = (await res.json()) as { ownerId?: string; authorId?: string };
    return page.ownerId || page.authorId || undefined;
  } catch {
    return undefined;
  }
}

/** Whether the current user can open the page. Everything shown to a user is gated on this. */
export async function userCanViewPage(pageId: string): Promise<boolean> {
  try {
    const res = await api.asUser().requestConfluence(route`/wiki/api/v2/pages/${pageId}`);
    return res.ok;
  } catch {
    return false;
  }
}

interface SearchResult {
  results: { id: string | number; title: string; body?: { storage?: { value?: string } }; _links?: { webui?: string } }[];
  _links?: { base?: string };
}

async function search(cql: string, limit: number, expandBody = false, as: Fetcher = api.asApp()): Promise<SearchResult> {
  const res = expandBody
    ? await as.requestConfluence(route`/wiki/rest/api/content/search?cql=${cql}&limit=${limit}&expand=body.storage`)
    : await as.requestConfluence(route`/wiki/rest/api/content/search?cql=${cql}&limit=${limit}`);
  return json<SearchResult>(res);
}

/**
 * Whether the page is under change control: it has the admin's label, or sits in a watched space.
 * Uses CQL search (search:confluence), so no label or space scope is needed.
 */
export async function isControlled(pageId: string, settings: Settings): Promise<boolean> {
  if (!/^\d+$/.test(pageId)) return false;
  const tests: string[] = [];
  if (settings.label) tests.push(`label = "${settings.label}"`);
  if (settings.spaces.length) tests.push(`space in (${settings.spaces.map((s) => `"${s}"`).join(",")})`);
  if (tests.length === 0) return false;
  const found = await search(`id = ${pageId} AND (${tests.join(" OR ")})`, 1);
  return found.results.length > 0;
}

export interface CitingPage {
  id: string;
  title: string;
  url?: string;
  text: string;
  clauses: string[];
}

/**
 * Other pages that cite one of the clause ids and mention the controlled page by title, e.g. an SOP
 * saying "per ISO 13485 QMS requirements, clause 7.3.2". The phrase search is fuzzy, so the body is checked.
 */
export async function pagesCiting(pageId: string, pageTitle: string, clauseIds: string[]): Promise<CitingPage[]> {
  const ids = clauseIds.filter((c) => /^[A-Za-z0-9.\-]{1,30}$/.test(c)).slice(0, 12);
  if (ids.length === 0) return [];
  const cql = `type = page AND id != ${pageId} AND (${ids.map((c) => `text ~ "\\"${c}\\""`).join(" OR ")})`;
  const found = await search(cql, 15, true);
  const title = pageTitle.toLowerCase();
  return found.results.flatMap((p) => {
    const text = stripMarkup(p.body?.storage?.value ?? "");
    const clauses = ids.filter((c) => citesClause(text, c));
    if (clauses.length === 0 || !text.toLowerCase().includes(title)) return [];
    const url = found._links?.base && p._links?.webui ? found._links.base + p._links.webui : undefined;
    return [{ id: String(p.id), title: p.title, ...(url ? { url } : {}), text: text.slice(0, 3000), clauses }];
  });
}

/** Storage-format XHTML to plain text, good enough for searching and for the model. */
export function stripMarkup(html: string): string {
  return html
    .replace(/<\/(p|h[1-6]|li|tr|div)>/gi, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&[lr]squo;/g, "'")
    .replace(/&[lr]dquo;/g, '"')
    .replace(/&ndash;/g, "–")
    .replace(/&mdash;/g, "—")
    .replace(/&hellip;/g, "...")
    .replace(/&#(\d{1,7});/g, (_, n: string) => (Number(n) <= 0x10ffff ? String.fromCodePoint(Number(n)) : " "))
    .replace(/[ \t]+/g, " ")
    .replace(/ *\n */g, "\n")
    .replace(/\n{2,}/g, "\n")
    .trim();
}

/** Spaces the user can see, for the settings picker. */
export async function listSpaces(): Promise<{ value: string; label: string }[]> {
  try {
    const res = await api.asUser().requestConfluence(route`/wiki/rest/api/search?cql=${"type = space"}&limit=100`);
    if (!res.ok) return [];
    const body = (await res.json()) as { results: { space?: { key?: string; name?: string } }[] };
    return body.results
      .flatMap((r) => (r.space?.key ? [{ value: r.space.key, label: `${r.space.name ?? r.space.key} (${r.space.key})` }] : []))
      .sort((a, b) => a.label.localeCompare(b.label));
  } catch {
    return [];
  }
}
