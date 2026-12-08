import type { Verdict } from "./types";

// Pure quote checks (unit-tested, no Forge imports). The model is asked for exact quotes; these confirm they exist.

/** Lower case, straight quotes and dashes, no list markers, single spaces: how quotes are compared with source text. */
export function normalizeQuote(s: string): string {
  return s
    .normalize("NFKC")
    .replace(/[‘’‚′]/g, "'")
    .replace(/[“”„″"]/g, "'")
    .replace(/[‐-―−]/g, "-")
    .replace(/^\s*(?:[-*•]|\d+[.)])\s+/gm, "")
    .replace(/\s+/g, " ")
    .replace(/ ([,.;:!?)])/g, "$1")
    .trim()
    .toLowerCase();
}

/**
 * Whether the quote occurs in one of the sources. Ellipses split a quote into parts that must each occur in
 * that source; surrounding quote marks, list markers and trailing punctuation are ignored. Very short quotes
 * (under 8 characters) prove nothing and never count.
 */
export function quoteIn(quote: string, sources: readonly string[]): boolean {
  const parts = normalizeQuote(quote)
    .split(/\[?(?:\.{3}|…)\]?/)
    .map((p) => p.replace(/^['\s]+/, "").replace(/^(?:[-*•]|\d+[.)])\s+/, "").replace(/['\s.,;:!?]+$/, ""))
    .filter((p) => p.length > 0);
  if (parts.length === 0 || parts.join("").length < 8) return false;
  return sources.some((s) => {
    const text = normalizeQuote(s);
    return parts.every((p) => text.includes(p));
  });
}

/**
 * Where an "unaffected" verdict must find its quote: the item's description when it has one (a generic title
 * proves nothing about the item), else its title, also in the "requirement: Title" form the prompt shows.
 */
export function itemSources(title: string, heading: string, body: string): string[] {
  return body.trim() ? [body] : [title, heading];
}

/**
 * A verdict must rest on quotes that exist. "Unaffected" takes an item out of review, so it needs a quote
 * found in the item itself (see itemSources); "affected" needs at least one found quote. Otherwise: "uncertain".
 */
export function guardVerdict(verdict: Verdict, found: readonly string[], itemTexts: readonly string[]): Verdict {
  if (verdict === "unaffected" && !found.some((q) => quoteIn(q, itemTexts))) return "uncertain";
  if (verdict === "affected" && found.length === 0) return "uncertain";
  return verdict;
}
