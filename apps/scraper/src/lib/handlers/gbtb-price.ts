/**
 * Extract a numeric price from a Gardens by the Bay event detail page.
 *
 * GBTB doesn't use a structured price field. Detail pages render fees in
 * prose like:
 *   "Admission From $12 ... Friends of the Gardens enjoy 35% off"
 *   "Activity Fee $15* (Fee is inclusive of activity materials)"
 *   "Admission $15 per pair (1 Parent & 1 Child) $5 per child"
 *   "Programme Fee: $30 includes all materials"
 *
 * To stay precise we (a) refuse to fire without one of a small set of fee
 * labels, and (b) only consider $-amounts within ~150 chars of the matched
 * label — that suppresses footer noise (phone number area codes, unrelated
 * dollar amounts elsewhere on the page).
 *
 * Returns null if no labelled fee was found, or the labelled window held
 * only "Free" with no $ amount.
 */

// Anchored fee labels. Audit round 2026-05-01 added: "Activity Fee:",
// "Admission From", "Adult/Child" tier labels, bare "From" preceding a $.
const FEE_LABEL_RE =
  /\b(?:Admission(?:\s+From)?|Activity\s+Fee|Programme\s+Fee|Workshop\s+Fee|Class\s+Fee|Tickets?\s+From|Tickets?\s+at|Adult|Child|Senior|From)\b\s*:?/gi;

// Match $XX, $XX.YY, S$XX, S$ XX. Currency prefix is optional.
const DOLLAR_RE = /(?:S\$|\$)\s*(\d+(?:\.\d+)?)/g;

const WINDOW = 150;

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

export function extractGbtbPrice(
  html: string,
): { min: number; max: number; currency: string } | null {
  if (!html) return null;
  const text = stripTags(html);
  if (!text || !text.includes("$")) return null;

  const numbers: number[] = [];

  for (const labelMatch of text.matchAll(FEE_LABEL_RE)) {
    const labelEnd = (labelMatch.index ?? 0) + labelMatch[0].length;
    const window = text.slice(labelEnd, labelEnd + WINDOW);
    for (const m of window.matchAll(DOLLAR_RE)) {
      const n = Number.parseFloat(m[1]);
      if (Number.isFinite(n) && n >= 0 && n <= 5000) numbers.push(n);
    }
  }

  if (numbers.length === 0) return null;
  return { min: Math.min(...numbers), max: Math.max(...numbers), currency: "SGD" };
}
