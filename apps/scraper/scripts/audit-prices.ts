/**
 * Audit price accuracy for the SG Today event scrapers.
 *
 * For each active source (skipping `activesg` stub and `reddit` discussions),
 * sample 20 random upcoming events from the events table, fetch the source
 * URL, and compare DB price fields (price_min/price_max/currency/is_free)
 * against what the live page reports.
 *
 * Output: docs/audits/prices-<YYYY-MM-DD>.md
 *
 * Usage:
 *   pnpm tsx --env-file=../../.env apps/scraper/scripts/audit-prices.ts
 */

import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { writeFile, mkdir } from "node:fs/promises";
import { politeFetch } from "../src/lib/fetch.js";
import { supabase } from "../src/lib/supabase.js";
import { extractTicketBlock, parseTicketPrice } from "../src/lib/handlers/natgallery-ticket.js";

const TODAY = new Date().toISOString().slice(0, 10);
const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(SCRIPT_DIR, "..", "..", "..");
const OUT_DIR = resolve(REPO_ROOT, "docs/audits");
const OUT_PATH = resolve(OUT_DIR, `prices-${TODAY}.md`);

const SOURCES = [
  "esplanade",
  "eventbrite",
  "gbtb",
  "mandai",
  "meetup",
  "natgallery",
  "nlb",
  "nparks",
  "onepa",
  "sentosa",
  "sistic",
  "sportshub",
  "visitsg",
] as const;

type Source = (typeof SOURCES)[number];

const SAMPLE_SIZE = 20;
const FETCH_TIMEOUT_MS = 10_000;
const CONCURRENCY = 3;
const PRICE_TOLERANCE = 1; // SGD

// Tightened from earlier `\bfree!?\b` which over-matched "feel free",
// "free shipping", "free membership" — flipping concert pages with no
// real free signal to isFree=true. Also dropped "no\s+admission" and
// "complimentary" as bare alternatives because the Guns N' Roses page
// has them in the child policy ("No admission for infants in arms")
// and the VIP package ("Complimentary canapés"). The remaining
// alternatives all explicitly describe the event itself being
// free-to-attend, not isolated noun phrases. See 2026-06-21 P1a
// Guns N' Roses audit re-run row.
const FREE_KEYWORDS_RE =
  /\b(?:free\s+(?:admission|entry|event|of\s+charge|to\s+attend)|complimentary\s+(?:admission|entry)|admission\s+is\s+free|no\s+charge|FOC)\b/i;
const DOLLAR_RE = /\$\s*(\d+(?:\.\d+)?)/g;
// Phrases where a $ amount is NOT an event price — used by extractGenericFromHtml
// to scrub footer/menu noise like "minimum spending of $50".
const PRICE_NOISE_PHRASES_RE =
  /minimum\s+spending|min(?:imum)?\s+order|gift\s+card|(?:from|over|above|under|below)\s+\$\d|prize\s+pool|prize\s+purse|US\$|usd\s*\$|s\$\d{4,}/i;
// Fee-context phrases that precede a `$N` amount and indicate it's a
// deposit / booking / refund / service fee — NOT a ticket price.
// Mirrors `SKIP_CONTEXT_RE` in apps/scraper/src/lib/handlers/sportshub-price.ts
// so the audit verifier doesn't pick up the Stadium's boilerplate
// "non-refundable fee of S$10 per item" (or the LiveNation `$8 booking
// fee` tier-explanation list) as the event price.
const FEE_CONTEXT_RE =
  /(non[- ]?refundable|refundable|deposit|service\s+(?:charge|fee)|admin(?:istration)?\s+fee|booking\s+fee|processing\s+fee|handling\s+fee|cancellation\s+fee|fee\s+of)/i;

function hasFeeContextBefore(text: string, index: number): boolean {
  const start = Math.max(0, index - 40);
  let window = text.slice(start, index);
  // Stop at the nearest sentence-ending punctuation so that
  // "A service fee of S$5 may apply. Price S$50" does NOT treat
  // "service fee" (in the preceding sentence) as context for "S$50".
  const lastBoundary = Math.max(window.lastIndexOf(". "), window.lastIndexOf("! "));
  if (lastBoundary >= 0) window = window.slice(lastBoundary + 2);
  return FEE_CONTEXT_RE.test(window);
}

export interface EventRow {
  id: string;
  source: Source;
  source_id: string | null;
  title: string;
  source_url: string | null;
  ticket_url: string | null;
  price_min: number | null;
  price_max: number | null;
  currency: string | null;
  is_free: boolean | null;
  description: string | null;
}

export interface Observed {
  priceMin: number | null;
  priceMax: number | null;
  currency: string | null;
  isFree: boolean | null;
  notes: string;
}

type Verdict = "MATCH" | "DB_MISSING" | "DB_WRONG" | "IS_FREE_MISMATCH" | "UNKNOWN";

interface Result {
  event: EventRow;
  observed: Observed | null;
  verdict: Verdict;
  fetchedUrl: string | null;
  error?: string;
}

interface SourceSummary {
  source: Source;
  total: number;
  match: number;
  dbMissing: number;
  dbWrong: number;
  isFreeMismatch: number;
  unknown: number;
}

// ---------- DB sampling ----------

async function sampleEvents(source: Source): Promise<EventRow[]> {
  // Use the postgres random() ordering via RPC-free call: Supabase JS doesn't
  // support raw ORDER BY random(); we approximate by fetching the upcoming
  // event window and shuffling client-side. Ample window size (200) gives a
  // fair random sample.
  const { data, error } = await supabase
    .from("events")
    .select(
      "id, source, source_id, title, source_url, ticket_url, price_min, price_max, currency, is_free, description",
    )
    .eq("source", source)
    .eq("status", "active")
    .not("source_url", "is", null)
    .gte("start_time", new Date().toISOString())
    .order("start_time", { ascending: true })
    .limit(200);

  if (error) {
    console.error(`[sample] ${source} error:`, error.message);
    return [];
  }
  if (!data || data.length === 0) return [];

  const rows = data as unknown as EventRow[];
  // Fisher-Yates shuffle
  for (let i = rows.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [rows[i], rows[j]] = [rows[j], rows[i]];
  }
  return rows.slice(0, SAMPLE_SIZE);
}

// ---------- Fetch helpers ----------

const responseCache = new Map<string, string | null>();

async function fetchTextWithTimeout(url: string): Promise<string | null> {
  if (responseCache.has(url)) return responseCache.get(url)!;
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), FETCH_TIMEOUT_MS);
  try {
    const res = await politeFetch(url, { acceptHtml: true, signal: ac.signal });
    if (!res.ok) {
      responseCache.set(url, null);
      return null;
    }
    const text = await res.text();
    responseCache.set(url, text);
    return text;
  } catch {
    responseCache.set(url, null);
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function fetchJsonWithTimeout(
  url: string,
  headers: Record<string, string> = {},
): Promise<unknown | null> {
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), FETCH_TIMEOUT_MS);
  try {
    const res = await politeFetch(url, {
      acceptJson: true,
      headers,
      signal: ac.signal,
    });
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

// ---------- HTML utilities ----------

function stripHtml(html: string): string {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&#x27;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/\s+/g, " ")
    .trim();
}

export function findJsonLdOffers(
  html: string,
): { min: number | null; max: number | null; currency: string | null } | null {
  const blocks = Array.from(
    html.matchAll(/<script[^>]+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi),
  );
  for (const [, raw] of blocks) {
    try {
      const json = JSON.parse(raw.trim());
      const arr = Array.isArray(json) ? json : [json];
      for (const node of arr) {
        const found = scanOffersNode(node);
        if (found) return found;
      }
    } catch {
      // ignore malformed json-ld
    }
  }
  return null;
}

function scanOffersNode(
  node: unknown,
): { min: number | null; max: number | null; currency: string | null } | null {
  if (!node || typeof node !== "object") return null;
  const obj = node as Record<string, unknown>;
  const offers = obj.offers;
  if (offers) {
    const list = Array.isArray(offers) ? offers : [offers];
    const prices: number[] = [];
    let currency: string | null = null;
    for (const o of list) {
      if (!o || typeof o !== "object") continue;
      const off = o as Record<string, unknown>;
      const p = off.price ?? off.lowPrice ?? off.highPrice;
      const lo = off.lowPrice;
      const hi = off.highPrice;
      const c = (typeof off.priceCurrency === "string" ? off.priceCurrency : null) ?? null;
      if (c) currency = c;
      for (const v of [p, lo, hi]) {
        if (v == null) continue;
        const n = typeof v === "number" ? v : Number.parseFloat(String(v));
        if (Number.isFinite(n)) prices.push(n);
      }
    }
    if (prices.length > 0) {
      return {
        min: Math.min(...prices),
        max: Math.max(...prices),
        currency: currency ?? "SGD",
      };
    }
  }
  // Recurse into common nested keys
  for (const key of ["@graph", "mainEntity", "subEvent"]) {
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

function extractDollarsFromText(text: string): number[] {
  const out: number[] = [];
  for (const m of text.matchAll(DOLLAR_RE)) {
    // Skip "$N" amounts immediately preceded by deposit/booking-fee
    // context so the body-fallback path mirrors the context-priced
    // loop's filter. See 2026-06-21 P1a sportshub re-run.
    if (m.index !== undefined && hasFeeContextBefore(text, m.index)) continue;
    const n = Number.parseFloat(m[1]);
    if (Number.isFinite(n) && n >= 0 && n <= 5000) out.push(n);
  }
  return out;
}

function summariseDollars(text: string, maxLen = 120): string {
  // Pull a small slice of the page text around the first $ sign for the notes column.
  const idx = text.search(/\$\s*\d/);
  if (idx === -1) return "";
  const start = Math.max(0, idx - 30);
  const end = Math.min(text.length, idx + 90);
  const slice = text.slice(start, end).replace(/\s+/g, " ").trim();
  return slice.length > maxLen ? slice.slice(0, maxLen) + "…" : slice;
}

function detectFreeSignal(text: string): boolean {
  return FREE_KEYWORDS_RE.test(text);
}

// ---------- Per-source extractors ----------

export async function extractEventbrite(event: EventRow): Promise<Observed | null> {
  const apiKey = process.env.EVENTBRITE_API_KEY;
  if (apiKey && event.source_id) {
    // Prefer /events/{id}?expand=ticket_classes,ticket_availability.
    // ticket_classes[].cost.value is the user-visible cost in cents — what
    // the scraper now stores (see apps/scraper/src/sources/eventbrite.ts).
    // ticket_availability.{min,max}imum_ticket_price is fee-inclusive (cost
    // + EB service fee ~5-10%) and is kept ONLY as a fallback when
    // ticket_classes is empty or absent. See docs/audits/event/
    // 2026-06-21-price-fix-plan.md P0a.
    const apiUrl = `https://www.eventbriteapi.com/v3/events/${encodeURIComponent(
      event.source_id,
    )}/?expand=ticket_classes,ticket_availability`;
    const data = (await fetchJsonWithTimeout(apiUrl, {
      Authorization: `Bearer ${apiKey}`,
    })) as {
      is_free?: boolean;
      ticket_classes?: Array<{
        donation?: boolean;
        hidden?: boolean;
        cost?: { value?: number; currency?: string };
      }>;
      ticket_availability?: {
        minimum_ticket_price?: { value?: number; currency?: string };
        maximum_ticket_price?: { value?: number; currency?: string };
      };
    } | null;
    if (data) {
      const apiIsFree = data.is_free === true;
      const classes = data.ticket_classes ?? [];
      // Filter: donation tickets (free / pay-what-you-want), hidden tickets
      // (admin-only), zero-cost RSVP rows. For a genuinely free event the
      // entire array is donation/zero-cost.
      const paid = classes.filter((tc) => !tc.donation && !tc.hidden && (tc.cost?.value ?? 0) > 0);

      if (paid.length > 0) {
        const cents = paid.map((tc) => tc.cost!.value as number);
        const minN = Math.min(...cents) / 100;
        const maxN = Math.max(...cents) / 100;
        const cur = paid[0].cost?.currency ?? "SGD";
        return {
          priceMin: minN,
          priceMax: maxN,
          currency: cur,
          isFree: false,
          notes: `EB ticket_classes: ${paid.length} paid tier(s), min=${minN} max=${maxN} cur=${cur}`,
        };
      }

      // No paid tickets — could be free, donation-only, or all-hidden.
      // Trust the top-level is_free flag; audit-side classify() will agree
      // when DB matches.
      if (apiIsFree || classes.length > 0) {
        return {
          priceMin: 0,
          priceMax: 0,
          currency: "SGD",
          isFree: true,
          notes: `EB ticket_classes: ${classes.length} class(es), all donation/hidden/zero — free`,
        };
      }

      // No usable ticket_classes data. Fall back to ticket_availability —
      // these are fee-inclusive numbers (cost + EB service fee), so flag
      // the caveat in `notes` for audit reviewers.
      const ta = data.ticket_availability;
      const taMin = ta?.minimum_ticket_price?.value;
      const taMax = ta?.maximum_ticket_price?.value;
      if (taMin != null) {
        const minN = taMin / 100;
        const maxN = taMax != null ? taMax / 100 : minN;
        const cur =
          ta?.minimum_ticket_price?.currency ?? ta?.maximum_ticket_price?.currency ?? "SGD";
        return {
          priceMin: minN,
          priceMax: maxN,
          currency: cur,
          isFree: minN === 0 && maxN === 0 ? true : false,
          notes: `EB ticket_availability: min=${minN} max=${maxN} cur=${cur} (fee-inclusive — ticket_classes unavailable)`,
        };
      }
    }
  }
  // HTML fallback via JSON-LD (unchanged — only fires when no API key).
  // Note: the page-level JSON-LD `offers` is also fee-inclusive on EB pages,
  // so this path is best-effort. Without an API key the audit can't get
  // the cost-only price; this fallback is preserved for parity with the
  // pre-API-key historical behaviour.
  if (!event.source_url) return null;
  const html = await fetchTextWithTimeout(event.source_url);
  if (!html) return null;
  const offers = findJsonLdOffers(html);
  if (offers) {
    return {
      priceMin: offers.min,
      priceMax: offers.max,
      currency: offers.currency ?? "SGD",
      isFree: offers.min === 0 && offers.max === 0 ? true : null,
      notes: `JSON-LD offers ${offers.min ?? "?"}–${offers.max ?? "?"} ${offers.currency ?? ""} (fee-inclusive — no API key)`,
    };
  }
  return extractGenericFromHtml(html);
}

export async function extractMeetup(event: EventRow): Promise<Observed | null> {
  if (!event.source_url) return null;
  const html = await fetchTextWithTimeout(event.source_url);
  if (!html) return null;
  // JSON-LD first
  const offers = findJsonLdOffers(html);
  if (offers) {
    return {
      priceMin: offers.min,
      priceMax: offers.max,
      currency: offers.currency ?? "SGD",
      isFree: (offers.min === 0 && offers.max === 0) || offers.min === null ? true : null,
      notes: `JSON-LD offers ${offers.min ?? "?"}–${offers.max ?? "?"} ${offers.currency ?? ""}`,
    };
  }
  // feeSettings block: "feeSettings":{"amount":"5","currency":"SGD","accepts":"PAYPAL"...}
  const feeMatch =
    /"feeSettings"\s*:\s*\{[^}]*"amount"\s*:\s*"?(\d+(?:\.\d+)?)"?[^}]*"currency"\s*:\s*"([A-Z]{3})"/i.exec(
      html,
    );
  if (feeMatch) {
    const amount = Number.parseFloat(feeMatch[1]);
    return {
      priceMin: amount,
      priceMax: amount,
      currency: feeMatch[2],
      isFree: amount === 0,
      notes: `feeSettings ${amount} ${feeMatch[2]}`,
    };
  }
  return extractGenericFromHtml(html);
}

export async function extractSistic(event: EventRow): Promise<Observed | null> {
  if (!event.source_url) return null;
  const html = await fetchTextWithTimeout(event.source_url);
  if (!html) return null;
  const priceMeta =
    /<meta\s+property=["']product:price:amount["']\s+content=["']([^"']+)["']/i.exec(html);
  const currencyMeta =
    /<meta\s+property=["']product:price:currency["']\s+content=["']([^"']+)["']/i.exec(html);
  if (priceMeta) {
    const n = Number.parseFloat(priceMeta[1]);
    if (Number.isFinite(n)) {
      return {
        priceMin: n,
        priceMax: n,
        currency: currencyMeta?.[1] ?? "SGD",
        isFree: n === 0,
        notes: `meta product:price:amount=${n}`,
      };
    }
  }
  const fromMatch = /From\s+SGD\s+(\d+(?:\.\d+)?)/i.exec(html);
  if (fromMatch) {
    const n = Number.parseFloat(fromMatch[1]);
    return {
      priceMin: n,
      priceMax: null,
      currency: "SGD",
      isFree: n === 0,
      notes: `"From SGD ${n}" string`,
    };
  }
  // Inline JSON in __NEXT_DATA__ / window.__INITIAL_STATE__: look for "minPrice", "lowPrice", "fromPrice"
  const inlineMatch =
    /"(?:minPrice|lowPrice|fromPrice|priceFrom|minimumPrice|price)"\s*:\s*"?(\d+(?:\.\d+)?)"?/i.exec(
      html,
    );
  if (inlineMatch) {
    const n = Number.parseFloat(inlineMatch[1]);
    if (Number.isFinite(n) && n > 0) {
      return {
        priceMin: n,
        priceMax: n,
        currency: "SGD",
        isFree: false,
        notes: `inline JSON price=${n}`,
      };
    }
  }
  return extractGenericFromHtml(html);
}

export async function extractNatGallery(event: EventRow): Promise<Observed | null> {
  if (!event.source_url) return null;
  const html = await fetchTextWithTimeout(event.source_url);
  if (!html) return null;
  const block = extractTicketBlock(html);
  if (block) {
    const lower = block.toLowerCase();
    const isFree = /\bfree\b|complimentary|no charge/.test(lower) && !/\$/.test(block);
    const parsed = parseTicketPrice(block);
    if (parsed) {
      return {
        priceMin: parsed.min,
        priceMax: parsed.max,
        currency: parsed.currency,
        isFree: parsed.min === 0,
        notes: `Ticket block: ${block.slice(0, 90)}`,
      };
    }
    if (isFree) {
      return {
        priceMin: 0,
        priceMax: 0,
        currency: "SGD",
        isFree: true,
        notes: `Ticket block: ${block.slice(0, 90)}`,
      };
    }
  }
  return extractGenericFromHtml(html);
}

export async function extractGeneric(event: EventRow): Promise<Observed | null> {
  if (!event.source_url) return null;
  const html = await fetchTextWithTimeout(event.source_url);
  if (!html) return null;
  return extractGenericFromHtml(html);
}

export async function extractNparks(event: EventRow): Promise<Observed | null> {
  if (!event.source_url) return null;
  const html = await fetchTextWithTimeout(event.source_url);
  if (!html) return null;
  // The hero "cost" pill: <div class="event-card-type-cost"><p>... <span>$XX</span></p></div>
  // or <span>Free</span>. There can be many instances on the page (sidebar
  // cross-promo); the FIRST occurrence is the current event's own pill.
  const match = /<div[^>]*event-card-type-cost[^>]*>([\s\S]*?)<\/div>/i.exec(html);
  if (match) {
    const text = match[1]
      .replace(/<[^>]+>/g, " ")
      .replace(/\s+/g, " ")
      .trim();
    if (/\bfree\b/i.test(text) && !/\$/.test(text)) {
      return {
        priceMin: 0,
        priceMax: 0,
        currency: "SGD",
        isFree: true,
        notes: `event-card-type-cost: ${text.slice(0, 80)}`,
      };
    }
    const dollar = Array.from(text.matchAll(/\$\s*(\d+(?:\.\d+)?)/g)).map((m) =>
      Number.parseFloat(m[1]),
    );
    if (dollar.length > 0) {
      return {
        priceMin: Math.min(...dollar),
        priceMax: Math.max(...dollar),
        currency: "SGD",
        isFree: false,
        notes: `event-card-type-cost: ${text.slice(0, 80)}`,
      };
    }
  }
  return extractGenericFromHtml(html);
}

export function extractGenericFromHtml(html: string): Observed | null {
  // Try JSON-LD offers first (cheap win for any schema.org-tagged page)
  const offers = findJsonLdOffers(html);
  if (offers && (offers.min != null || offers.max != null)) {
    return {
      priceMin: offers.min,
      priceMax: offers.max,
      currency: offers.currency ?? "SGD",
      isFree: offers.min === 0 && offers.max === 0,
      notes: `JSON-LD offers ${offers.min ?? "?"}–${offers.max ?? "?"} ${offers.currency ?? ""}`,
    };
  }

  // Try meta property tags first — many CMS-driven pages expose product:price.
  const priceMetaMatch =
    /<meta\s+(?:property|name)=["'](?:product:price:amount|og:price:amount)["']\s+content=["']([^"']+)["']/i.exec(
      html,
    );
  if (priceMetaMatch) {
    const n = Number.parseFloat(priceMetaMatch[1]);
    if (Number.isFinite(n)) {
      return {
        priceMin: n,
        priceMax: n,
        currency: "SGD",
        isFree: n === 0,
        notes: `meta product:price:amount=${n}`,
      };
    }
  }

  const text = stripHtml(html);

  // Look for price expressed with explicit currency context (S$, SGD, "Price",
  // "Fee", "Tickets") — these are far more reliable than bare $ signs which
  // often live in footer copy ("minimum spending of $50").
  //
  // A `hasFeeContextBefore` guard (see 2026-06-21 P1a sportshub re-run)
  // skips hits whose 40-char left window indicates a fee/deposit
  // context, so "non-refundable fee of S$10 per item" no longer
  // pollutes the min for thekallang.com.sg pages.
  const contextHits: number[] = [];
  for (const m of text.matchAll(
    /(?:S\$|SGD\s*\$?|\bPrice\b\s*[:-]?\s*S?\$?|\bFee\b\s*[:-]?\s*S?\$?|\bTickets?\b\s*[:-]?\s*\$?\s*from\s*S?\$?|\bFrom\b\s*S?\$\s*|\bAdmission\s*[:-]?\s*S?\$?|\bCost\s*[:-]?\s*S?\$?)\s*(\d+(?:\.\d+)?)\s*(?:[-–—]\s*S?\$?\s*(\d+(?:\.\d+)?))?/gi,
  )) {
    if (m.index !== undefined && hasFeeContextBefore(text, m.index)) continue;
    const a = Number.parseFloat(m[1]);
    const b = m[2] != null ? Number.parseFloat(m[2]) : null;
    if (Number.isFinite(a) && a >= 1 && a <= 5000) contextHits.push(a);
    if (b != null && Number.isFinite(b) && b >= 1 && b <= 5000) contextHits.push(b);
  }

  if (contextHits.length > 0) {
    const min = Math.min(...contextHits);
    const max = Math.max(...contextHits);
    return {
      priceMin: min,
      priceMax: max,
      currency: "SGD",
      isFree: false,
      notes: `Context-priced: ${summariseDollars(text)}`,
    };
  }

  const dollars = extractDollarsFromText(text);
  const isFree = detectFreeSignal(text);
  const noisy = PRICE_NOISE_PHRASES_RE.test(text);

  if (dollars.length === 0 || noisy) {
    if (isFree) {
      return {
        priceMin: 0,
        priceMax: 0,
        currency: "SGD",
        isFree: true,
        notes: noisy
          ? "Free signal; $ amounts present but only in noise phrases (footer/min-spend)"
          : "Free signal in body, no $ amount",
      };
    }
    return {
      priceMin: null,
      priceMax: null,
      currency: null,
      isFree: null,
      notes: noisy
        ? "No clear price context; only footer/min-spend $ amounts found"
        : "No $ amount and no free signal found",
    };
  }

  const min = Math.min(...dollars);
  const max = Math.max(...dollars);
  const slice = summariseDollars(text);
  return {
    priceMin: min,
    priceMax: max,
    currency: "SGD",
    isFree: min === 0 && max === 0,
    notes: `Body $ (no context match): ${slice}`,
  };
}

// ---------- Verdict logic ----------

function classify(event: EventRow, observed: Observed | null): Verdict {
  if (!observed) return "UNKNOWN";

  const dbHasPrice = event.price_min != null || event.price_max != null;
  const obsHasPrice = observed.priceMin != null || observed.priceMax != null;

  // Special case: DB says event is free, observed has no price signal at all.
  // For sources whose pages legitimately have no $ on the page (e.g. NLB free
  // programmes), this should count as MATCH — both agree there is no fee.
  if (!obsHasPrice && observed.isFree == null && event.is_free === true && !dbHasPrice) {
    return "MATCH";
  }

  // No price info anywhere → UNKNOWN unless DB clearly says is_free or observed
  // says is_free, in which case compare the boolean.
  if (!obsHasPrice && observed.isFree == null) return "UNKNOWN";

  // is_free comparison takes priority for the obvious free/paid divide.
  const dbIsFree = event.is_free === true;
  const obsIsFree = observed.isFree === true;
  if (dbIsFree !== obsIsFree && observed.isFree != null) {
    // Only flag mismatch if there's a clear signal — observed.isFree == null is "unknown".
    if (dbIsFree && obsHasPrice && (observed.priceMin ?? 0) > 0) return "IS_FREE_MISMATCH";
    if (obsIsFree && dbHasPrice && ((event.price_min ?? 0) > 0 || (event.price_max ?? 0) > 0))
      return "IS_FREE_MISMATCH";
  }

  // Both sides agree the event is free (e.g. NParks pill says "Free", DB has
  // is_free=true with null prices). Count as MATCH.
  if (obsIsFree && dbIsFree && observed.priceMin === 0 && observed.priceMax === 0 && !dbHasPrice) {
    return "MATCH";
  }

  if (!dbHasPrice && obsHasPrice && !(observed.priceMin === 0 && observed.priceMax === 0)) {
    return "DB_MISSING";
  }

  if (dbHasPrice && obsHasPrice) {
    const dbMin = event.price_min ?? event.price_max ?? 0;
    const dbMax = event.price_max ?? event.price_min ?? 0;
    const obsMin = observed.priceMin ?? observed.priceMax ?? 0;
    const obsMax = observed.priceMax ?? observed.priceMin ?? 0;
    const minDiff = Math.abs(dbMin - obsMin);
    const maxDiff = Math.abs(dbMax - obsMax);
    if (minDiff <= PRICE_TOLERANCE && maxDiff <= PRICE_TOLERANCE) return "MATCH";
    return "DB_WRONG";
  }

  if (!dbHasPrice && !obsHasPrice) {
    // Both have no numeric price; rely on is_free agreement.
    if (observed.isFree === true && event.is_free === true) return "MATCH";
    if (observed.isFree === true && event.is_free !== true) return "IS_FREE_MISMATCH";
    return "UNKNOWN";
  }

  return "UNKNOWN";
}

// ---------- Per-source orchestration ----------

async function runSource(source: Source): Promise<Result[]> {
  const sample = await sampleEvents(source);
  if (sample.length === 0) {
    console.log(`[${source}] no upcoming events to sample`);
    return [];
  }
  console.log(`[${source}] sampled ${sample.length} events`);

  const results: Result[] = [];
  let consecutiveFailures = 0;

  for (let i = 0; i < sample.length; i += CONCURRENCY) {
    const batch = sample.slice(i, i + CONCURRENCY);
    const settled = await Promise.all(
      batch.map(async (event): Promise<Result> => {
        const url = event.source_url ?? event.ticket_url;
        if (!url) {
          return {
            event,
            observed: null,
            verdict: "UNKNOWN",
            fetchedUrl: null,
            error: "no source_url",
          };
        }
        try {
          let observed: Observed | null;
          switch (source) {
            case "eventbrite":
              observed = await extractEventbrite(event);
              break;
            case "meetup":
              observed = await extractMeetup(event);
              break;
            case "sistic":
              observed = await extractSistic(event);
              break;
            case "natgallery":
              observed = await extractNatGallery(event);
              break;
            case "nparks":
              observed = await extractNparks(event);
              break;
            default:
              observed = await extractGeneric(event);
          }
          const verdict = classify(event, observed);
          return { event, observed, verdict, fetchedUrl: url };
        } catch (err) {
          return {
            event,
            observed: null,
            verdict: "UNKNOWN",
            fetchedUrl: url,
            error: (err as Error).message,
          };
        }
      }),
    );
    results.push(...settled);

    const batchFailures = settled.filter((r) => r.verdict === "UNKNOWN" && r.error).length;
    if (batchFailures === batch.length) {
      consecutiveFailures += 1;
    } else {
      consecutiveFailures = 0;
    }

    if (consecutiveFailures >= 2) {
      console.warn(`[${source}] consecutive batch failures, sleeping 1s before continuing`);
      await new Promise((r) => setTimeout(r, 1_000));
    }
  }

  return results;
}

// ---------- Reporting ----------

function summarise(source: Source, results: Result[]): SourceSummary {
  const s: SourceSummary = {
    source,
    total: results.length,
    match: 0,
    dbMissing: 0,
    dbWrong: 0,
    isFreeMismatch: 0,
    unknown: 0,
  };
  for (const r of results) {
    switch (r.verdict) {
      case "MATCH":
        s.match++;
        break;
      case "DB_MISSING":
        s.dbMissing++;
        break;
      case "DB_WRONG":
        s.dbWrong++;
        break;
      case "IS_FREE_MISMATCH":
        s.isFreeMismatch++;
        break;
      case "UNKNOWN":
        s.unknown++;
        break;
    }
  }
  return s;
}

function accuracy(s: SourceSummary): string {
  const denom = s.match + s.dbMissing + s.dbWrong + s.isFreeMismatch;
  if (denom === 0) return "n/a";
  return `${((s.match / denom) * 100).toFixed(1)}%`;
}

function fmtPrice(min: number | null | undefined, max: number | null | undefined): string {
  if (min == null && max == null) return "null";
  if (min != null && max != null && min !== max) return `${min}–${max}`;
  return String(min ?? max);
}

function takeaways(summaries: SourceSummary[]): string[] {
  const out: string[] = [];
  const healthy = summaries.filter((s) => {
    const denom = s.match + s.dbMissing + s.dbWrong + s.isFreeMismatch;
    return denom > 0 && s.match / denom >= 0.9;
  });
  const needsParser = summaries.filter((s) => s.dbMissing >= 5);
  const wrongParser = summaries.filter((s) => s.dbWrong >= 3);
  const freeMismatch = summaries.filter((s) => s.isFreeMismatch >= 2);

  if (healthy.length) {
    out.push(`Healthy sources (>=90% accuracy): ${healthy.map((s) => s.source).join(", ")}`);
  }
  if (needsParser.length) {
    out.push(
      `Needs price parser (DB_MISSING >=5): ${needsParser
        .map((s) => `${s.source} (${s.dbMissing}/${s.total})`)
        .join(", ")}`,
    );
  }
  if (wrongParser.length) {
    out.push(
      `Parser drift (DB_WRONG >=3): ${wrongParser
        .map((s) => `${s.source} (${s.dbWrong}/${s.total})`)
        .join(", ")}`,
    );
  }
  if (freeMismatch.length) {
    out.push(
      `is_free flag drift: ${freeMismatch
        .map((s) => `${s.source} (${s.isFreeMismatch}/${s.total})`)
        .join(", ")}`,
    );
  }
  const allUnknown = summaries.filter((s) => s.unknown === s.total && s.total > 0);
  if (allUnknown.length) {
    out.push(`All UNKNOWN (fetch issues): ${allUnknown.map((s) => s.source).join(", ")}`);
  }
  return out;
}

function buildReport(perSource: Map<Source, Result[]>): { md: string; text: string } {
  const summaries = Array.from(perSource.entries()).map(([src, rs]) => summarise(src, rs));

  const lines: string[] = [];
  lines.push(`# Price accuracy audit — ${TODAY}`);
  lines.push("");
  lines.push(
    `Sampled up to ${SAMPLE_SIZE} upcoming events per source from \`events\`, fetched the live page, and compared DB price fields (\`price_min\`, \`price_max\`, \`currency\`, \`is_free\`) against the live values. Tolerance: ±${PRICE_TOLERANCE} SGD.`,
  );
  lines.push("");
  lines.push("## Summary");
  lines.push("");
  lines.push(
    "| Source | Total | MATCH | DB_MISSING | DB_WRONG | IS_FREE_MISMATCH | UNKNOWN | Accuracy |",
  );
  lines.push("|---|---:|---:|---:|---:|---:|---:|---:|");
  for (const s of summaries) {
    lines.push(
      `| ${s.source} | ${s.total} | ${s.match} | ${s.dbMissing} | ${s.dbWrong} | ${s.isFreeMismatch} | ${s.unknown} | ${accuracy(s)} |`,
    );
  }
  lines.push("");

  // Verdict legend
  lines.push(
    "**Legend:** MATCH = DB equals observed within ±$1 and `is_free` agrees. DB_MISSING = DB has null price but page shows a numeric price. DB_WRONG = both have prices but they differ. IS_FREE_MISMATCH = `is_free` flag disagrees with page. UNKNOWN = page didn't return price info or fetch failed (excluded from accuracy denominator).",
  );
  lines.push("");

  // Per-source detail
  for (const [source, results] of perSource) {
    const interesting = results.filter((r) => r.verdict !== "MATCH" && r.verdict !== "UNKNOWN");
    lines.push(`## ${source}`);
    lines.push("");
    if (interesting.length === 0) {
      lines.push(
        "_No DB_MISSING / DB_WRONG / IS_FREE_MISMATCH — all sampled events match or were UNKNOWN._",
      );
      lines.push("");
      continue;
    }
    lines.push(
      "| Verdict | Title | DB price | DB is_free | Observed price | Observed notes | URL |",
    );
    lines.push("|---|---|---|---|---|---|---|");
    for (const r of interesting) {
      const dbPrice =
        `${fmtPrice(r.event.price_min, r.event.price_max)} ${r.event.currency ?? ""}`.trim();
      const obsPrice = r.observed
        ? `${fmtPrice(r.observed.priceMin, r.observed.priceMax)} ${r.observed.currency ?? ""}`.trim()
        : "—";
      const notes = r.observed?.notes ?? r.error ?? "—";
      const title = r.event.title.replace(/\|/g, "\\|").slice(0, 80);
      const url = r.fetchedUrl ?? "—";
      lines.push(
        `| ${r.verdict} | ${title} | ${dbPrice || "null"} | ${r.event.is_free ?? "null"} | ${obsPrice || "null"} | ${notes.replace(/\|/g, "\\|").slice(0, 120)} | ${url} |`,
      );
    }
    lines.push("");
  }

  // Takeaways
  const tk = takeaways(summaries);
  lines.push("## Top-line takeaways");
  lines.push("");
  if (tk.length === 0) {
    lines.push("- No major issues detected.");
  } else {
    for (const line of tk) lines.push(`- ${line}`);
  }
  lines.push("");

  // Compact text summary
  const tlines: string[] = [];
  tlines.push(`Price audit ${TODAY}`);
  tlines.push("");
  tlines.push("Source       Total  MATCH  MISS  WRONG  FREE_MM  UNK  Acc");
  for (const s of summaries) {
    tlines.push(
      `${s.source.padEnd(12)} ${String(s.total).padStart(5)} ${String(s.match).padStart(6)} ${String(s.dbMissing).padStart(5)} ${String(s.dbWrong).padStart(6)} ${String(s.isFreeMismatch).padStart(8)} ${String(s.unknown).padStart(4)}  ${accuracy(s)}`,
    );
  }
  tlines.push("");
  tlines.push("Takeaways:");
  for (const line of tk) tlines.push(`  - ${line}`);

  return { md: lines.join("\n"), text: tlines.join("\n") };
}

// ---------- Main ----------

async function main() {
  await mkdir(OUT_DIR, { recursive: true });

  const perSource = new Map<Source, Result[]>();

  // Run sources sequentially so we don't blast 13 × 3 = 39 concurrent fetches.
  for (const source of SOURCES) {
    const t0 = Date.now();
    try {
      const results = await runSource(source);
      perSource.set(source, results);
      const ms = Date.now() - t0;
      console.log(`[${source}] done in ${ms}ms`);
    } catch (err) {
      console.error(`[${source}] failed:`, (err as Error).message);
      perSource.set(source, []);
    }
  }

  const { md, text } = buildReport(perSource);
  await writeFile(OUT_PATH, md, "utf8");
  console.log(`\n[audit] wrote ${OUT_PATH}\n`);
  console.log(text);
}

// Only auto-run main() when this file is the script entry-point (e.g.
// `tsx audit-prices.ts`). When agent-N.ts imports this module to reuse the
// extractor helpers, do NOT trigger a full price audit.
const __thisFile = fileURLToPath(import.meta.url);
const __invokedFile = process.argv[1] ? resolve(process.argv[1]) : "";
if (__thisFile === __invokedFile) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
