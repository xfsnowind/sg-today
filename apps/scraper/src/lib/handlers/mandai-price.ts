import {
  AMOUNT,
  FEE_CONTEXT_RE as SHARED_FEE_CONTEXT_RE,
  toNumber,
  MAX_REASONABLE_PRICE,
} from "./_price-base.js";

export interface MandaiPriceResult {
  price_min: number | null;
  price_max: number | null;
  currency: "SGD";
  is_free: boolean;
}

// Mandai-specific noise context phrases ON TOP OF the shared base
// (`SHARED_FEE_CONTEXT_RE` already covers deposit / booking / refund /
// service fee / voucher / spend $ / minimum spend / opening special).
// Mandai pages add donor / discount / promo-banner / GST clarifier
// chrome that the shared module does not need to know about.
const MANDAI_EXTRA_FEE_CONTEXT =
  /(fee|service charge|surcharge|cancellation|processing|donation|donate|suggested|discount|members? enjoy|members? get|off\b|rebate|gift card|saving|save \$|adventure\+|worth\s+(?:S\$|SGD\s*\$?|\$)\s*\d|from just|unlock admission|t&cs|attractions?\b|destination pass|each\)|valid with|souvenir|gst|inclusive of)/i;

/** Mandai-specific noise filter — broader than the shared base, but the
 *  shared base is still checked first so the audit verifier stays aligned. */
function FEE_CONTEXT_test(text: string): boolean {
  return SHARED_FEE_CONTEXT_RE.test(text) || MANDAI_EXTRA_FEE_CONTEXT.test(text);
}

const FREE_PHRASE =
  /\b(?:free admission|free entry|free event|complimentary|no charge|admission\s*:\s*free)\b/i;

// Labelled price anchor — "Price:", "Admission:", "Cost:", "Fee:", "Tickets:".
// Captures a $-amount (single or range) within ~60 chars after the label. Wins
// over Pass 1-4 when present, because real Mandai pages use this label
// explicitly while promo chrome ("Enjoy opening special tickets ... from $50")
// never does.
const LABELLED_PRICE_RE = new RegExp(
  String.raw`\b(?:price|admission|cost|fee|tickets?)\s*:\s*` +
    String.raw`(?:S\$|SGD\s*\$?|\$)\s*(${AMOUNT})` +
    String.raw`(?:\s*(?:\+\+|\/\s*(?:person|pax|participant|adult|child)))?` +
    String.raw`(?:\s*[-–—]\s*(?:S\$|SGD\s*\$?|\$)?\s*(${AMOUNT}))?`,
  "i",
);

const DOLLAR_AMOUNT = String.raw`(?:S\$|SGD\s*\$?|\$)\s*(${AMOUNT})`;

/** Match `Adult $44`, `Adult S$ 44`, `Adult (60+) S$24` etc. */
const TIER_RE = new RegExp(
  String.raw`\b(adult|child|children|senior|seniors|student|infant|toddler|family)\b[^$\n]{0,60}?` +
    DOLLAR_AMOUNT,
  "gi",
);

const RANGE_RE = new RegExp(
  String.raw`(?:S\$|SGD\s*\$?|\$)\s*(${AMOUNT})\s*[-–—]\s*(?:S\$|SGD\s*\$?|\$)?\s*(${AMOUNT})`,
  "i",
);

const FROM_RE = new RegExp(String.raw`\bfrom\s+${DOLLAR_AMOUNT}`, "i");

const SINGLE_RE = new RegExp(DOLLAR_AMOUNT, "gi");

function isFeeContext(text: string, idx: number, len: number): boolean {
  const ctx = text.slice(Math.max(0, idx - 50), idx + len + 50);
  return FEE_CONTEXT_test(ctx);
}

/**
 * Labelled-pass fee check — only inspects the 50 chars BEFORE the match. Text
 * AFTER an explicit "Price:" anchor is usually a clarifier ("$88++ inclusive
 * of GST and service charge") and should not invalidate the captured amount.
 */
function isLabelledFeeContext(text: string, idx: number): boolean {
  const ctx = text.slice(Math.max(0, idx - 50), idx);
  return FEE_CONTEXT_test(ctx);
}

export function extractMandaiPrice(
  description: string | null | undefined,
): MandaiPriceResult | null {
  if (!description) return null;

  // Free admission keywords win — but only when there is no explicit $ amount
  // outside fee context (admission-tier prose can include both "Free for X under
  // 3" and "Adult $44").
  if (FREE_PHRASE.test(description) && !/\$\s*\d/.test(description)) {
    return { price_min: null, price_max: null, currency: "SGD", is_free: true };
  }

  // Pass 0 — labelled price prose ("Price: $520", "Admission: S$88++",
  // "Tickets: $30 - $50"). Mandai event pages use this anchor consistently,
  // and standing on it lets us beat the page-chrome promo banner that quotes
  // "from $50" without a label.
  const labelledMatch = description.match(LABELLED_PRICE_RE);
  if (labelledMatch) {
    const idx = labelledMatch.index ?? 0;
    if (!isLabelledFeeContext(description, idx)) {
      const min = toNumber(labelledMatch[1]);
      const max = labelledMatch[2] != null ? toNumber(labelledMatch[2]) : min;
      if (Number.isFinite(min) && Number.isFinite(max)) {
        return {
          price_min: Math.min(min, max),
          price_max: Math.max(min, max),
          currency: "SGD",
          is_free: false,
        };
      }
    }
  }

  // Pass 1 — Adult/Child/Senior tier rows. Collect every $amount that is preceded
  // (within 60 chars) by a tier keyword. Pipe-separated rows like
  // "Adult $44 | Senior (60+) $24 | Child $30" yield three matches.
  const tierAmounts: number[] = [];
  for (const match of description.matchAll(TIER_RE)) {
    const idx = match.index ?? 0;
    if (isFeeContext(description, idx, match[0].length)) continue;
    const value = toNumber(match[2]);
    if (Number.isFinite(value)) tierAmounts.push(value);
  }
  if (tierAmounts.length >= 2) {
    return {
      price_min: Math.min(...tierAmounts),
      price_max: Math.max(...tierAmounts),
      currency: "SGD",
      is_free: false,
    };
  }
  if (tierAmounts.length === 1) {
    const value = tierAmounts[0];
    return { price_min: value, price_max: value, currency: "SGD", is_free: false };
  }

  // Pass 2 — explicit "$X - $Y" range (en/em dash supported, S$ allowed).
  const rangeMatch = description.match(RANGE_RE);
  if (rangeMatch) {
    const idx = rangeMatch.index ?? 0;
    if (!isFeeContext(description, idx, rangeMatch[0].length)) {
      const a = toNumber(rangeMatch[1]);
      const b = toNumber(rangeMatch[2]);
      return {
        price_min: Math.min(a, b),
        price_max: Math.max(a, b),
        currency: "SGD",
        is_free: false,
      };
    }
  }

  // Pass 3 — "From $XX" prose.
  const fromMatch = description.match(FROM_RE);
  if (fromMatch) {
    const idx = fromMatch.index ?? 0;
    if (!isFeeContext(description, idx, fromMatch[0].length)) {
      const value = toNumber(fromMatch[1]);
      if (Number.isFinite(value)) {
        return { price_min: value, price_max: null, currency: "SGD", is_free: false };
      }
    }
  }

  // Pass 4 — first standalone $ amount that isn't inside a fee/donation context.
  for (const match of description.matchAll(SINGLE_RE)) {
    const idx = match.index ?? 0;
    if (isFeeContext(description, idx, match[0].length)) continue;
    const value = toNumber(match[1]);
    if (value <= MAX_REASONABLE_PRICE) {
      return { price_min: value, price_max: value, currency: "SGD", is_free: false };
    }
  }

  return null;
}
