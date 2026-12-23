/**
 * Neutralise scraped content before it is embedded inside the
 * <untrusted_data>...</untrusted_data> delimiters of an LLM prompt (M5 —
 * prompt injection). Embedded verbatim, a page carrying a literal
 * `</untrusted_data>` could close the block early and smuggle instructions
 * after it. Strip the delimiter tokens (any case) and cap the length.
 *
 * Mirror of apps/scraper/src/lib/deepseek/deepseek.ts:sanitizeUntrusted — the two live
 * in different apps/runtimes (edge vs node) so the tiny helper is duplicated
 * rather than shared through a package. Keep the regex in sync with that copy.
 *
 * Round-8 SEC8-1: broadened to strip near-miss closing tags (whitespace around
 * the slash/name, or attributes) — `</untrusted_data >`, `< /untrusted_data>`,
 * `</untrusted_data foo>` — matching the round-7 scraper hardening. The narrow
 * exact-token form let those survive to close the block early.
 */
export function sanitizeUntrusted(text: string, maxLen = 4000): string {
  // Linear, not just capped: `<\s*\/?\s*` let the two `\s*` atoms split one
  // whitespace run every possible way, so `<` + spaces backtracked O(n²) —
  // round-9 R9-L1's slice only bounded it (26 ms at 4000 chars here, 116 ms on
  // a CI runner). `(?:\/\s*)?` gives the second `\s*` nothing to share without
  // a slash; the matched language is unchanged. Still slice first: content past
  // the cap is discarded anyway. Keep in sync with the scraper's copy.
  return text.slice(0, maxLen).replace(/<\s*(?:\/\s*)?untrusted_data[^>]*>/gi, "");
}
