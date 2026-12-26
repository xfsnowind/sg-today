/**
 * Extract a ticket price (min, max, SGD) from a meetup event description.
 *
 * The meetup GraphQL `recommendedEvents` feed almost always returns
 * `feeSettings = null` even when an event is paid. The actual price lives
 * in the description prose, in one of four patterns:
 *
 *   1. Labelled cost prose ("Cost: $12", "Entry: $15/pax", "Fee: $2.00",
 *      "Tickets: $28 - $45") — high precision.
 *   2. Bare $-amounts, lower precision, only consulted when no labelled
 *      price was found, with a sponsor / prize / processing-fee exclusion
 *      list so "$50,000 in credits" and "S$10 non-refundable fee" don't win.
 *   3. An amount behind the visitors who pay it ("Gents — SGD 20"), only
 *      consulted when the first two found nothing.
 *   4. Free-admission keywords ("free of charge", "no cost") when neither a
 *      $ amount nor a sponsor mention is present.
 *
 * Donation IS treated as a price for meetup (unlike Mandai) — the audit shows
 * meetup hosts use "Donation: $X" as their actual entry fee.
 *
 * Returns null when ambiguous — foreign-currency only ("499 THB"), or a $
 * amount fully captured by the exclusion list — letting the existing
 * `feeSettings`-based logic prevail.
 */

import { AMOUNT as NUM, MAX_REASONABLE_PRICE, type PriceOrFree, toNumber } from "./_price-base.js";

// Labels that introduce a ticket price. Sorted longest-first so multi-word
// phrases match before single-word substrings. The optional trailing
// `\s*[:：]?` allows "Cost:" / "Cost " / "Entry fee:" / "Entry  $X".
const LABEL_RE = new RegExp(
  String.raw`\b(?:Entrance\s+fee|Entry\s+fee|Early\s+Bird\s+Tickets?|Regular\s+Tickets?|Lady'?s?\s+Ticket|Gentlemen'?s?\s+Tickets?|Admission\s+fee|Ticket\s+price|Cost|Entry|Price|Pricing|Fees?|Tickets?|Admission|Charges?|Donation)\b\s*[:：]?\s*`,
  "gi",
);

// Who pays, where the text says that the others do not: "Ladies — FREE ENTRY", "Gents — SGD 20".
// The words are common, so the amount must follow at once, and be no money that they raised.
const WHO_PAYS_RE =
  /\b(?:Ladies|Women|Gents?|Gentlemen|Men|Guys)\b[\s*]*[:：–—-][\s*]*(?=(?:S?\$|SGD)\s*\d[\d,.]*(?![\d,.]| (?:(?:was|were) )?raised\b))/gi;

// Explicit currency markers that anchor a number we should accept.
//   $12  S$12  SGD 12  SGD12   (decimals, optional spaces)
const PRICED_NUMBER_RE = new RegExp(String.raw`(?:S?\$\s*|SGD\s*)(${NUM})`, "gi");

// Range form following a label: "$28 per person Regular Tickets: $35" is
// captured as two separate single-amounts (the labels collide), but
// "$28 - $35" or "$28 to $35" right next to each other is a real range.
const RANGE_NUMBER_RE = new RegExp(
  String.raw`(?:S?\$\s*|SGD\s*)(${NUM})\s*(?:[-–—]|to)\s*(?:S?\$\s*|SGD\s*)?(${NUM})`,
  "gi",
);

// Foreign-currency hints — used to suppress fallback bare-$ matches when
// the description is denominated in another currency (e.g. "499 THB").
const FOREIGN_CURRENCY_RE =
  /\b(?:THB|MYR|IDR|VND|PHP|KRW|JPY|CNY|HKD|TWD|GBP|EUR|AUD|NZD|CAD|CHF|INR)\b/i;

// Bare `$N` matches the dollar sign without an SGD/S$ qualifier.
const BARE_DOLLAR_RE = new RegExp(String.raw`\$\s*(${NUM})`, "g");

// Surrounding 50-char window patterns that mean "this $X is NOT a ticket
// price" (sponsor money, prizes, credits, credit-card processing fees,
// discounts, "save $X" copy, etc.). `market price/value` covers speaker-bio
// anecdotes — meetup 317131441 (a free meetup) was stored at $6000 from "the
// market price of my setup is *now* about $6000".
const NEGATIVE_CONTEXT_RE =
  /\b(?:market\s+(?:price|value)|credits?|vouchers?|RedeemSG|Redeem|prize(?:\s+money)?|gift\s+card|cash\s+back|cashback|discount|save\s+\$|sponsored|sponsorship|funding|valued\s+at|worth|in\s+(?:credits|prizes|funding)|non[- ]?refundable|processing\s+fee|service\s+(?:charge|fee)|booking\s+fee|admin(?:istration)?\s+fee|handling\s+fee|since\s+(?:19|20)\d{2})\b/i;

// A magnitude word right after the number — "$5 million makeover", "$40m
// redevelopment" — is a project figure, never a ticket price (meetup 317212845,
// a free walk stored at $5, 2026-11-15..21 social batch). The "m" / "bn" forms
// need a word boundary so "$5 more" stays a price.
const MAGNITUDE_SUFFIX_RE = /^\s*(?:million|billion|trillion|mil\b|mln\b|bn\b|m\b|b\b)/i;

function hasMagnitudeSuffix(text: string, index: number, length: number): boolean {
  return MAGNITUDE_SUFFIX_RE.test(text.slice(index + length, index + length + 12));
}

// A word right after the amount that makes it something other than a price:
// "$N off" is a discount — meetup 317745777 (a free Brompton ride) was stored
// at $300 from "riders win **$300 off a new Brompton bike**"; "$N note / bill"
// is a banknote — meetup 317634462 (a free walk) at $5 from the Tembusu tree
// "featured on the back of our $5 note" (both 2026-12-13..19 social batch).
// Read from the amount itself, not the ±50-char window, so "Entry: $10.
// Members get $5 off." keeps its $10; "off-peak" is a price.
const NON_PRICE_SUFFIX_RE = /^\s*\**\s*(?:off\b(?!-)|notes?\b|bills?\b)/i;

function hasNonPriceSuffix(text: string, index: number, length: number): boolean {
  return NON_PRICE_SUFFIX_RE.test(text.slice(index + length, index + length + 12));
}

// Foreign-currency conversion hint right next to the $ sign — e.g.
// "(~$16 USD)" or ">$20 USD". Reject these.
const USD_HINT_RE = /(?:USD|US\$|us\s*dollar)/i;

// Free-admission keywords. We look for these only when no $ amount survived
// (so "Entry: $15 > FREE 1*Dessert" still reads as $15).
const FREE_KEYWORDS_RE =
  /\b(?:free\s+of\s+charge|free\s+admission|free\s+entry|no\s+cost|no\s+charge|complimentary|free\s+event|(?:entirely|completely|totally|absolutely)\s+free|100%\s*free)\b/i;

interface RawMatch {
  amount: number;
  index: number;
  isRange?: boolean;
  rangeMax?: number;
}

function hasForeignCurrencyNear(text: string, index: number, length: number): boolean {
  const start = Math.max(0, index - 10);
  const end = Math.min(text.length, index + length + 10);
  const window = text.slice(start, end);
  return USD_HINT_RE.test(window) || FOREIGN_CURRENCY_RE.test(window);
}

function hasNegativeContextNear(text: string, index: number, length: number): boolean {
  const start = Math.max(0, index - 50);
  const end = Math.min(text.length, index + length + 50);
  const window = text.slice(start, end);
  return NEGATIVE_CONTEXT_RE.test(window);
}

/** Pass 1: numeric matches within 100 chars after a price-label keyword. */
function collectLabelledPrices(text: string, label: RegExp): RawMatch[] {
  const out: RawMatch[] = [];
  label.lastIndex = 0;
  let m: RegExpExecArray | null;

  while ((m = label.exec(text)) !== null) {
    const labelEnd = m.index + m[0].length;
    const window = text.slice(labelEnd, labelEnd + 100);

    // Range first ("$28 - $35") — taken as one match.
    RANGE_NUMBER_RE.lastIndex = 0;
    const rangeMatch = RANGE_NUMBER_RE.exec(window);
    if (rangeMatch && rangeMatch.index <= 20) {
      const lo = toNumber(rangeMatch[1]);
      const hi = toNumber(rangeMatch[2]);
      if (Number.isFinite(lo) && Number.isFinite(hi)) {
        const absIndex = labelEnd + rangeMatch.index;
        if (
          !hasForeignCurrencyNear(text, absIndex, rangeMatch[0].length) &&
          !hasNegativeContextNear(text, absIndex, rangeMatch[0].length)
        ) {
          out.push({
            amount: Math.min(lo, hi),
            rangeMax: Math.max(lo, hi),
            isRange: true,
            index: absIndex,
          });
          continue;
        }
      }
    }

    // Otherwise the first $/S$/SGD number within 20 chars of the label end.
    PRICED_NUMBER_RE.lastIndex = 0;
    const singleMatch = PRICED_NUMBER_RE.exec(window);
    if (singleMatch && singleMatch.index <= 20) {
      const n = toNumber(singleMatch[1]);
      if (Number.isFinite(n)) {
        const absIndex = labelEnd + singleMatch.index;
        if (
          !hasForeignCurrencyNear(text, absIndex, singleMatch[0].length) &&
          !hasNegativeContextNear(text, absIndex, singleMatch[0].length) &&
          !hasMagnitudeSuffix(text, absIndex, singleMatch[0].length) &&
          !hasNonPriceSuffix(text, absIndex, singleMatch[0].length)
        ) {
          out.push({ amount: n, index: absIndex });
        }
      }
    }
  }
  return out;
}

/**
 * Pass 2: bare `$N` anywhere, dropping any whose surrounding 50-char window
 * mentions sponsor money, prizes, credits, processing fees, etc. Without a label
 * "We raised $50,000" is no price either.
 */
function collectBareDollarPrices(text: string): RawMatch[] {
  const out: RawMatch[] = [];
  BARE_DOLLAR_RE.lastIndex = 0;
  let m: RegExpExecArray | null;

  while ((m = BARE_DOLLAR_RE.exec(text)) !== null) {
    const idx = m.index;
    const len = m[0].length;
    if (hasForeignCurrencyNear(text, idx, len)) continue;
    if (hasNegativeContextNear(text, idx, len)) continue;
    if (hasMagnitudeSuffix(text, idx, len)) continue;
    if (hasNonPriceSuffix(text, idx, len)) continue;
    const n = toNumber(m[1]);
    if (n > 0 && n <= MAX_REASONABLE_PRICE) {
      out.push({ amount: n, index: idx });
    }
  }
  return out;
}

/**
 * The price that a text gives behind a label: "Class Fee: $45 per class". Null without one, however
 * many other amounts the text has.
 */
export function extractLabelledPrice(text: string, label = LABEL_RE): PriceOrFree | null {
  const labelled = collectLabelledPrices(text, label);
  if (labelled.length === 0) return null;
  const min = Math.min(...labelled.map(({ amount }) => amount));
  const max = Math.max(...labelled.map(({ amount, rangeMax }) => rangeMax ?? amount));
  // All amounts were $0 — treat as free.
  return { min, max, currency: "SGD", isFree: max === 0 };
}

export function extractMeetupPriceFromText(text: string): PriceOrFree | null {
  if (!text) return null;

  const labelled = extractLabelledPrice(text);
  if (labelled) return labelled;

  const bare = collectBareDollarPrices(text);
  if (bare.length > 0) {
    let min = Number.POSITIVE_INFINITY;
    let max = 0;
    for (const m of bare) {
      if (m.amount < min) min = m.amount;
      if (m.amount > max) max = m.amount;
    }
    return { min, max, currency: "SGD", isFree: false };
  }

  // Pass 3 — free for the ladies is not free (#893).
  const forSome = extractLabelledPrice(text, WHO_PAYS_RE);
  if (forSome) return forSome;

  // Pass 4 — explicit free signal, only when no $ amount survived.
  if (FREE_KEYWORDS_RE.test(text)) {
    return { min: 0, max: 0, currency: "SGD", isFree: true };
  }

  return null;
}
