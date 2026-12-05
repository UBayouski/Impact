// Input checks shared by the UI resolvers and the Rovo actions.

const ISSUE_KEY = /^[A-Z][A-Z0-9_]+-\d+$/;
const PAGE_ID = /^\d{1,20}$/;
const ITEM_ID = /^(?:[A-Z][A-Z0-9_]+-\d+|page:\d{1,20})$/;

export function issueKeyOf(v: unknown): string | undefined {
  if (typeof v !== "string") return undefined;
  const key = v.trim().toUpperCase();
  return ISSUE_KEY.test(key) ? key : undefined;
}

export function pageIdOf(v: unknown): string | undefined {
  if (typeof v !== "string" && typeof v !== "number") return undefined;
  const id = String(v).trim();
  return PAGE_ID.test(id) ? id : undefined;
}

/** An item id inside an assessment: an issue key or "page:<id>". */
export function itemIdOf(v: unknown): string | undefined {
  if (typeof v !== "string") return undefined;
  const id = v.trim();
  const fixed = id.startsWith("page:") ? id : id.toUpperCase();
  return ITEM_ID.test(fixed) ? fixed : undefined;
}
