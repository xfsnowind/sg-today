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
import { FEE_CONTEXT_RE, FREE_ADMISSION_RE } from "./_price-base.js";

const PAIR_RE = /\$\s*(\d+(?:\.\d+)?)\s*[-–—]\s*\$?\s*(\d+(?:\.\d+)?)/;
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

/**
 * I6 (audit 2026-06-21) — detail-page price enricher.
 *
 * NParks event-detail pages render a structured "ticket" panel:
 *
 *   <div class="events-header-parts">
 *     <img src=".../ticket.png" alt="ticket"/>
 *     <div>
 *       <strong>Free</strong>               // free events
 *       <strong>$45.87 per Adult</strong>   // single paid
 *       <strong>$60.00 - $72.00 per Child</strong>   // range
 *       <strong>$300.00 per Number of Tree(s)</strong> // donation
 *     </div>
 *   </div>
 *
 * The `<strong>` text is the canonical price slot — every detail page has
 * exactly one. We anchor on the `ticket.png` icon so we never scan body
 * prose; body prose can carry a "non-refundable booking fee of $X" trap
 * (sportshub audit 2026-04-29) and we don't want to inherit that bug class.
 *
 * Returns:
 *   - `{ min, max, currency: "SGD", is_free: false }` for a numeric value
 *   - `{ min: 0, max: 0, currency: "SGD", is_free: true }` for "Free"
 *   - `null` when the panel is absent or its value is unparseable (TBD,
 *     empty, etc.) — the caller keeps the card-level fallback.
 *
 * Why a discriminated `is_free` flag instead of just min=max=0:
 *   The caller needs to OVERRIDE the card's `is_free=true` default with
 *   `false` when the detail page reveals a real fee, and CONFIRM the card's
 *   free flag when the detail panel literally says "Free". A `null` return
 *   means "no signal" — preserve whatever the card decided.
 */
export function extractNparksDetailPrice(
  html: string,
): { min: number; max: number; currency: string; is_free: boolean } | null {
  if (!html) return null;

  // Anchor on the ticket.png icon — the structured price slot. We capture
  // ~400 chars after it (enough to span the wrapping <div><strong>…</strong>).
  // Tolerant of attribute order: alt="ticket" + src=".../ticket.png" appear
  // in either order on real NParks pages.
  const ticketIdx = html.search(/ticket\.png/i);
  if (ticketIdx < 0) return null;

  const window = html.slice(ticketIdx, ticketIdx + 600);
  const strongMatch = window.match(/<strong[^>]*>([\s\S]*?)<\/strong>/i);
  if (!strongMatch) return null;

  // Strip any inner tags and normalise whitespace.
  const value = strongMatch[1]
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!value) return null;

  // Free signal — explicit "Free" / "Free admission" / "Complimentary" etc.
  // We accept the bare word "Free" here (unlike the body-prose
  // FREE_ADMISSION_RE which requires an admission/entry anchor) because
  // the ticket panel is the canonical structured slot and "Free" by itself
  // is the CMS's actual label for free admission.
  const hasNumeric = /\$\s*\d/.test(value);
  if (!hasNumeric) {
    if (/^free$/i.test(value) || FREE_ADMISSION_RE.test(value)) {
      return { min: 0, max: 0, currency: "SGD", is_free: true };
    }
    return null;
  }

  // Numeric path — skip if the structured slot itself happens to carry a
  // fee-context phrase ("non-refundable fee", "booking fee", etc.). In
  // practice the ticket panel never does (it's a clean amount), but we
  // delegate to the shared FEE_CONTEXT_RE so the audit verifier and the
  // scraper stay in lockstep (roadmap I3 + I5).
  if (FEE_CONTEXT_RE.test(value)) return null;

  const inner = extractNparksCostPrice(value);
  if (!inner) return null;
  return { ...inner, is_free: false };
}
