import { splitSections, type AdfDoc, type AdfNode } from "context-diff";
import type { ClauseChange } from "./types";

// Pure functions: which clauses changed between two versions of a page, and which Jira issues
// each clause points at. No I/O, so they are unit-tested directly.

const MAX_TEXT = 4000;

export interface Clause {
  id: string;
  /** True when the id comes from the heading itself ("7.3.2", "REQ-12"), so it survives rewording. */
  explicit: boolean;
  heading: string | null;
  text: string;
  /** Jira issue keys mentioned in the clause (text and smart links). Not verified to exist. */
  keys: string[];
}

/**
 * The id a heading carries, if any: "§ 7.3.2 Design inputs" and "7.3.2 Design inputs" give "7.3.2",
 * "Clause 7 Records" gives "7", "[REQ-12] Retention" and "REQ-12: Retention" give "REQ-12".
 */
export function explicitClauseId(heading: string | null): string | null {
  if (!heading) return null;
  const h = heading.trim();
  const coded = /^\[?([A-Z][A-Z0-9]{1,9}-\d+(?:\.\d+)*)\]?(?=[\s:.)\-–—]|$)/.exec(h);
  if (coded) return coded[1]!;
  const prefixed = /^(?:§\s*|(?:clause|section|article|part)\s+)(\d+(?:\.\d+)*)(?=[\s:.)\-–—]|$)/i.exec(h);
  if (prefixed) return prefixed[1]!;
  const dotted = /^(\d+(?:\.\d+)+)(?=[\s:.)\-–—]|$)/.exec(h);
  if (dotted) return dotted[1]!;
  return null;
}

/** Split a page into clauses. Headings down to level 4 start a clause. */
export function clausesOf(doc: AdfDoc): Clause[] {
  const seen = new Map<string, number>();
  return splitSections(doc, { maxLevel: 4 }).map((s) => {
    const explicit = explicitClauseId(s.heading);
    const base = explicit ?? s.id;
    const n = (seen.get(base) ?? 0) + 1;
    seen.set(base, n);
    return {
      id: n === 1 ? base : `${base}#${n}`,
      explicit: explicit !== null,
      heading: s.heading,
      text: tidyLinks(s.text),
      keys: issueKeysIn(doc.content.slice(s.range[0], s.range[1])),
    };
  });
}

/**
 * A Jira smart link reads as its full URL in plain text. Show the issue key instead, once:
 * "MED-1 https://site/browse/MED-1" and "https://site/browse/MED-1" both become "MED-1".
 */
export function tidyLinks(text: string): string {
  return text.replace(
    /(?:([A-Z][A-Z0-9_]{1,9}-\d{1,7})\s+)?https?:\/\/[^\s/]+\/browse\/([A-Z][A-Z0-9_]{1,9}-\d{1,7})(?:[?#][^\s,;)]*)?/g,
    (_m, before: string | undefined, key: string) => (before && before !== key ? `${before} ${key}` : key),
  );
}

const KEY = /(?<![A-Za-z0-9-])([A-Z][A-Z0-9_]{1,9}-\d{1,7})(?![A-Za-z0-9]|-\d)/g;

/** Issue-key-shaped tokens in the nodes' text and link targets. */
export function issueKeysIn(nodes: AdfNode[]): string[] {
  const found = new Set<string>();
  const scan = (s: string) => {
    for (const m of s.matchAll(KEY)) found.add(m[1]!);
  };
  const walk = (node: AdfNode) => {
    if (typeof node.text === "string") scan(node.text);
    const url = node.attrs?.url ?? node.attrs?.href;
    if (typeof url === "string") scan((url.split(/[?#]/)[0] ?? "").replace(/\//g, " "));
    for (const mark of node.marks ?? []) {
      const href = mark.attrs?.href;
      if (typeof href === "string") scan(href.split(/[?#]/)[0]!.replace(/\//g, " "));
    }
    node.content?.forEach(walk);
  };
  nodes.forEach(walk);
  return [...found];
}

const norm = (s: string) => s.replace(/\s+/g, " ").trim();
const clip = (s: string) => (s.length > MAX_TEXT ? `${s.slice(0, MAX_TEXT)}…` : s);

export interface PageDiff {
  changes: ClauseChange[];
  /** Issue keys per changed clause id (from either version of the clause). */
  keysByClause: Map<string, string[]>;
  /** Keys that only appear in clauses that did not change. */
  untouchedKeys: string[];
}

/**
 * Compare two versions clause by clause. Clauses are matched by id, so a clause with an explicit
 * id is still "changed" (not removed and added) when its heading is reworded.
 */
export function diffPages(before: AdfDoc, after: AdfDoc): PageDiff {
  const a = new Map(clausesOf(before).map((c) => [c.id, c]));
  const b = new Map(clausesOf(after).map((c) => [c.id, c]));
  const changes: ClauseChange[] = [];
  const keysByClause = new Map<string, string[]>();
  const touched = new Set<string>();
  const body = (c: Clause) => norm(c.explicit ? `${c.heading ?? ""}\n${c.text}` : c.text);

  for (const [id, now] of b) {
    const was = a.get(id);
    if (!was) {
      if (!norm(now.text)) continue;
      changes.push({ clauseId: id, heading: now.heading, kind: "added", after: clip(now.text) });
      keysByClause.set(id, now.keys);
    } else if (body(was) !== body(now)) {
      changes.push({ clauseId: id, heading: now.heading, kind: "changed", before: clip(was.text), after: clip(now.text) });
      keysByClause.set(id, [...new Set([...now.keys, ...was.keys])]);
    }
  }
  for (const [id, was] of a) {
    if (b.has(id) || !norm(was.text)) continue;
    changes.push({ clauseId: id, heading: was.heading, kind: "removed", before: clip(was.text) });
    keysByClause.set(id, was.keys);
  }
  for (const keys of keysByClause.values()) keys.forEach((k) => touched.add(k));
  const untouchedKeys = [...new Set([...b.values()].flatMap((c) => c.keys))].filter((k) => !touched.has(k));
  return { changes, keysByClause, untouchedKeys };
}

/** Whether `text` cites the clause id itself: "7.3" matches "7.3" and "§7.3", not "7.3.2" or "17.3". */
export function citesClause(text: string, clauseId: string): boolean {
  const escaped = clauseId.replace(/[.*+?^${}()|[\]\\-]/g, "\\$&");
  return new RegExp(`(^|[^A-Za-z0-9.])${escaped}(?![A-Za-z0-9]|[.-][0-9])`).test(text);
}
