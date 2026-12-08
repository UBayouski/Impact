import type { Verdict } from "./types";

// Pure quote checks (unit-tested, no Forge imports). The model is asked for exact quotes; these confirm they exist.

/** Lower case, straight quotes and dashes, no list markers, single spaces: how quotes are compared with source text. */
export function normalizeQuote(s: string): string {
  return s
    .normalize("NFKC")
    .replace(/[‘’‚′]/g, "'")
    .replace(/[“”„″]/g, '"')
    .replace(/[‐-―−]/g, "-")
    .replace(/^\s*(?:[-*•]|\d+[.)])\s+/gm, "")
    .replace(/\s+/g, " ")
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
    .split(/\.{3}|…/)
    .map((p) => p.replace(/^["'\s]+/, "").replace(/^(?:[-*•]|\d+[.)])\s+/, "").replace(/["'\s.,;:!?]+$/, ""))
    .filter((p) => p.length > 0);
  if (parts.length === 0 || parts.join("").length < 8) return false;
  return sources.some((s) => {
    const text = normalizeQuote(s);
    return parts.every((p) => text.includes(p));
  });
}

/**
 * A verdict must rest on quotes that exist. "Unaffected" takes an item out of review, so it needs a quote
 * found in the item itself; "affected" needs at least one found quote when it gave any. Otherwise: "uncertain".
 */
export function guardVerdict(verdict: Verdict, given: readonly string[], found: readonly string[], itemTexts: readonly string[]): Verdict {
  if (verdict === "unaffected" && !found.some((q) => quoteIn(q, itemTexts))) return "uncertain";
  if (verdict === "affected" && given.length > 0 && found.length === 0) return "uncertain";
  return verdict;
}
