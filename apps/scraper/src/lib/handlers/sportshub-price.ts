/**
 * Extract a ticket price (min, max, SGD) from a thekallang.com.sg event
 * detail page.
 *
 * Kallang/Sports Hub event pages render ticket info as a labelled panel:
 *   <div>Price S$248 - S$388 View Pricing</div>
 * (sometimes with no spaces, with a colon, with thousands commas, or
 * without the leading "S"). Some pages substitute a prose sentence:
 *   "Tickets are priced from $188 to $348."
 *
 * The 2026-04-29 audit found that a bare "$NN" scan returns false
 * positives — chiefly the Stadium's standard "non-refundable fee of S$10
 * per item" credit-card policy, which is NOT a ticket price. So this
 * extractor refuses to fire without an explicit "Price" label or
 * "priced from … to …" prose.
 *
 * Tags are stripped first so that "<strong>Price</strong> <span>S$100</span>"
 * collapses to "Price S$100" before the regex runs.
 */

const PRICE_RANGE_RE =
  /\bPrice\b\s*:?\s*S?\$\s*(\d+(?:,\d{3})*(?:\.\d+)?)\s*[-–—]\s*S?\$\s*(\d+(?:,\d{3})*(?:\.\d+)?)/gi;

const PRICE_SINGLE_RE = /\bPrice\b\s*:?\s*S?\$\s*(\d+(?:,\d{3})*(?:\.\d+)?)(?!\s*[-–—])/gi;

const PROSE_RANGE_RE =
  /priced\s+from\s+S?\$\s*(\d+(?:,\d{3})*(?:\.\d+)?)\s+to\s+S?\$\s*(\d+(?:,\d{3})*(?:\.\d+)?)/gi;

function toNumber(raw: string): number {
  return Number.parseFloat(raw.replace(/,/g, ""));
}

function stripTags(html: string): string {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ")
    .trim();
}

export function extractKallangPrice(
  html: string,
): { min: number; max: number; currency: string } | null {
  if (!html) return null;
  const text = stripTags(html);
  if (!text) return null;

  const mins: number[] = [];
  const maxs: number[] = [];

  for (const m of text.matchAll(PRICE_RANGE_RE)) {
    const a = toNumber(m[1]);
    const b = toNumber(m[2]);
    if (Number.isFinite(a) && Number.isFinite(b)) {
      mins.push(Math.min(a, b));
      maxs.push(Math.max(a, b));
    }
  }

  for (const m of text.matchAll(PROSE_RANGE_RE)) {
    const a = toNumber(m[1]);
    const b = toNumber(m[2]);
    if (Number.isFinite(a) && Number.isFinite(b)) {
      mins.push(Math.min(a, b));
      maxs.push(Math.max(a, b));
    }
  }

  // Single Price label only used when no range was matched, so we don't
  // accidentally double-count "Price S$50 - S$80" as both range AND single.
  if (mins.length === 0) {
    for (const m of text.matchAll(PRICE_SINGLE_RE)) {
      const n = toNumber(m[1]);
      if (Number.isFinite(n)) {
        mins.push(n);
        maxs.push(n);
      }
    }
  }

  if (mins.length === 0 || maxs.length === 0) return null;
  return { min: Math.min(...mins), max: Math.max(...maxs), currency: "SGD" };
}
