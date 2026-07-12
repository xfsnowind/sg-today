/**
 * Neutralise scraped content before it is embedded inside the
 * <untrusted_data>...</untrusted_data> delimiters of an LLM prompt (M5 —
 * prompt injection). Embedded verbatim, a page carrying a literal
 * `</untrusted_data>` could close the block early and smuggle instructions
 * after it. Strip the delimiter tokens (any case) and cap the length.
 *
 * Mirror of apps/scraper/src/lib/deepseek.ts:sanitizeUntrusted — the two live
 * in different apps/runtimes (edge vs node) so the tiny helper is duplicated
 * rather than shared through a package.
 */
export function sanitizeUntrusted(text: string, maxLen = 4000): string {
  return text.replace(/<\/?untrusted_data>/gi, "").slice(0, maxLen);
}
