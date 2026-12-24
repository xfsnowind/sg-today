/**
 * Extract a ticket price (min, max, SGD) from a thekallang.com.sg event
 * detail page.
 *
 * Kallang/Sports Hub event pages render ticket info as a labelled panel:
 *   <div>Price S$248 - S$388 View Pricing</div>
 * (sometimes with no spaces, with a colon, with thousands commas, or
 * without the leading "S"). Some pages substitute a prose sentence:
 *   "Tickets are priced from $188 to $348."
 * Or use other label phrasings:
 *   "Tickets from S$50", "Tickets: S$50 - S$120", "Admission $25",
 *   "Admission From $10", "From S$80", "Ticket prices starting from $98 to $338"
 *
 * The 2026-04-29 audit found that a bare "$NN" scan returns false
 * positives — chiefly the Stadium's standard "non-refundable fee of S$10
 * per item" credit-card policy, which is NOT a ticket price. So this
 * extractor refuses to fire without an explicit ticket-price label
 * ("Price", "Tickets", "Admission", "From", or "priced from"), and
 * also skips any match preceded by fee-related context like "deposit",
 * "refundable fee", "service fee", etc. — the noise filter is imported
 * from `_price-base.ts` so the audit verifier shares the same allow-list.
 *
 * Tags are stripped first so that "<strong>Price</strong> <span>S$100</span>"
 * collapses to "Price S$100" before the regex runs.
 */

import {
  AMOUNT as NUM,
  hasFeeContextBefore as sharedHasFeeContextBefore,
  type PriceRange,
  stripPriceHtml,
  toNumber,
} from "./_price-base.js";

const DASH = String.raw`[-–—]`;
const TO = String.raw`(?:to|${DASH})`;

const PRICE_RANGE_RE = new RegExp(
  String.raw`\bPrice\b\s*:?\s*S?\$\s*(${NUM})\s*${DASH}\s*S?\$\s*(${NUM})`,
  "gi",
);

const PRICE_SINGLE_RE = new RegExp(
  String.raw`\bPrice\b\s*:?\s*S?\$\s*(${NUM})(?!\s*${DASH})`,
  "gi",
);

const PROSE_RANGE_RE = new RegExp(
  String.raw`priced\s+from\s+S?\$\s*(${NUM})\s+to\s+S?\$\s*(${NUM})`,
  "gi",
);

// "Tickets from S$50", "Tickets: S$50", "Tickets are S$50",
// "Tickets from S$50 - S$120", "Tickets from S$50 to S$120"
const TICKETS_FROM_RANGE_RE = new RegExp(
  String.raw`\bTickets?\b\s*(?:are|:)?\s*(?:from\s+|priced\s+(?:at|from)\s+)?S?\$\s*(${NUM})\s*${TO}\s*S?\$\s*(${NUM})`,
  "gi",
);

const TICKETS_FROM_SINGLE_RE = new RegExp(
  String.raw`\bTickets?\b\s*(?:are|:)?\s*(?:from\s+|priced\s+(?:at|from)\s+)?S?\$\s*(${NUM})(?!\s*${TO}\s*S?\$)`,
  "gi",
);

// "Ticket prices starting from $98 to $338". Not "Ticket Prices S$240": under that heading
// stands the table.
const START_RANGE_RE = new RegExp(
  String.raw`\bTicket(?:s|\s+prices?)\s+start(?:ing|s)?\s+(?:from|at)\s+S?\$\s*(${NUM})\s*${TO}\s*S?\$\s*(${NUM})`,
  "gi",
);

// "Ticket prices starting from $148" (Bruno Mars, 2026-12-25), "Tickets start at S$50"
const START_SINGLE_RE = new RegExp(
  String.raw`(?:\bTicket(?:s|\s+prices?)\s+start(?:ing|s)?\s+(?:from|at)\s+S?|\bstart(?:ing|s)?\s+from\s+S)\$\s*(${NUM})`,
  "gi",
);

// "Admission $25", "Admission: $25", "Admission From $10",
// "Admission From $10 to $50"
const ADMISSION_RANGE_RE = new RegExp(
  String.raw`\bAdmission\b\s*:?\s*(?:from\s+)?S?\$\s*(${NUM})\s*${TO}\s*S?\$\s*(${NUM})`,
  "gi",
);

const ADMISSION_SINGLE_RE = new RegExp(
  String.raw`\bAdmission\b\s*:?\s*(?:from\s+)?S?\$\s*(${NUM})(?!\s*${TO}\s*S?\$)`,
  "gi",
);

// Standalone "From S$50" / "From S$50 - S$120" — only when not preceded by
// fee-context words (handled by skip filter below).
const FROM_RANGE_RE = new RegExp(
  String.raw`\bFrom\b\s+S\$\s*(${NUM})\s*${TO}\s*S?\$\s*(${NUM})`,
  "gi",
);

// Not "starting from S$50", which `extractKallangLowestPrice` reads.
const FROM_SINGLE_RE = new RegExp(
  String.raw`(?<!\bstart(?:ing|s)?\s)\bFrom\b\s+S\$\s*(${NUM})(?!\s*${TO}\s*S?\$)`,
  "gi",
);

function hasFeeContextBefore(text: string, index: number): boolean {
  return sharedHasFeeContextBefore(text, index, 40);
}

function collectRange(text: string, re: RegExp, mins: number[], maxs: number[]): void {
  for (const m of text.matchAll(re)) {
    if (m.index !== undefined && hasFeeContextBefore(text, m.index)) continue;
    const a = toNumber(m[1]);
    const b = toNumber(m[2]);
    if (Number.isFinite(a) && Number.isFinite(b)) {
      mins.push(Math.min(a, b));
      maxs.push(Math.max(a, b));
    }
  }
}

function collectSingle(text: string, re: RegExp, mins: number[], maxs: number[]): void {
  for (const m of text.matchAll(re)) {
    if (m.index !== undefined && hasFeeContextBefore(text, m.index)) continue;
    const n = toNumber(m[1]);
    if (Number.isFinite(n)) {
      mins.push(n);
      maxs.push(n);
    }
  }
}

export function extractKallangPrice(html: string): PriceRange | null {
  if (!html) return null;
  const text = stripPriceHtml(html);
  if (!text) return null;

  const mins: number[] = [];
  const maxs: number[] = [];

  collectRange(text, PRICE_RANGE_RE, mins, maxs);
  collectRange(text, PROSE_RANGE_RE, mins, maxs);
  collectRange(text, TICKETS_FROM_RANGE_RE, mins, maxs);
  collectRange(text, START_RANGE_RE, mins, maxs);
  collectRange(text, ADMISSION_RANGE_RE, mins, maxs);
  collectRange(text, FROM_RANGE_RE, mins, maxs);

  // Single-amount labels are only consulted when no range was matched, so
  // we don't double-count "Price S$50 - S$80" as both range AND single.
  if (mins.length === 0) {
    collectSingle(text, PRICE_SINGLE_RE, mins, maxs);
    collectSingle(text, TICKETS_FROM_SINGLE_RE, mins, maxs);
    collectSingle(text, ADMISSION_SINGLE_RE, mins, maxs);
    collectSingle(text, FROM_SINGLE_RE, mins, maxs);
  }

  return rangeOf(mins, maxs);
}

/**
 * The amount that prices start from, as both the lowest and the highest one. The sentence
 * does not name the highest, so ask for this only when the page has no price table.
 */
export function extractKallangLowestPrice(html: string): PriceRange | null {
  const amounts: number[] = [];
  collectSingle(stripPriceHtml(html), START_SINGLE_RE, amounts, []);
  return rangeOf(amounts, amounts);
}

function rangeOf(mins: number[], maxs: number[]): PriceRange | null {
  if (mins.length === 0 || maxs.length === 0) return null;
  return { min: Math.min(...mins), max: Math.max(...maxs), currency: "SGD" };
}
