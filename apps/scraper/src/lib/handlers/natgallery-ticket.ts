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
 * The label set is broader than the original "Ticket Information": also
 * "Admission", "Programme Fees", "Workshop Fees" — NatGallery uses them
 * interchangeably depending on the event type.
 *
 * `extractTicketBlock` walks the strategies in order and returns the first
 * snippet `parseTicketPrice` can resolve, normalising identically across
 * strategies so `parseTicketPrice` sees a consistent shape.
 */
import { AMOUNT, MAX_REASONABLE_PRICE, toNumber } from "./_price-base.js";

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

  // Fallback for a tier-anchored price table outside any labelled block.
  // NatGallery special exhibitions (Scarce City) and workshops (Art for Young
  // Explorers) render prices like:
  //   "$28 Group Discount" / "$30 Concession" / "$35 Standard"
  //   "$100 per participant" / "$436 per group of 8 people"
  // The tier keyword anchors the amount to a real ticket fee and filters out
  // unrelated $ noise (gift cards, $5-off coupons, $50 minimum-spend notes).
  const tierAnchored = extractTierAnchoredPrices(html);
  if (tierAnchored && parseTicketPrice(tierAnchored)) return tierAnchored;

  return firstNonEmpty;
}

/**
 * Collect every "$X <tier-keyword>" / "$X per <unit>" in the page body, joined
 * into one prose snippet for `parseTicketPrice`. Conservative on purpose — only
 * clear ticket-tier markers, never bare "$X" prose.
 */
const TIER_ANCHOR_RE = new RegExp(
  String.raw`(?:S\$|\$)\s*(${AMOUNT})\s*(?:[a-z]+\s+)?(?:Standard|Concession|Group\s+Discount|Member|Adult|Child|Senior|Student|Family|Foreign(?:er)?|Local|Tourist|Singaporean|Permanent\s+Resident|PR\b|Citizen|per\s+(?:participant|pax|adult|child|person|head|group|ticket))`,
  "gi",
);

function extractTierAnchoredPrices(html: string): string | null {
  // Script/style bodies are never visible. Every page embeds a booking-widget
  // config whose "$436 per group of 8 people" (photography package) once
  // priced two free talks.
  const text = normaliseProse(html.replace(/<(script|style)\b[\s\S]*?<\/\1>/gi, " "));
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

/** Where a ticket text has an amount. */
const AMOUNT_RES = [
  // "$5", "S$5"
  String.raw`(?:S\$|\$)\s*(${AMOUNT})`,
  // "SGD 5", "SGD5"
  String.raw`SGD\s*(${AMOUNT})`,
  // "5 SGD"
  String.raw`(${AMOUNT})\s*SGD\b`,
  // The end of a range: "$15-25", "S$15 – 25", "$15 — 25"
  String.raw`(?:S\$|\$)\s*${AMOUNT}\s*[-–—]\s*(${AMOUNT})`,
  // The end of a range: "SGD 5 - 15"
  String.raw`SGD\s*${AMOUNT}\s*[-–—]\s*(${AMOUNT})`,
].map((source) => new RegExp(source, "gi"));

/**
 * Parse a ticket-info prose snippet into { min, max, currency }. Handles:
 *   $5 / $5.50  — bare dollar amount
 *   $5 - $15 / $5–15 / $5—15  — ranges
 *   S$5 / SGD 5 / 5 SGD       — Singapore-dollar prefixed/suffixed amounts
 * Returns null when no numeric amount is present (e.g. "Free admission").
 */
export function parseTicketPrice(prose: string): TicketPrice | null {
  if (!prose) return null;

  const numbers = AMOUNT_RES.flatMap((re) =>
    [...prose.matchAll(re)].map((m) => toNumber(m[1])).filter((n) => n <= MAX_REASONABLE_PRICE),
  );

  if (numbers.length === 0) return null;
  return { min: Math.min(...numbers), max: Math.max(...numbers), currency: "SGD" };
}

/** Exported for cross-module reuse (scraper free-flag tightening). */
export function hasTicketLabel(text: string): boolean {
  return LABEL_RE.test(text);
}
