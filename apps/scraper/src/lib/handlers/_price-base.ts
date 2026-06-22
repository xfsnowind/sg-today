/**
 * Shared price-extractor primitives — used by per-source scraper handlers
 * AND by the audit verifier (`apps/scraper/scripts/audit-prices.ts`).
 *
 * **Why this module exists (roadmap I3 + I5):** every per-source price
 * extractor used to reinvent the same noise filters (fee/deposit skip,
 * free-admission detection, JSON-LD offers parsing). The 2026-06-21 P1a
 * finding showed that when the audit verifier drifts from the scraper —
 * e.g. the scraper skips "non-refundable fee of S$10" via SKIP_CONTEXT_RE
 * but the verifier doesn't — 20+ events get flagged `price_wrong` purely
 * because of the drift, not because of any real bug.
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
 * Union of:
 *   1. Sportshub `SKIP_CONTEXT_RE` (deposit/booking/refund/service fee)
 *   2. Mandai `FEE_CONTEXT` (voucher/spend/minimum-spend/opening-special
 *      promo banner)
 *   3. The audit verifier's `FEE_CONTEXT_RE` (which was a copy of #1)
 */
export const FEE_CONTEXT_RE =
  /(non[- ]?refundable|refundable|deposit|service\s+(?:charge|fee)|admin(?:istration)?\s+fee|booking\s+fee|processing\s+fee|handling\s+fee|cancellation\s+fee|fee\s+of|voucher|spend\s+\$|minimum\s+spend|opening\s+special)/i;

/**
 * Free-admission verb-anchored phrases — every alternative explicitly
 * describes the event itself being free-to-attend, never an isolated
 * noun phrase. Specifically does NOT match a bare `\bfree\b` because
 * "feel free", "free shipping", "free membership sign-up", and the
 * "Free Programmes" nav link / category tag all carry that token
 * without indicating the event is free.
 *
 * Union of:
 *   - Esplanade `FREE_ADMISSION_RE` (admission/entry/to-attend +
 *     complimentary + no charge + no ticket required)
 *   - Audit verifier `FREE_KEYWORDS_RE` (adds "admission is free",
 *     "free event", "free of charge", "FOC")
 *   - Mandai `FREE_PHRASE` (adds "free entry", "free event",
 *     "admission: free")
 */
export const FREE_ADMISSION_RE =
  /\b(?:free\s+(?:admission|entry|event|of\s+charge|to\s+attend)|complimentary(?:\s+(?:admission|entry))?|admission(?:\s+is\s+free|\s*:\s*free)|no\s+charge|no\s+ticket\s+required|FOC)\b/i;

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

/* ---------------- JSON-LD Event.offers ---------------- */

export interface JsonLdOffers {
  min: number;
  max: number;
  currency: string;
  isFree: boolean;
}

function asNumber(v: unknown): number | null {
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  if (typeof v === "string") {
    const n = Number.parseFloat(v);
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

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

function scanOffersNode(node: unknown): JsonLdOffers | null {
  if (!node || typeof node !== "object") return null;
  const obj = node as Record<string, unknown>;
  const type = obj["@type"];
  const isEvent =
    typeof type === "string"
      ? /Event/i.test(type)
      : Array.isArray(type)
        ? type.some((t) => typeof t === "string" && /Event/i.test(t))
        : false;

  // Only an Event-typed node is allowed to claim an offers field directly;
  // however we still recurse through container nodes (@graph / mainEntity /
  // subEvent) regardless of @type — those are wrapper shells, not events.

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

  // Recurse into common container keys regardless of this node's @type —
  // schema.org wrappers like ItemList / WebPage / WebSite use these to
  // nest the real Event(s).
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
export function extractJsonLdOffers(html: string): JsonLdOffers | null {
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
