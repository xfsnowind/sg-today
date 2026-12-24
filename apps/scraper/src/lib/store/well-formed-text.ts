/**
 * Lone UTF-16 surrogates are fatal to a Supabase write: PostgREST hands the
 * request body to Postgres as json, and a `\ud83c` with no low half is
 * "invalid input syntax for type json" — for the WHOLE request, not the row.
 * Meetup 317218999 (2026-11-05) lost two full meetup batches this way after
 * `.slice(0, 500)` cut an emoji in half.
 */
const LONE_SURROGATE_RE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g;

/** `text.slice(0, max)` that never ends on the high half of a surrogate pair. */
export function truncateWellFormed(text: string, max: number): string {
  if (text.length <= max) return text;
  const cut = text.slice(0, max);
  const last = cut.charCodeAt(cut.length - 1);
  return last >= 0xd800 && last <= 0xdbff ? cut.slice(0, -1) : cut;
}

/** A title or a date text for a log or digest line: on one line, at most 40 characters. */
export const oneLine = (text: string): string =>
  truncateWellFormed(text.replace(/\s+/g, " ").trim(), 40);

/** Replace every lone surrogate with U+FFFD (String.prototype.toWellFormed, pre-ES2024). */
export function toWellFormedText(text: string): string {
  return text.replace(LONE_SURROGATE_RE, "�");
}
