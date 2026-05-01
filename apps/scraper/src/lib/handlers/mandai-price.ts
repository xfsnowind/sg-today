export interface MandaiPriceResult {
  price_min: number | null;
  price_max: number | null;
  currency: "SGD";
  is_free: boolean;
}

const FEE_CONTEXT =
  /(fee|deposit|service charge|surcharge|cancellation|refundable|processing|donation|donate|suggested|discount|members? enjoy|members? get|off\b|rebate|voucher|gift card|saving|save \$)/i;

const FREE_PHRASE = /\b(free admission|free entry|free event|complimentary|no charge)\b/i;

const DOLLAR_AMOUNT = String.raw`(?:S\$|SGD\s*\$?|\$)\s*(\d+(?:\.\d+)?)`;

/** Match `Adult $44`, `Adult S$ 44`, `Adult (60+) S$24` etc. */
const TIER_RE = new RegExp(
  String.raw`\b(adult|child|children|senior|seniors|student|infant|toddler|family)\b[^$\n]{0,60}?` +
    DOLLAR_AMOUNT,
  "gi",
);

const RANGE_RE = new RegExp(
  String.raw`(?:S\$|SGD\s*\$?|\$)\s*(\d+(?:\.\d+)?)\s*[-–—]\s*(?:S\$|SGD\s*\$?|\$)?\s*(\d+(?:\.\d+)?)`,
  "i",
);

const FROM_RE = new RegExp(String.raw`\bfrom\s+${DOLLAR_AMOUNT}`, "i");

const SINGLE_RE = new RegExp(DOLLAR_AMOUNT, "gi");

function isFeeContext(text: string, idx: number, len: number): boolean {
  const ctx = text.slice(Math.max(0, idx - 50), idx + len + 50);
  return FEE_CONTEXT.test(ctx);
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

  // Pass 1 — Adult/Child/Senior tier rows. Collect every $amount that is preceded
  // (within 60 chars) by a tier keyword. Pipe-separated rows like
  // "Adult $44 | Senior (60+) $24 | Child $30" yield three matches.
  const tierAmounts: number[] = [];
  for (const match of description.matchAll(TIER_RE)) {
    const idx = match.index ?? 0;
    if (isFeeContext(description, idx, match[0].length)) continue;
    const value = Number(match[2]);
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
      const a = Number(rangeMatch[1]);
      const b = Number(rangeMatch[2]);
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
      const value = Number(fromMatch[1]);
      if (Number.isFinite(value)) {
        return { price_min: value, price_max: null, currency: "SGD", is_free: false };
      }
    }
  }

  // Pass 4 — first standalone $ amount that isn't inside a fee/donation context.
  for (const match of description.matchAll(SINGLE_RE)) {
    const idx = match.index ?? 0;
    if (isFeeContext(description, idx, match[0].length)) continue;
    const value = Number(match[1]);
    if (Number.isFinite(value)) {
      return { price_min: value, price_max: value, currency: "SGD", is_free: false };
    }
  }

  return null;
}
