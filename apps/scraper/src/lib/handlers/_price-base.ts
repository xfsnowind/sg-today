/**
 * Shared price-extractor primitives — used by per-source scraper handlers
 * AND by the audit verifier (`apps/scraper/scripts/audit-prices.ts`).
 *
 * **Why this module exists (roadmap I3 + I5):** per-source extractors used
 * to reinvent the same noise filters. The 2026-06-21 P1a finding showed
 * that verifier/scraper drift — e.g. the scraper skips "non-refundable fee
 * of S$10" via SKIP_CONTEXT_RE but the verifier doesn't — flagged 20+
 * events `price_wrong` purely from the drift, not any real bug.
 *
 * **Mandatory rule (audit + scraper both):** any new fee-context phrase
 * or free-admission marker MUST land here. Do NOT re-implement these
 * patterns inline in handlers or in the verifier. See
 * `.agents/skills/sg-today/sg-today-event-audit/SKILL.md` §"Price helpers
 * must come from `_price-base.ts`".
 */

/**
 * Fee-context phrases — when present in the 40-char window BEFORE a `$N`
 * match, the match is a deposit / booking / refund / service fee / promo
 * voucher / minimum spend / opening-special promo banner, NOT a ticket
 * price.
 *
 * `per ticket` was added 2026-09-04: The Kallang detail pages carry SISTIC's
 * booking-fee TABLE ("$3 per ticket for tickets between $20.01 - $40; $1 per
 * ticket for tickets $20 & below"), and the parser lifted a THRESHOLD out of
 * it — Avenged Sevenfold shipped a visible "S$20" while the real range was
 * $128–$258. The phrase immediately before such a match is just "$1 per
 * ticket for tickets ", which carried no fee token, and "booking fee" sits
 * ~320 chars earlier — far outside `hasFeeContextBefore`'s 40-char window.
 * Widening that window was rejected (it would suppress legitimate prices in
 * any long paragraph); matching the schedule's own phrasing is narrower.
 *
 * Union of: sportshub `SKIP_CONTEXT_RE` (deposit/booking/refund/service
 * fee), mandai `FEE_CONTEXT` (voucher/spend/minimum-spend/opening-special
 * promo banner), and the audit verifier's `FEE_CONTEXT_RE` (a copy of the
 * first).
 */
export const FEE_CONTEXT_RE =
  /(non[- ]?refundable|refundable|deposit|service\s+(?:charge|fee)|admin(?:istration)?\s+fee|booking\s+fee|processing\s+fee|handling\s+fee|cancellation\s+fee|fee\s+of|voucher|spend\s+\$|minimum\s+spend|opening\s+special|per\s+ticket)/i;

/**
 * Free-admission verb-anchored phrases — every alternative explicitly
 * describes the event itself being free-to-attend, never an isolated
 * noun phrase. Specifically does NOT match a bare `\bfree\b` because
 * "feel free", "free shipping", "free membership sign-up", and the
 * "Free Programmes" nav link / category tag all carry that token
 * without indicating the event is free.
 *
 * Union of esplanade `FREE_ADMISSION_RE` (admission/entry/to-attend +
 * complimentary + no charge + no ticket required), the audit verifier's
 * `FREE_KEYWORDS_RE` ("admission is free", "free event", "free of charge",
 * "FOC") and mandai `FREE_PHRASE` ("free entry", "admission: free").
 */
export const FREE_ADMISSION_RE =
  /\b(?:free\s+(?:admission|entry|event|of\s+charge|to\s+attend)|complimentary(?:\s+(?:admission|entry))?|admission(?:\s+is\s+free|\s*:\s*free)|no\s+charge|no\s+ticket\s+required|FOC)\b/i;

/** The bare word, for a title or a description. A whole page's text takes `FREE_ADMISSION_RE`. */
export const FREE_WORD_RE = /\bfree\b|\bcomplimentary\b|\bno charge\b/i;

/**
 * Returns true when one of the fee-context phrases appears within the
 * preceding `windowChars` characters of `matchIndex`, stopping at the
 * nearest sentence boundary (". " or "! ") so a preceding-sentence fee
 * mention does NOT contaminate a next-sentence price.
 *
 * Example:
 *   "A service fee of S$5 may apply. Price S$50"
 *      ^                              ^
 *      previous sentence              current match — must return false
 */
export function hasFeeContextBefore(text: string, matchIndex: number, windowChars = 40): boolean {
  const start = Math.max(0, matchIndex - windowChars);
  let window = text.slice(start, matchIndex);
  const lastBoundary = Math.max(window.lastIndexOf(". "), window.lastIndexOf("! "));
  if (lastBoundary >= 0) window = window.slice(lastBoundary + 2);
  return FEE_CONTEXT_RE.test(window);
}

/**
 * Phrases that show the `$N` near them is no ticket price: a minimum spend, a
 * gift card, a threshold ("over $50"), "USD $", or an amount of four digits.
 * The STB scraper and the audit verifier share these, and each adds its own.
 */
export const PRICE_NOISE_RE =
  /minimum\s+spending|min(?:imum)?\s+order|gift\s+card|(?:from|over|above|under|below)\s+\$\d|usd\s*\$|s\$\d{4,}/i;

/* ---------------- Text and numbers ---------------- */

/** An amount above this is not a ticket price. */
export const MAX_REASONABLE_PRICE = 5000;

/**
 * The regex source of an amount: "20", "13.50", "1,288.50". A comma belongs to
 * it only before exactly three digits, so "$12,50" and "$20,1000 seats" read as
 * 12 and 20.
 */
export const AMOUNT = String.raw`\d+(?:,\d{3}(?!\d))*(?:\.\d+)?`;

const MONEY = String.raw`(?:S?\$|SGD)\s*(${AMOUNT})(?![\d.,]*\s*(?:mil|million|bn|billion)\b)`;
/** The ways to name an amount to donate. A donation of blood has none. */
const DONATION_RES = [
  String.raw`(?:\b(?:minimum|suggested|recommended)\s+)?(?<!\bblood\s+)(?:\bdonations?\b|捐款)` +
    String.raw`(?:[\s:：(（–-]|min\.|(?:of|from|is|are|at|least|a|min|minimum|starts?)\b)*${MONEY}`,
  String.raw`\bdonate\s+(?:(?:from|just|at\s+least|a\s+minimum\s+of)\s+)?${MONEY}`,
  String.raw`${MONEY}(?:\s+(?:per|or|more|and|above|as|a|minimum|suggested|voluntary|cash))*\s+donations?\b`,
  String.raw`${MONEY}\s*per\s*(?:tree|contribution)\b`,
].map((pattern) => new RegExp(pattern, "gi"));
/** In front of what others give, or gave: "raised", "the sponsor makes a", "We'll", "total". */
const GIVEN_BEFORE = new RegExp(
  String.raw`(?:\b(?:raised|makes|made|will\s+make|(?:pledge[sd]|we\s+pledge)(?:\s+to)?(?:\s+make)?)` +
    String.raw`(?:\s+(?:a|an|the|another|total|generous|cash))*|\b(?:we|will|sponsors?|total|match(?:es)?\s+(?:every|each))|` +
    String.raw`['’]ll(?:\s+make\s+a)?)\s+$`,
  "i",
);
/** Behind it: "$2 from every book sold", "$10 for every sign-up". */
const GIVEN_AFTER = /^\s*(?:for|from)\s+every\b/i;
/** Such an amount is asked of the visitor, also "for every participant". */
const ASKED = /\b(?:min|minimum|suggested|recommended)\b/i;

/**
 * The amount that a text asks as a donation, or null when it names none. The owner
 * decided on 2026-12-24 that an event with one is not free, also beside the words "free
 * admission" (#511). "Donations are welcome" names no amount and changes nothing, and
 * neither does what a sponsor gives.
 */
export function readDonation(text: string): number | null {
  const amounts = DONATION_RES.flatMap((re) => [...text.matchAll(re)])
    .filter(({ 0: match, index }) => {
      const [before, after] = [text.slice(0, index), text.slice(index + match.length)];
      return !GIVEN_BEFORE.test(before) && (ASKED.test(match) || !GIVEN_AFTER.test(after));
    })
    .map(([, amount]) => toNumber(amount));
  return amounts.find((amount) => amount > 0 && amount <= MAX_REASONABLE_PRICE) ?? null;
}

/** The text of a page, without its scripts and styles, on one line. */
export function stripPriceHtml(html: string): string {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&(?:#36|#x24|dollar);/gi, "$$")
    .replace(/\s+/g, " ")
    .trim();
}

/** "1,288.50" → 1288.5 */
export function toNumber(raw: string): number {
  return Number.parseFloat(raw.replace(/,/g, ""));
}

/** A JSON-LD price, which is a number or a string. Only a thousands comma is dropped: "12,50" stays 12. */
export function asNumber(v: unknown): number | null {
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  if (typeof v === "string") {
    const n = Number.parseFloat(v.replace(/,(?=\d{3}(?!\d))/g, ""));
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

/** What a page asks for an event. One amount is both `min` and `max`. */
export interface PriceRange {
  min: number;
  max: number;
  currency: string;
}

/** The same from a page that also says when it is free: `isFree` with both amounts 0. */
export interface PriceOrFree extends PriceRange {
  isFree: boolean;
}

/* ---------------- JSON-LD Event.offers ---------------- */

function readOfferPrice(
  offer: unknown,
): { lo: number | null; hi: number | null; currency: string | null } | null {
  if (!offer || typeof offer !== "object") return null;
  const o = offer as Record<string, unknown>;
  const lo = asNumber(o.lowPrice);
  const hi = asNumber(o.highPrice);
  const single = asNumber(o.price);
  const currency = typeof o.priceCurrency === "string" ? o.priceCurrency : null;
  if (lo !== null || hi !== null) {
    return { lo, hi, currency };
  }
  if (single !== null) {
    return { lo: single, hi: single, currency };
  }
  return null;
}

function scanOffersNode(node: unknown): PriceOrFree | null {
  if (!node || typeof node !== "object") return null;
  const obj = node as Record<string, unknown>;
  const type = obj["@type"];
  const isEvent =
    typeof type === "string"
      ? /Event/i.test(type)
      : Array.isArray(type)
        ? type.some((t) => typeof t === "string" && /Event/i.test(t))
        : false;

  if (isEvent) {
    const offers = obj.offers;
    const list = Array.isArray(offers) ? offers : offers ? [offers] : [];
    const prices: number[] = [];
    let currency: string | null = null;
    for (const offer of list) {
      const parsed = readOfferPrice(offer);
      if (!parsed) continue;
      if (parsed.currency) currency = parsed.currency;
      if (parsed.lo !== null) prices.push(parsed.lo);
      if (parsed.hi !== null && parsed.hi !== parsed.lo) prices.push(parsed.hi);
    }
    if (prices.length > 0) {
      const min = Math.min(...prices);
      const max = Math.max(...prices);
      return {
        min,
        max,
        currency: currency ?? "SGD",
        isFree: min === 0 && max === 0,
      };
    }
  }

  // Only an Event-typed node may claim `offers` directly, but recurse into
  // container keys regardless of @type — schema.org wrappers like ItemList /
  // WebPage / WebSite use these to nest the real Event(s).
  for (const key of ["@graph", "mainEntity", "subEvent", "itemListElement"]) {
    const child = obj[key];
    if (Array.isArray(child)) {
      for (const c of child) {
        const found = scanOffersNode(c);
        if (found) return found;
      }
    } else if (child) {
      const found = scanOffersNode(child);
      if (found) return found;
    }
  }
  return null;
}

/**
 * Parse every `<script type="application/ld+json">` block in `html` and
 * return the first Event.offers (or AggregateOffer.lowPrice/highPrice) the
 * scanner finds.
 *
 * Tolerates malformed blocks (silently skipped) so a single broken JSON
 * island doesn't blank the entire page's price signal.
 */
export function extractJsonLdOffers(html: string): PriceOrFree | null {
  if (!html) return null;
  const re = /<script[^>]+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;
  for (const m of html.matchAll(re)) {
    const raw = m[1].trim();
    if (!raw) continue;
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      continue;
    }
    const nodes = Array.isArray(parsed) ? parsed : [parsed];
    for (const node of nodes) {
      const found = scanOffersNode(node);
      if (found) return found;
    }
  }
  return null;
}
