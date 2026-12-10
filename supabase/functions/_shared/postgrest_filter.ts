// Helpers for safely embedding user-supplied values in PostgREST filter
// strings (the argument of supabase-js .or()/.filter()).
//
// .or() takes a raw "col.op.value,col.op.value" string. A value containing
// ',', '.', ':', '(' or ')' would otherwise be parsed as filter syntax: it can
// break the query (500) or append extra OR clauses. PostgREST accepts
// double-quoted values, inside which only '"' and '\' need escaping.

/** Quote a value for use inside a PostgREST logic-tree filter (.or()). */
export function quoteFilterValue(value: string): string {
  return `"${value.replace(/[\\"]/g, (c) => `\\${c}`)}"`;
}

/** Quoted ilike "contains" pattern; '%' and '_' in the input match literally. */
export function ilikeContains(value: string): string {
  // Escape LIKE wildcards with a backslash, then quote (which doubles the
  // backslash so PostgREST passes a single one through to LIKE).
  const literal = value.replace(/[\\%_]/g, (c) => `\\${c}`);
  return quoteFilterValue(`%${literal}%`);
}

const UF_RE = /^[A-Z]{2}$/;
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/** Upper-cased 2-letter UF, or null when the input is not a valid UF code. */
export function normalizeUf(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  const uf = String(value).trim().toUpperCase();
  return UF_RE.test(uf) ? uf : null;
}

/** True for a real calendar date in YYYY-MM-DD form. */
export function isIsoDate(value: string): boolean {
  if (!ISO_DATE_RE.test(value)) return false;
  const d = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === value;
}
