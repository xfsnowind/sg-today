/**
 * Extract the visible "Ticket Information:" block from a NatGallery detail
 * HTML page and parse out a numeric price range.
 *
 * NatGallery's schema.org JSON-LD does not expose price/offers, but the
 * detail page renders ticket info in several layouts:
 *
 *   1. Strict span (icon-list item):
 *        <span><b>Ticket Information:</b> $15 (per adult-child pair)<br />…</span>
 *   2. Heading + paragraph:
 *        <h4>Ticket Information</h4><p>$15 …</p>
 *   3. Bold inline label inside any wrapper:
 *        <strong>Admission:</strong> S$5 …
 *   4. Plain prose anywhere in the page / description:
 *        Programme Fees: $20 per pax
 *
 * The label set is also broader than the original "Ticket Information": we now
 * accept "Admission", "Programme Fees", "Workshop Fees" since NatGallery uses
 * them interchangeably depending on the event type.
 *
 * `extractTicketBlock` walks each strategy in order and returns the first
 * normalised prose snippet whose `parseTicketPrice` would resolve a numeric
 * range. The text is normalised the same way across all strategies so
 * `parseTicketPrice` sees a consistent shape.
 */
const LABEL_RE = /Ticket\s+Information|Admission|Programme\s+Fees?|Workshop\s+Fees?/i;
const LABEL_SOURCE = "(?:Ticket\\s+Information|Admission|Programme\\s+Fees?|Workshop\\s+Fees?)";

const STRICT_SPAN_RE = new RegExp(
  `<span[^>]*>\\s*<b>\\s*${LABEL_SOURCE}\\s*:?\\s*</b>([\\s\\S]*?)</span>`,
  "i",
);

const HEADING_PARAGRAPH_RE = new RegExp(
  `<h\\d[^>]*>\\s*${LABEL_SOURCE}\\s*:?\\s*</h\\d>\\s*(?:<[^>]+>\\s*)*<p[^>]*>([\\s\\S]*?)</p>`,
  "i",
);

const BOLD_INLINE_RE = new RegExp(
  `<(?:b|strong)[^>]*>\\s*${LABEL_SOURCE}\\s*:?\\s*</(?:b|strong)>([\\s\\S]{0,300}?)(?:<br|</(?:span|div|p|li))`,
  "i",
);

const PROSE_RE = new RegExp(`${LABEL_SOURCE}\\s*:?\\s*([\\s\\S]{0,200}?)(?:\\n|<br)`, "i");

function normaliseProse(raw: string): string {
  return raw
    .replace(/<br\s*\/?>/gi, " | ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ")
    .trim();
}

export function extractTicketBlock(html: string): string | null {
  if (!html) return null;

  const strategies: RegExp[] = [STRICT_SPAN_RE, HEADING_PARAGRAPH_RE, BOLD_INLINE_RE, PROSE_RE];

  let firstNonEmpty: string | null = null;
  for (const re of strategies) {
    const m = re.exec(html);
    if (!m) continue;
    const text = normaliseProse(m[1]);
    if (!text) continue;
    if (firstNonEmpty === null) firstNonEmpty = text;
    if (parseTicketPrice(text)) return text;
  }

  // Fallback: scan the rendered body for a tier-anchored price table that
  // doesn't sit under any of the labelled blocks above. NatGallery special
  // exhibitions (e.g. Scarce City) and workshops (e.g. Art for Young
  // Explorers) render prices like:
  //   "$28 Group Discount" / "$30 Concession" / "$35 Standard"
  //   "$100 per participant" / "$436 per group of 8 people"
  // The tier keyword anchors the dollar amount to a real ticket fee and
  // filters out unrelated $ noise (gift cards, $5-off coupons, $50
  // minimum-spending notes).
  const tierAnchored = extractTierAnchoredPrices(html);
  if (tierAnchored && parseTicketPrice(tierAnchored)) return tierAnchored;

  return firstNonEmpty;
}

/**
 * Tier-anchored fallback: collect every "$X <tier-keyword>" / "$X per <unit>"
 * occurrence in the page body and return them as one comma-joined prose
 * snippet (so `parseTicketPrice` can extract min/max). Returns null when no
 * tier match is found.
 *
 * Anchored vocabulary (case-insensitive). Conservative on purpose — we only
 * accept clear ticket-tier markers, never bare "$X" prose.
 */
const TIER_ANCHOR_RE =
  /(?:S\$|\$)\s*(\d+(?:\.\d+)?)\s*(?:[a-z]+\s+)?(?:Standard|Concession|Group\s+Discount|Member|Adult|Child|Senior|Student|Family|Foreign(?:er)?|Local|Tourist|Singaporean|Permanent\s+Resident|PR\b|Citizen|per\s+(?:participant|pax|adult|child|person|head|group|ticket))/gi;

function extractTierAnchoredPrices(html: string): string | null {
  const text = normaliseProse(html);
  const matches: string[] = [];
  let m: RegExpExecArray | null;
  while ((m = TIER_ANCHOR_RE.exec(text)) !== null && matches.length < 12) {
    matches.push(m[0]);
  }
  if (matches.length === 0) return null;
  return matches.join(" | ");
}

export interface TicketPrice {
  min: number;
  max: number;
  currency: string;
}

/**
 * Parse a ticket-info prose snippet into { min, max, currency }. Handles:
 *   $5 / $5.50  — bare dollar amount
 *   $5 - $15 / $5–15 / $5—15  — ranges
 *   S$5 / SGD 5 / 5 SGD       — Singapore-dollar prefixed/suffixed amounts
 * Returns null when no numeric amount is present (e.g. "Free admission").
 */
export function parseTicketPrice(prose: string): TicketPrice | null {
  if (!prose) return null;

  const numbers: number[] = [];

  // $ / S$ prefixed amounts. "S$" is a literal Singapore-dollar prefix; we
  // do NOT want to match "$" inside other tokens, so anchor on a non-digit
  // boundary on the left where possible.
  for (const m of prose.matchAll(/(?:S\$|\$)\s*(\d+(?:\.\d+)?)/gi)) {
    const n = Number.parseFloat(m[1]);
    if (Number.isFinite(n)) numbers.push(n);
  }

  // SGD-prefixed: "SGD 5", "SGD5"
  for (const m of prose.matchAll(/SGD\s*(\d+(?:\.\d+)?)/gi)) {
    const n = Number.parseFloat(m[1]);
    if (Number.isFinite(n)) numbers.push(n);
  }

  // SGD-suffixed: "5 SGD"
  for (const m of prose.matchAll(/(\d+(?:\.\d+)?)\s*SGD\b/gi)) {
    const n = Number.parseFloat(m[1]);
    if (Number.isFinite(n)) numbers.push(n);
  }

  // Range continuation after a $ / S$ amount: "$15-25", "S$15 – 25", "$15 — 25"
  for (const m of prose.matchAll(/(?:S\$|\$)\s*\d+(?:\.\d+)?\s*[-–—]\s*(\d+(?:\.\d+)?)/gi)) {
    const n = Number.parseFloat(m[1]);
    if (Number.isFinite(n)) numbers.push(n);
  }

  // Range continuation after an SGD amount: "SGD 5 - 15"
  for (const m of prose.matchAll(/SGD\s*\d+(?:\.\d+)?\s*[-–—]\s*(\d+(?:\.\d+)?)/gi)) {
    const n = Number.parseFloat(m[1]);
    if (Number.isFinite(n)) numbers.push(n);
  }

  if (numbers.length === 0) return null;
  return { min: Math.min(...numbers), max: Math.max(...numbers), currency: "SGD" };
}

/** Exported for cross-module reuse (scraper free-flag tightening). */
export function hasTicketLabel(text: string): boolean {
  return LABEL_RE.test(text);
}
