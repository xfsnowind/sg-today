/**
 * Extract a numeric price from the NParks `event-card-type-cost` pill text.
 *
 * The pill renders inside the listing card as plain text like:
 *   "WORKSHOP | ONE-OFF $55.05"
 *   "EXHIBITIONS | LIMITED PERIOD Free"
 *   "GUIDED TOURS | RECURRING $10 - $20"
 * Free events are signalled by the literal "Free" word and have no $ amount.
 *
 * The card-level normalizeEventType() already strips trailing "Free|Paid|$XX"
 * to clean up the type label, but the $XX was thrown away. This helper grabs
 * it before the strip happens.
 *
 * Returns null when no $ amount is present (free events / "Paid" pills with
 * no numeric).
 */
const PAIR_RE = /\$\s*(\d+(?:\.\d+)?)\s*[-–—]\s*\$\s*(\d+(?:\.\d+)?)/;
const SINGLE_RE = /\$\s*(\d+(?:\.\d+)?)/;

export function extractNparksCostPrice(
  text: string,
): { min: number; max: number; currency: string } | null {
  if (!text || !text.includes("$")) return null;

  const range = PAIR_RE.exec(text);
  if (range) {
    const a = Number.parseFloat(range[1]);
    const b = Number.parseFloat(range[2]);
    if (Number.isFinite(a) && Number.isFinite(b)) {
      return { min: Math.min(a, b), max: Math.max(a, b), currency: "SGD" };
    }
  }

  const single = SINGLE_RE.exec(text);
  if (single) {
    const n = Number.parseFloat(single[1]);
    if (Number.isFinite(n)) return { min: n, max: n, currency: "SGD" };
  }

  return null;
}
