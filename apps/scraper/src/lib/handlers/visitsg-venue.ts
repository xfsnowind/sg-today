/**
 * The venue pages that visitsg cards link to: which sites we read, and the dates
 * and price a page gives for its event.
 */
import type { EventInsert } from "@sg-today/types";
import { looksLikePlaceholderInstant } from "../jsonld/jsonld-event-safe.js";
import { extractEventJsonLd } from "../jsonld/jsonld-extractor.js";
import { AMOUNT, asNumber, MAX_REASONABLE_PRICE, toNumber } from "./_price-base.js";
import { parseEsplanadeDate } from "./esplanade-event.js";

type VenueId =
  | "esplanade"
  | "gbtb"
  | "natgallery"
  | "sentosa"
  | "kempinski"
  | "malayheritage"
  | "mandai"
  | "stb"
  | "eventbrite"
  | "sistic"
  | "nhb"
  | "sam"
  | "biglive"
  | "lamc"
  | "minecraftexperience"
  | "scienceedu"
  | "portalsexperience"
  | "ruanatworkz";

const VENUE_PATTERNS: Array<{ id: VenueId; re: RegExp }> = [
  { id: "esplanade", re: /^https?:\/\/(www\.)?esplanade\.com\//i },
  { id: "gbtb", re: /^https?:\/\/(www\.)?gardensbythebay\.com\.sg\//i },
  { id: "natgallery", re: /^https?:\/\/(www\.)?nationalgallery\.sg\//i },
  { id: "sentosa", re: /^https?:\/\/(www\.)?sentosa\.com\.sg\//i },
  { id: "kempinski", re: /^https?:\/\/(www\.)?kempinski\.com\//i },
  { id: "malayheritage", re: /^https?:\/\/(www\.)?malayheritage\.gov\.sg\//i },
  { id: "mandai", re: /^https?:\/\/(www\.)?mandai\.com\//i },
  { id: "stb", re: /^https?:\/\/(www\.)?stb\.gov\.sg\//i },
  // Both eventbrite.sg and sistic.com.sg expose schema.org Event JSON-LD with
  // explicit ISO startDate (parseIsoDate handles them via the default branch
  // in readVenuePage — no per-venue parser needed). Adding them here
  // unblocks visitsg events whose ctaUrl is a ticket page on either platform:
  // STB's list-API gives a date-only event_start_date, the venue page has the
  // real time. Without enrichment those rows store midnight UTC and the audit
  // flags them as wrong_time even though the visitsg scraper "did its job".
  { id: "eventbrite", re: /^https?:\/\/(www\.)?eventbrite\.(sg|com)\//i },
  { id: "sistic", re: /^https?:\/\/(www\.)?sistic\.com\.sg\//i },
  // NHB venues (Asian Civilisations Museum, Peranakan Museum, etc.) — pages
  // often expose ISO Event JSON-LD AND tier-anchored body prices like
  // "$12 for Singaporeans / $25 for Foreign Residents". Without this entry,
  // visitsg events with NHB ctaUrl skipped enrichment entirely; the audit's
  // 2026-05-03 run found visitsg `price_missing` for Let's Play (acm),
  // Peacock Power (peranakanmuseum), and Garden of Senses (acm).
  { id: "nhb", re: /^https?:\/\/(www\.)?nhb\.gov\.sg\//i },
  // P1d (2026-06-21 audit) — third-party ticket / promoter / venue pages that
  // visitsg's editorial team links out to. These domains ship the canonical
  // SGD ticket price either in JSON-LD offers (biglive EventSeries with a
  // Singapore subEvent) or in body prose (SAM "Singapore Citizens & PRs: $X
  // | Tourists: $Y" / LAMC "Standard: S$X" / Minecraft "Price: From $X for
  // adult" / ScienceCentre / PortalsExperience / RuanatWorkz). The visitsg
  // STB API doesn't carry price reliably; without these patterns the rows
  // stored `price_min = null` and the audit flagged `price_missing`.
  { id: "sam", re: /^https?:\/\/(www\.)?singaporeartmuseum\.sg\//i },
  { id: "biglive", re: /^https?:\/\/(www\.)?bigliveco\.com\//i },
  { id: "lamc", re: /^https?:\/\/(www\.)?lamcpresents\.com\//i },
  { id: "minecraftexperience", re: /^https?:\/\/(www\.)?minecraftexperience\.com\//i },
  { id: "scienceedu", re: /^https?:\/\/(www\.)?science\.edu\.sg\//i },
  { id: "portalsexperience", re: /^https?:\/\/(www\.)?portals-experience\.sg\//i },
  { id: "ruanatworkz", re: /^https?:\/\/(www\.)?ruanatworkz\.com\//i },
];

export function venueOf(url: string): VenueId | null {
  for (const { id, re } of VENUE_PATTERNS) {
    if (re.test(url)) return id;
  }
  return null;
}

const SANITY_MIN_YEAR = 2020;

/**
 * Coerce a JSON-LD ISO datetime (e.g. "2026-05-03T19:30:00+08:00") to the
 * scraper's standard ISO output. Returns null when the value is missing or
 * obviously invalid (unparseable / before SANITY_MIN_YEAR).
 */
function parseIsoDate(raw: string | null | undefined): string | null {
  if (!raw || typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const ts = Date.parse(trimmed);
  if (!Number.isFinite(ts)) return null;
  const year = new Date(ts).getUTCFullYear();
  if (year < SANITY_MIN_YEAR) return null;
  return trimmed;
}

/** The stored end is not after `start`, comparing instants whatever their offset. */
function endsBefore(end: string | null | undefined, start: string): boolean {
  if (!end) return false;
  const [stored, fresh] = [Date.parse(end), Date.parse(start)];
  return Number.isFinite(stored) && Number.isFinite(fresh) && stored <= fresh;
}

interface NormalisedOffer {
  price?: number;
  highPrice?: number;
  lowPrice?: number;
  priceCurrency?: string;
}

/**
 * Lift numeric price + currency from schema.org `offers`. Accepts a single
 * Offer object, an AggregateOffer (`lowPrice`/`highPrice`), or an array of
 * Offer entries. Free-text price strings ("Free", "TBA") are rejected.
 */
function extractOfferPrice(offers: unknown): {
  price_min: number;
  price_max: number;
  currency: string;
} | null {
  if (!offers) return null;

  const items: NormalisedOffer[] = Array.isArray(offers)
    ? (offers as NormalisedOffer[])
    : [offers as NormalisedOffer];

  const numbers: number[] = [];
  let currency: string | undefined;

  for (const o of items) {
    if (!o || typeof o !== "object") continue;
    const cur = typeof o.priceCurrency === "string" ? o.priceCurrency : undefined;
    if (cur && !currency) currency = cur;

    for (const key of ["price", "lowPrice", "highPrice"] as const) {
      const v = o[key];
      const n = asNumber(v);
      if (n !== null && n >= 0 && n <= MAX_REASONABLE_PRICE) numbers.push(n);
    }
  }

  if (numbers.length === 0) return null;
  return {
    price_min: Math.min(...numbers),
    price_max: Math.max(...numbers),
    currency: currency ?? "SGD",
  };
}

/**
 * P1d — biglive.com style pages ship a top-level `@type: EventSeries` with a
 * `subEvent[]` array of per-city DanceEvent objects. `extractEventJsonLd`
 * doesn't descend into EventSeries (and shouldn't — keeping that helper
 * conservative protects every other consumer). For visitsg / STB, we want
 * the SINGAPORE leg, so pick the subEvent whose `location.address`
 * mentions Singapore. Returns an Event-shaped object when found, else null.
 */
function extractSingaporeSubEvent(
  html: string,
): { startDate?: string; endDate?: string; offers?: unknown; "@type": string } | null {
  if (!html) return null;
  const blocks: string[] = [];
  const scriptRe = /<script\b[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;
  let m: RegExpExecArray | null;
  while ((m = scriptRe.exec(html)) !== null) {
    const body = m[1].trim();
    if (body) blocks.push(body);
  }

  function locationMentionsSingapore(loc: unknown): boolean {
    if (!loc || typeof loc !== "object") return false;
    const obj = loc as Record<string, unknown>;
    const addr = obj.address;
    if (addr && typeof addr === "object") {
      const a = addr as Record<string, unknown>;
      const fields = [a.addressLocality, a.addressCountry, a.addressRegion, a.streetAddress];
      for (const f of fields) {
        if (typeof f === "string" && /\bsingapore\b/i.test(f)) return true;
      }
    }
    if (typeof obj.name === "string" && /\bsingapore\b/i.test(obj.name)) return true;
    return false;
  }

  function walk(node: unknown): ReturnType<typeof extractSingaporeSubEvent> {
    if (!node || typeof node !== "object") return null;
    if (Array.isArray(node)) {
      for (const child of node) {
        const found = walk(child);
        if (found) return found;
      }
      return null;
    }
    const obj = node as Record<string, unknown>;
    const subEvents = obj.subEvent;
    if (Array.isArray(subEvents)) {
      for (const sub of subEvents) {
        if (sub && typeof sub === "object") {
          const s = sub as Record<string, unknown>;
          if (locationMentionsSingapore(s.location)) {
            // Roadmap I2 (2026-06-21): strip placeholder sentinels
            // (0001-01-01 / 2099+ / midnight-far-future) before they reach
            // parseIsoDate downstream.
            const rawStart = typeof s.startDate === "string" ? s.startDate : undefined;
            const rawEnd = typeof s.endDate === "string" ? s.endDate : undefined;
            return {
              "@type": typeof s["@type"] === "string" ? (s["@type"] as string) : "Event",
              startDate: rawStart && !looksLikePlaceholderInstant(rawStart) ? rawStart : undefined,
              endDate: rawEnd && !looksLikePlaceholderInstant(rawEnd) ? rawEnd : undefined,
              offers: s.offers,
            };
          }
        }
      }
    }
    if (Array.isArray(obj["@graph"])) {
      const found = walk(obj["@graph"]);
      if (found) return found;
    }
    return null;
  }

  for (const body of blocks) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(body);
    } catch {
      continue;
    }
    const found = walk(parsed);
    if (found) return found;
  }
  return null;
}

/**
 * Body-text price fallback for venue pages whose JSON-LD omits offers.
 *
 * Follows the patterns of the audit's `observeGenericHtml`
 * (`lib/audit/price-verify.ts`), so a scraper enrichment reads a page much as
 * the verifier does:
 *   1. `<meta property|name="product:price:amount" content="X">`
 *   2. Tier-anchored prose: `$12 for Singaporeans` / `$25 for Foreign` /
 *      `$X per participant` / `Tickets from $X`
 *   3. Single anchor: `S$12.00` / `From SGD 50` / "Free admission"
 *
 * Skips fee-noise phrases (`minimum spending of $50`) the same way
 * `PRICE_NOISE_PHRASES_RE` does there. "$5 off" as a discount is the
 * scraper's own reading, so the audit can differ on a page (#449). ADD-only —
 * appended after the existing JSON-LD `offers` extraction; never overrides a
 * JSON-LD price.
 */
interface ExtractedPrice {
  price_min: number;
  price_max: number;
  currency: string;
}

const NOISE_PHRASES_RE =
  /minimum\s+spending|min(?:imum)?\s+order|gift\s+card|(?:from|over|above|under|below)\s+\$\d|\bUS\$|usd\s*\$|s\$\d{4,}/i;

/**
 * What follows the amount in "$5 off", "$5 off your ticket". A closed list:
 * "$20 off peak", "$15 off Broadway" and "$30 off the menu" are prices.
 */
const DISCOUNT_RE =
  /^[\s-]*off(?=\s*(?:$|[.;!)*]|(?:your|with|when|if|for|on|each|every|all|any|per|tickets?|admission|appl(?:y|ies))\b))/i;

// P1d — concert/event promoter pages frequently advertise "Priority Entry
// Add-On: S$30", "Meet & Greet Add-On: S$150", "early-bird add-on", etc.
// These are extras layered on top of a Standard ticket and must NOT be
// treated as primary prices. Used to skip windows around `LABEL: $X` matches.
const ADDON_PHRASES_RE = /\badd[-\s]?on\b|\bupgrade\b|\bmerchandise\b|\bmerch\b/i;

const META_PRICE_RE = new RegExp(
  String.raw`<meta\s+(?:property|name)=["']product:price:amount["']\s+content=["'](${AMOUNT})["']`,
  "i",
);

const META_CURRENCY_RE =
  /<meta\s+(?:property|name)=["']product:price:currency["']\s+content=["']([A-Z]{3})["']/i;

const TIER_PRICE_RE = new RegExp(
  String.raw`(?:S\$|\$)\s*(${AMOUNT})\s*(?:for|per|/\s*)\s*(?:Singaporean|Permanent\s+Resident|PR\b|Foreign|Tourist|Local|Citizen|adult|child|participant|pax|person|head|ticket|group)`,
  "gi",
);

// P1d — mirror of TIER_PRICE_RE but with LABEL BEFORE the price. Captures
// patterns like "Singapore Citizens & PRs: $15", "Tourists and Foreign
// Residents: $20", "Standard: S$158", "Adult: $30", "Child: $20". The label
// list is intentionally tight — adding bare words like "Price" would invite
// false positives from "Price: TBA" / "Price varies" / "Price list".
//
// `\b` anchors prevent prefix-matches: "Pri" inside "Priority" must NOT match
// "PRs?". Add-on windows ("Priority Entry Add-On: S$30") are filtered
// downstream by checking ADDON_PHRASES_RE against the match window.
const LABEL_PRICE_RE = new RegExp(
  String.raw`\b(?:Singaporeans?|Permanent\s+Residents?|PRs?|Foreigners?|Tourists?|Locals?|Citizens?|Standard|Adults?|Childrens?|Child|Members?|Concession|Students?|Seniors?)\b[^.\n:|]*:\s*(?:S\$|SGD\s*|\$)\s*(${AMOUNT})`,
  "gi",
);

/** Not global: `.exec()` on a global regex reads the next page from `lastIndex`. */
const FROM_PRICE_RE = new RegExp(
  String.raw`(?:Tickets\s+from|From)\s+(?:S\$|SGD\s*|\$)\s*(${AMOUNT})`,
  "i",
);

const SOLO_PRICE_RE = new RegExp(String.raw`(?:S\$|SGD\s*|\$)\s*(${AMOUNT})`, "g");

const FREE_ADMISSION_RE =
  /\b(?:free\s+(?:admission|entry|event)|complimentary|no\s+admission\s+fee)\b/i;

/**
 * A script that holds code, so not prose: SISTIC's Next.js flight payload names
 * its rows "$1" and "$17", which `SOLO_PRICE_RE` read as SGD 1-17 (#345). JSON
 * data scripts stay: Sentosa's recorded page has no text outside its
 * `__JSS_STATE__`, so a Sentosa price is in there. That is why this is not
 * `kallang-detail.ts`'s `detailToText`, which drops every script.
 */
const CODE_SCRIPT_RE =
  /<script\b(?![^>]*\btype\s*=\s*["']?application\/(?:[\w.-]+\+)?json\b)[^>]*>[\s\S]*?<\/script>/gi;

function extractBodyPrice(html: string): ExtractedPrice | null {
  if (!html) return null;
  // Strip noise first so it can't poison `SOLO_PRICE_RE`.
  const text = html
    .replace(CODE_SCRIPT_RE, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ");
  const isDiscount = (m: RegExpExecArray) => {
    const end = m.index + m[0].length;
    return DISCOUNT_RE.test(text.slice(end, end + 30));
  };

  // 1. og:price meta tags
  const meta = META_PRICE_RE.exec(html);
  if (meta) {
    const n = toNumber(meta[1]);
    if (Number.isFinite(n) && n > 0) {
      const cur = META_CURRENCY_RE.exec(html)?.[1] ?? "SGD";
      return { price_min: n, price_max: n, currency: cur };
    }
  }

  // 2. Tier-anchored: "$12 for Singaporeans", "$25 for Foreign Residents",
  //    "$30 per participant", AND label-before: "Singaporeans: $15",
  //    "Standard: S$158", "Tourists: $20".
  //
  // Both directions feed the same pool; the resulting min/max envelopes every
  // tier we found. Add-on windows ("Priority Entry Add-On: S$30") are
  // filtered out — they're add-ons layered on top of the base ticket, not a
  // distinct tier.
  const tierAmounts: number[] = [];
  for (const m of text.matchAll(TIER_PRICE_RE)) {
    const n = toNumber(m[1]);
    if (Number.isFinite(n) && n > 0 && n < 10000) tierAmounts.push(n);
  }
  for (const m of text.matchAll(LABEL_PRICE_RE)) {
    // Only check the matched label-and-price span itself for add-on noise
    // (e.g. "Priority Entry Add-On: S$30"). Widening to ±60 chars would also
    // strike out legitimate "Standard: S$158" when an unrelated add-on
    // sentence sits in the same paragraph.
    if (ADDON_PHRASES_RE.test(m[0]) || isDiscount(m)) continue;
    const n = toNumber(m[1]);
    if (Number.isFinite(n) && n > 0 && n < 10000) tierAmounts.push(n);
  }
  if (tierAmounts.length > 0) {
    return {
      price_min: Math.min(...tierAmounts),
      price_max: Math.max(...tierAmounts),
      currency: "SGD",
    };
  }

  // 3. "Tickets from $48"
  const from = FROM_PRICE_RE.exec(text);
  if (from && !isDiscount(from)) {
    const n = toNumber(from[1]);
    if (Number.isFinite(n) && n > 0) {
      return { price_min: n, price_max: n, currency: "SGD" };
    }
  }

  // 4. Free admission marker. It does not read who enters free, so a page that
  //    lets only children in free is 0 too (#449). Every rule that tried to read
  //    it turned free events into paid ones on the next wording (PR #457).
  if (FREE_ADMISSION_RE.test(text)) {
    return { price_min: 0, price_max: 0, currency: "SGD" };
  }

  // 5. Solo `$X` anywhere in text — only when the surrounding ±60 chars don't
  //    contain a noise phrase. Conservative on purpose: prefer
  //    `permanently_unverifiable` over a wrong number.
  const soloAmounts: number[] = [];
  for (const m of text.matchAll(SOLO_PRICE_RE)) {
    const start = Math.max(0, (m.index ?? 0) - 60);
    const end = Math.min(text.length, (m.index ?? 0) + 60);
    const window = text.slice(start, end);
    if (NOISE_PHRASES_RE.test(window) || isDiscount(m)) continue;
    const n = toNumber(m[1]);
    if (Number.isFinite(n) && n > 0 && n < 10000) soloAmounts.push(n);
  }
  if (soloAmounts.length > 0) {
    return {
      price_min: Math.min(...soloAmounts),
      price_max: Math.max(...soloAmounts),
      currency: "SGD",
    };
  }

  return null;
}

/** What a venue page says about its event; null for what it does not say. */
export interface VenuePatch {
  start_time: string | null;
  end_time: string | null;
  price: ExtractedPrice | null;
}

/**
 * The dates and the price a venue page gives for its event.
 *
 * Esplanade pages use a US-format date string and need parseEsplanadeDate;
 * every other supported venue exposes ISO dates with explicit timezone, so
 * we use them as-is. `title` names the event in the digest when its page gives
 * a day that does not exist.
 */
export function readVenuePage(html: string, venue: VenueId, title: string): VenuePatch {
  // P1d — try the direct Event first, then fall back to EventSeries →
  // Singapore subEvent for pages like bigliveco.com that wrap each city's
  // run inside one EventSeries node.
  const ld =
    extractEventJsonLd(html) ??
    (extractSingaporeSubEvent(html) as ReturnType<typeof extractEventJsonLd>);

  // Roadmap I2 (2026-06-21): a placeholder sentinel (0001-01-01 / 2099+ /
  // midnight far in the future) is not a date, whether the page states the
  // event directly or inside an `EventSeries`. `looksLikePlaceholderInstant`
  // calls every non-ISO date a placeholder, and an Esplanade page writes
  // its dates in US format, so it is asked about ISO dates only.
  const real = (value: string | undefined) =>
    value && /^\d{4}-/.test(value) && looksLikePlaceholderInstant(value) ? undefined : value;
  const parseEsplanade = (raw?: string) =>
    parseEsplanadeDate(raw, { source: "visitsg", event: title });
  const parse = venue === "esplanade" ? parseEsplanade : parseIsoDate;

  return {
    start_time: parse(real(ld?.startDate)),
    end_time: parse(real(ld?.endDate)),
    // A page that leaves the offers out of its JSON-LD, or has no JSON-LD event
    // (LAMC / SAM / Minecraft), may still name its price in the body text.
    price: extractOfferPrice(ld?.offers) ?? extractBodyPrice(html),
  };
}

/**
 * Write what the venue page says onto the event: its dates replace the card's,
 * its price only fills an empty one. True when it wrote anything.
 */
export function applyVenuePatch(ev: EventInsert, patch: VenuePatch): boolean {
  const { start_time, end_time } = patch;
  const price = ev.price_min == null ? patch.price : null;

  if (start_time) ev.start_time = start_time;
  if (end_time) {
    ev.end_time = end_time;
  } else if (start_time && endsBefore(ev.end_time, start_time)) {
    // The card's end is UTC midnight of its date (08:00 SGT, #261): kept
    // next to the page's 21:00 start it ends the event before it begins.
    ev.end_time = null;
  }
  if (price) {
    ev.price_min = price.price_min;
    ev.price_max = price.price_max;
    ev.currency = price.currency;
    if (price.price_min > 0) ev.is_free = false;
  }
  return Boolean(start_time || end_time || price);
}
