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
 *   "Admission From $10", "From S$80"
 *
 * The 2026-04-29 audit found that a bare "$NN" scan returns false
 * positives — chiefly the Stadium's standard "non-refundable fee of S$10
 * per item" credit-card policy, which is NOT a ticket price. So this
 * extractor refuses to fire without an explicit ticket-price label
 * ("Price", "Tickets", "Admission", "From", or "priced from"), and
 * also skips any match preceded by fee-related context like "deposit",
 * "refundable fee", "service fee", etc.
 *
 * Tags are stripped first so that "<strong>Price</strong> <span>S$100</span>"
 * collapses to "Price S$100" before the regex runs.
 */

const NUM = String.raw`\d+(?:,\d{3})*(?:\.\d+)?`;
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

const FROM_SINGLE_RE = new RegExp(String.raw`\bFrom\b\s+S\$\s*(${NUM})(?!\s*${TO}\s*S?\$)`, "gi");

// If any of these phrases appear within ~30 chars before a price match,
// the match is a fee, deposit, or other non-ticket charge — skip it.
const SKIP_CONTEXT_RE =
  /(non[- ]?refundable|refundable|deposit|service\s+(?:charge|fee)|admin(?:istration)?\s+fee|booking\s+fee|processing\s+fee|handling\s+fee|cancellation\s+fee|fee\s+of)/i;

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

function hasFeeContextBefore(text: string, index: number): boolean {
  const start = Math.max(0, index - 40);
  const window = text.slice(start, index);
  return SKIP_CONTEXT_RE.test(window);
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

export function extractKallangPrice(
  html: string,
): { min: number; max: number; currency: string } | null {
  if (!html) return null;
  const text = stripTags(html);
  if (!text) return null;

  const mins: number[] = [];
  const maxs: number[] = [];

  collectRange(text, PRICE_RANGE_RE, mins, maxs);
  collectRange(text, PROSE_RANGE_RE, mins, maxs);
  collectRange(text, TICKETS_FROM_RANGE_RE, mins, maxs);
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

  if (mins.length === 0 || maxs.length === 0) return null;
  return { min: Math.min(...mins), max: Math.max(...maxs), currency: "SGD" };
}
