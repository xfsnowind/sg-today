/**
 * Issue #6 — extract a price-relevant snippet from longer body text so
 * `processPriceAutoFix` (and learned patterns via `tryPricePatterns`)
 * have a focused string to work on instead of an entire 500-char
 * description.
 *
 * Returns null when no price-relevant token is found. The snippet is
 * capped at ~200 chars to keep DeepSeek prompts bounded.
 */
// Two arms because `\b` requires a word-character on one side, and `$`
// is non-word — `\b\$` doesn't match `at $50`. Use a non-word-boundary
// arm for currency markers and a word-boundary arm for English keywords.
const PRICE_TOKEN_RE =
  /(?:S\$|SGD|US\$|USD|\$\s?\d)|\b(?:free\s+admission|free\s+entry|complimentary|no\s+charge|free,\s)/i;

const SNIPPET_BEFORE = 80;
const SNIPPET_AFTER = 120;

export function extractPriceProse(text: string | null | undefined): string | null {
  if (!text) return null;
  const idx = text.search(PRICE_TOKEN_RE);
  if (idx < 0) return null;
  const start = Math.max(0, idx - SNIPPET_BEFORE);
  const end = Math.min(text.length, idx + SNIPPET_AFTER);
  return text.slice(start, end).replace(/\s+/g, " ").trim();
}
