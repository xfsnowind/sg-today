/**
 * Extract a numeric price from the NParks `event-card-type-cost` pill text.
 *
 * The pill renders as plain text like:
 *   "WORKSHOP | ONE-OFF $55.05"
 *   "EXHIBITIONS | LIMITED PERIOD Free"
 *   "GUIDED TOURS | RECURRING $10 - $20"
 * Free events are signalled by the literal "Free" word and have no $ amount.
 *
 * Must run BEFORE the card-level normalizeEventType(), which strips the
 * trailing "Free|Paid|$XX" off the type label and throws the $XX away.
 *
 * Returns null when no $ amount is present (free events / "Paid" pills with
 * no numeric).
 */
import { AMOUNT, FEE_CONTEXT_RE, FREE_ADMISSION_RE, toNumber } from "./_price-base.js";

const PAIR_RE = new RegExp(String.raw`\$\s*(${AMOUNT})\s*[-–—]\s*\$?\s*(${AMOUNT})`);
const SINGLE_RE = new RegExp(String.raw`\$\s*(${AMOUNT})`);

export function extractNparksCostPrice(
  text: string,
): { min: number; max: number; currency: string } | null {
  if (!text || !text.includes("$")) return null;

  const range = PAIR_RE.exec(text);
  if (range) {
    const a = toNumber(range[1]);
    const b = toNumber(range[2]);
    if (Number.isFinite(a) && Number.isFinite(b)) {
      return { min: Math.min(a, b), max: Math.max(a, b), currency: "SGD" };
    }
  }

  const single = SINGLE_RE.exec(text);
  if (single) {
    const n = toNumber(single[1]);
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
 * Returns null when the panel is absent or unparseable (TBD, empty) — the
 * caller keeps the card-level fallback.
 *
 * Why a discriminated `is_free` flag instead of just min=max=0: the caller
 * must OVERRIDE the card's `is_free=true` default with `false` when the
 * detail page reveals a real fee, and CONFIRM it when the panel literally
 * says "Free". A `null` return means "no signal" — keep the card's verdict.
 */
export function extractNparksDetailPrice(
  html: string,
): { min: number; max: number; currency: string; is_free: boolean } | null {
  if (!html) return null;

  // Anchor on the ticket.png icon — the structured price slot. The window
  // spans the wrapping <div><strong>…</strong>. Searching for the filename
  // alone tolerates either attribute order (real NParks pages use both).
  const ticketIdx = html.search(/ticket\.png/i);
  if (ticketIdx < 0) return null;

  const window = html.slice(ticketIdx, ticketIdx + 600);
  const strongMatch = window.match(/<strong[^>]*>([\s\S]*?)<\/strong>/i);
  if (!strongMatch) return null;

  const value = strongMatch[1]
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!value) return null;

  // We accept the bare word "Free" here (unlike body-prose FREE_ADMISSION_RE,
  // which requires an admission/entry anchor) because the ticket panel is the
  // canonical structured slot and "Free" alone is the CMS's actual label.
  const hasNumeric = /\$\s*\d/.test(value);
  if (!hasNumeric) {
    if (/^free$/i.test(value) || FREE_ADMISSION_RE.test(value)) {
      return { min: 0, max: 0, currency: "SGD", is_free: true };
    }
    return null;
  }

  // Skip a fee-context phrase ("non-refundable fee", "booking fee") in the
  // slot itself. The ticket panel never has one in practice, but delegating
  // to the shared FEE_CONTEXT_RE keeps the audit verifier and the scraper in
  // lockstep (roadmap I3 + I5).
  if (FEE_CONTEXT_RE.test(value)) return null;

  const inner = extractNparksCostPrice(value);
  if (!inner) return null;
  return { ...inner, is_free: false };
}
