/**
 * Neutralise scraped content before it is embedded inside the
 * <untrusted_data>...</untrusted_data> delimiters of an LLM prompt (M5 —
 * prompt injection). Embedded verbatim, a page carrying a literal
 * `</untrusted_data>` could close the block early and smuggle instructions
 * after it. Strip the delimiter tokens (any case) and cap the length.
 *
 * Mirror of apps/scraper/src/lib/deepseek.ts:sanitizeUntrusted — the two live
 * in different apps/runtimes (edge vs node) so the tiny helper is duplicated
 * rather than shared through a package. Keep the regex in sync with that copy.
 *
 * Round-8 SEC8-1: broadened to strip near-miss closing tags (whitespace around
 * the slash/name, or attributes) — `</untrusted_data >`, `< /untrusted_data>`,
 * `</untrusted_data foo>` — matching the round-7 scraper hardening. The narrow
 * exact-token form let those survive to close the block early.
 */
export function sanitizeUntrusted(text: string, maxLen = 4000): string {
  // Cap length BEFORE the replace (round-9 R9-L1): the two `\s*` atoms can
  // backtrack quadratically on a lone `<` followed by a long whitespace run, so
  // running the regex on uncapped input is O(n²). Slicing first bounds the work
  // to maxLen; content past the cap is discarded anyway.
  return text.slice(0, maxLen).replace(/<\s*\/?\s*untrusted_data[^>]*>/gi, "");
}
