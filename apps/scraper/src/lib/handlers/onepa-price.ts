/**
 * Extract event price (min, max) from a OnePA detail page.
 *
 * OnePA's detail page is a SPA, but the server-rendered HTML inlines a JSON
 * state blob containing the canonical ticket prices in the shape
 *   "minPrice":<n>,"maxPrice":<n>
 * (often once per ticket tier, e.g. Adult / Senior / Member). This helper
 * pulls every (min,max) pair out of the raw HTML and returns the global
 * min/max across all tiers, ignoring sentinel values like -1 or > 5000.
 *
 * Returns null when the blob is absent or every tier is out of range.
 *
 * Note: a result of `{ min: 0, max: 0 }` is intentionally returned (not null)
 * because that is OnePA's signal for "free event" — callers should map it to
 * `is_free=true` rather than treating it as missing data. The OnePA list API
 * cannot be trusted for price (always returns 0) but the detail page's inline
 * JSON IS the source of truth.
 */
const PAIR_RE = /"minPrice"\s*:\s*(-?\d+(?:\.\d+)?)\s*,\s*"maxPrice"\s*:\s*(-?\d+(?:\.\d+)?)/g;

const MAX_REASONABLE_PRICE = 5000;

export function extractOnepaInlinePrices(html: string): { min: number; max: number } | null {
  if (!html) return null;

  const mins: number[] = [];
  const maxs: number[] = [];

  for (const m of html.matchAll(PAIR_RE)) {
    const a = Number.parseFloat(m[1]);
    const b = Number.parseFloat(m[2]);
    if (Number.isFinite(a) && a >= 0 && a <= MAX_REASONABLE_PRICE) mins.push(a);
    if (Number.isFinite(b) && b >= 0 && b <= MAX_REASONABLE_PRICE) maxs.push(b);
  }

  if (mins.length === 0 || maxs.length === 0) return null;
  return { min: Math.min(...mins), max: Math.max(...maxs) };
}
