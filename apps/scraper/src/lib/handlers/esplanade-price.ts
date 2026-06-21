/**
 * Extract a ticket price (min, max, SGD, isFree) from an esplanade.com
 * event detail page.
 *
 * Esplanade event pages ship price information through three channels, in
 * decreasing reliability:
 *
 *  1. `<script type="application/ld+json">` Event blocks may include
 *     `offers.lowPrice` / `offers.highPrice` (or a single `offers.price`).
 *     Rare on esplanade, but cheap to check and structurally trustworthy.
 *
 *  2. The visible "Tickets & Prices" panel renders a price table:
 *       <tr><th>Price</th><td>$158</td><td>$138</td>…<td>$78</td></tr>
 *     When tags are stripped this collapses to "Price $158 $138 … $78" —
 *     the canonical multi-tier signal. The first `$NN` after a `Price`
 *     anchor begins a run of tier amounts; we collect contiguous tier
 *     amounts and take min / max.
 *
 *  3. A "Tickets from $X" anchor near `#tickets-and-prices` carries the
 *     cheapest tier only. Used as the prose fallback for pages whose
 *     ticket panel is hand-authored (no <table>) or whose structure
 *     diverges from the canonical layout.
 *
 *  4. Free programmes / Concourse performances carry "Free admission" or
 *     "Complimentary" prose in the body. We require an admission verb so
 *     the global "Free Programmes" nav link doesn't trip the detector on
 *     paid event pages.
 *
 * Returns `null` when none of the four signals match.
 *
 * This replaces the smaller `extractEsplanadePrice()` in
 * `esplanade-event.ts` (which only handled signal 3), addressing the
 * 2026-06-21 audit's 48 events with `price_min=null` despite the page
 * showing a Price table.
 *
 * Signal 4's "free admission" detector imports `FREE_ADMISSION_RE` from
 * `_price-base.ts` so the audit verifier sees the same vocabulary.
 */

import { FREE_ADMISSION_RE as SHARED_FREE_ADMISSION_RE } from "./_price-base.js";

const NUM = String.raw`\d+(?:,\d{3})*(?:\.\d+)?`;
const MAX_REASONABLE_PRICE = 5000;

type Price = { min: number; max: number; currency: string; isFree: boolean };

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

/**
 * Pull each application/ld+json block and return parsed objects. Tolerates
 * the common irregularities — bare `&` entities, trailing commas — by
 * silently skipping blocks that don't parse.
 */
function extractJsonLdBlocks(html: string): unknown[] {
  const out: unknown[] = [];
  const re = /<script[^>]+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;
  for (const m of html.matchAll(re)) {
    const raw = m[1].trim();
    if (!raw) continue;
    try {
      out.push(JSON.parse(raw));
    } catch {
      // ignore malformed JSON-LD blocks
    }
  }
  return out;
}

function asNumber(v: unknown): number | null {
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  if (typeof v === "string") {
    const n = Number.parseFloat(v);
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

function readOfferPrice(offer: unknown): Price | null {
  if (!offer || typeof offer !== "object") return null;
  const o = offer as Record<string, unknown>;
  const low = asNumber(o.lowPrice);
  const high = asNumber(o.highPrice);
  if (low !== null && high !== null) {
    return {
      min: Math.min(low, high),
      max: Math.max(low, high),
      currency: typeof o.priceCurrency === "string" ? o.priceCurrency : "SGD",
      isFree: low === 0 && high === 0,
    };
  }
  const single = asNumber(o.price);
  if (single !== null) {
    return {
      min: single,
      max: single,
      currency: typeof o.priceCurrency === "string" ? o.priceCurrency : "SGD",
      isFree: single === 0,
    };
  }
  return null;
}

function fromJsonLd(html: string): Price | null {
  for (const block of extractJsonLdBlocks(html)) {
    const nodes = Array.isArray(block) ? block : [block];
    for (const node of nodes) {
      if (!node || typeof node !== "object") continue;
      const n = node as Record<string, unknown>;
      const type = n["@type"];
      const isEvent =
        typeof type === "string"
          ? /Event/i.test(type)
          : Array.isArray(type)
            ? type.some((t) => typeof t === "string" && /Event/i.test(t))
            : false;
      if (!isEvent) continue;
      const offers = n.offers;
      const offerList = Array.isArray(offers) ? offers : offers ? [offers] : [];
      for (const offer of offerList) {
        const got = readOfferPrice(offer);
        if (got) return got;
      }
    }
  }
  return null;
}

/**
 * Match the canonical "Price $NN $MM ..." run after tag-stripping. Captures
 * a "Price" anchor followed by 1-12 contiguous `$NN(.NN)?` amounts separated
 * only by whitespace. Stops at the first non-price token (e.g. "ticket",
 * "specials", a date).
 */
const PRICE_TABLE_RE = new RegExp(String.raw`\bPrice\b\s*:?\s*((?:\$\s*${NUM}\s*){1,12})`, "gi");

function fromPriceTable(text: string): Price | null {
  const tiers: number[] = [];
  for (const m of text.matchAll(PRICE_TABLE_RE)) {
    const run = m[1];
    const amountRe = new RegExp(String.raw`\$\s*(${NUM})`, "g");
    for (const a of run.matchAll(amountRe)) {
      const n = toNumber(a[1]);
      if (Number.isFinite(n) && n > 0 && n <= MAX_REASONABLE_PRICE) tiers.push(n);
    }
  }
  if (tiers.length === 0) return null;
  return {
    min: Math.min(...tiers),
    max: Math.max(...tiers),
    currency: "SGD",
    isFree: false,
  };
}

/**
 * Fallback for pages whose ticket panel is rendered without a <table> —
 * just the "Tickets from $X" anchor.
 */
const TICKETS_FROM_RE = new RegExp(String.raw`\bTickets?\s+from\s+\$\s*(${NUM})`, "gi");

function fromTicketsFrom(text: string): Price | null {
  const numbers: number[] = [];
  for (const m of text.matchAll(TICKETS_FROM_RE)) {
    const n = toNumber(m[1]);
    if (Number.isFinite(n) && n > 0 && n <= MAX_REASONABLE_PRICE) numbers.push(n);
  }
  if (numbers.length === 0) return null;
  const min = Math.min(...numbers);
  return { min, max: min, currency: "SGD", isFree: false };
}

/**
 * Match "Free admission" / "Free entry" / "Complimentary admission" /
 * "Complimentary entry" / "No charge". We require the admission verb so
 * the site-wide "Free Programmes" nav link / category tag doesn't trip
 * the detector on paid event pages whose related-events rail surfaces
 * free programmes. Vocabulary lives in `_price-base.ts` so the audit
 * verifier shares it.
 */
function isFreeAdmission(text: string): boolean {
  return SHARED_FREE_ADMISSION_RE.test(text);
}

export function extractEsplanadePrice(html: string): Price | null {
  if (!html) return null;

  // 1. JSON-LD offers — most trustworthy when present.
  const ld = fromJsonLd(html);
  if (ld) return ld;

  const text = stripTags(html);
  if (!text) return null;

  // 2. Multi-tier Price table — canonical Esplanade layout.
  const table = fromPriceTable(text);
  if (table) return table;

  // 3. "Tickets from $X" prose fallback.
  const fromProse = fromTicketsFrom(text);
  if (fromProse) return fromProse;

  // 4. Free admission marker (only when no paid signal matched above).
  if (isFreeAdmission(text)) {
    return { min: 0, max: 0, currency: "SGD", isFree: true };
  }

  return null;
}
