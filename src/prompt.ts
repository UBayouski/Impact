import { FINDINGS_JSON_SCHEMA, type PromptBuilder } from "context-diff";

/**
 * The library's check runs "sections against change facts". Here the sections are the linked
 * requirements, tests and SOPs, and the facts are the clauses that changed. "outdated" therefore
 * means "affected by the change", and suggestedText carries the action for the reviewer.
 */
export const buildPrompt: PromptBuilder = (facts, sections) => {
  const changes = facts
    .map((f) => {
      if (f.from == null) return `- Clause ${f.field} was ADDED:\n  NEW: ${quote(f.to)}`;
      if (f.to == null) return `- Clause ${f.field} was REMOVED:\n  OLD: ${quote(f.from)}`;
      return `- Clause ${f.field} CHANGED:\n  OLD: ${quote(f.from)}\n  NEW: ${quote(f.to)}`;
    })
    .join("\n");
  const items = sections
    .map((s) => `<item id="${s.id}" title="${(s.heading ?? "").replace(/"/g, "'")}">\n${s.text || "(no description)"}\n</item>`)
    .join("\n\n");

  return `You support change control in a regulated organisation (medical devices, finance). A controlled requirement document changed. For each linked work item below (a requirement, a test or a procedure), decide whether the change means the item must be reviewed.

## What changed in the controlled document
${changes}

## Linked items
${items}

## Rules
- "outdated": the item implements, verifies or describes something the change altered (a limit, a duration, a role, a step, a mandatory record), so it may no longer comply. This means AFFECTED.
- "ok": the item is about a part of the clause that did not change, or about something unrelated. This means NOT AFFECTED.
- "uncertain": the item is linked to the changed clause but its text is too thin to tell.
- Judge only from the change above and the item text. Do not use outside knowledge of the regulation.
- A missed impact is worse than an extra review: when in doubt between "ok" and "uncertain", answer "uncertain".
- reason: one or two sentences naming what in the change touches what in the item.
- evidence: short quotes copied word for word from the NEW clause text and from the item that support your verdict. Quotes are checked against the texts: an "ok" verdict without a quote from the item counts as "uncertain".
- suggestedText: for "outdated" and "uncertain", one sentence telling the reviewer what to check or update in the item. Leave it out for "ok".
- confidence: 0..1.
- sectionId is the item id. Return one entry per item id listed above, and no others.

Reply with JSON only, matching this schema:
${JSON.stringify(FINDINGS_JSON_SCHEMA)}`;
};

function quote(v: string | null | undefined): string {
  if (!v) return '""';
  return `"${v.length > 1500 ? `${v.slice(0, 1500)}…` : v}"`;
}
