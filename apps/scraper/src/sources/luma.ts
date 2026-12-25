/**
 * lu.ma / luma.com scraper — Singapore event discovery. HTML pages only.
 *
 * Two kinds of page, both Next.js with a `__NEXT_DATA__` hydration blob:
 *
 *   luma.com/singapore — "Popular events in Singapore", a curated subset of
 *     the city, at props.pageProps.initialData.data.events. The SSR array is
 *     the first page only: exactly 20 entries.
 *
 *   luma.com/discover/singapore/<category> — one per category on
 *     luma.com/discover ("Browse by Category"), at
 *     props.pageProps.initialEvents: that category's first 25 entries. The
 *     place is fixed by the URL (pageProps.place), not by the requester's IP —
 *     verified 2026-12-05 by fetching /discover/tokyo/ai from a Singapore IP
 *     and getting 25 Japanese events, so a US CI runner sees Singapore too.
 *
 * Why the category pages: the popular page is not the city's feed. On
 * 2026-12-05 it listed 33 events while luma.com/ai alone listed 75 Singapore
 * events, 63 of which had never reached the DB. The 12 category pages added
 * ~80 events the popular page does not carry.
 *
 * Why HTML only: Luma's ToS ("Acceptable Use") says "you must not access the
 * Service by any means other than our publicly supported interfaces", and the
 * endpoint behind these pages (api.lu.ma/discover/get-paginated-events) is not
 * in Luma's documented API (docs.luma.com — calendar-scoped, Luma Plus key).
 * From 2026-10-20 to 2026-12-05 this scraper paged that endpoint; the walk was
 * removed deliberately. The cost is truncation: ai / tech / arts carry more
 * than 25 events, and the popular feed more than 20. Every page that lands on
 * its page size is reported as `truncated` in the digest, every run — the
 * gap is known and stays visible, never a quiet day.
 *
 * The category feeds are coordinate + radius, not country: they carry Johor
 * Bahru and Batam events, so `filterOutsideSingapore` drops them.
 *
 * Each entry has a top-level `api_id` + `ticket_info` and a nested `event`
 * object (the real payload: name, url slug, start_at/end_at, timezone,
 * cover_url, geo_address_info, ...). Both page kinds use this shape; entries
 * are unioned by api_id.
 *
 * Date handling: `start_at` (both entry-level and event-level) is an absolute
 * UTC instant (ends in `Z`), so we use it verbatim — NO timezone
 * reconstruction. The global-platform timezone trap (issue #12 §3) only bites
 * when reconstructing from wall-clock + date; luma already gives us an instant.
 *
 * Series/child (issue #12 §5): when a series parent and its child events are
 * both returned, ingest children only (Meetup pattern). On the SG discover
 * feed all entries are currently `event_type: "independent"`; the filter is
 * defensive.
 *
 * Legal: see docs/legal-compliance-audit.md §8a.
 */
import { defineSource, type PartlyCollected } from "../lib/run/source-run.js";
import { attachPendingOccurrences } from "../lib/occurrences/pending-occurrences.js";
import { FEE_CONTEXT_RE, FREE_ADMISSION_RE, FREE_WORD_RE } from "../lib/handlers/_price-base.js";
import { extractLabelledPrice } from "../lib/handlers/meetup-price.js";
import { overrideFromDetailJsonLd } from "../lib/jsonld/detail-override.js";
import type { JsonLdEvent } from "../lib/jsonld/jsonld-extractor.js";
import { SGTODAY_UA } from "../lib/fetch/fetch.js";
import { fetchTextRecorded } from "../lib/fetch/fetch-recorded.js";
import { reportCutShort, withinChosenLimit } from "../lib/health/budget-cap.js";
import { isRefusal } from "../lib/health/fetch-failure-stats.js";
import { recordListingFailure } from "../lib/health/listing-failure.js";
import { reportMissingFields } from "../lib/health/missing-fields.js";
import { recordStructureWarning } from "../lib/health/structure-warnings.js";
import type { ScraperEvent } from "@sg-today/types";

const LISTING_URL = "https://luma.com/singapore";
const DETAIL_BASE = "https://luma.com";
const CATEGORY_BASE = "https://luma.com/discover/singapore";

/**
 * luma.com/discover → "Browse by Category", 2026-12-05. A category Luma adds
 * later is not fetched until it is added here.
 */
export const CATEGORY_SLUGS = [
  "family",
  "books",
  "games",
  "tech",
  "food",
  "ai",
  "running",
  "arts",
  "climate",
  "fitness",
  "wellness",
  "crypto",
] as const;

// SSR page sizes. A page this long was cut off — it does not mean Singapore
// had exactly that many events.
const SSR_PAGE_SIZE = 20;
const CATEGORY_PAGE_SIZE = 25;

// Detail-page JSON-LD override cap (issue #12 §3 "display window vs real
// start"). Best-effort — the listing start_at is already absolute, so this is
// a safety net, not the primary path. A run lists 87 to 113 events since the
// category pages (December 2026), and at 30 it checked the popular ones only
// (#280). At all of them, half a second apart, luma answered the 98th page with
// a 429 (2026-12-25, #835), so both numbers stay well below that.
const DETAIL_FETCH_LIMIT = 80;
const DETAIL_PAUSE_MS = 1_500;
/**
 * After so many event pages in a row without an answer the site is taken to block us by
 * silence. Each costs the whole time limit: 80 of them are a quarter of an hour.
 */
const MAX_UNANSWERED = 5;

/** Of a listing page. */
const FETCH_TIMEOUT_MS = 10_000;
const BROWSER_HEADERS: Record<string, string> = {
  "User-Agent": SGTODAY_UA,
  Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8",
  "Accept-Language": "en-US,en;q=0.9",
};

interface LumaPrice {
  cents: number;
  currency: string;
  is_flexible?: boolean;
}

interface LumaTicketInfo {
  price: LumaPrice | null;
  is_free: boolean;
  max_price: LumaPrice | null;
  is_sold_out: boolean;
  spots_remaining?: number | null;
  is_near_capacity?: boolean;
  require_approval?: boolean;
}

interface LumaGeoAddress {
  address?: string | null;
  short_address?: string | null;
  full_address?: string | null;
  city?: string | null;
  country?: string | null;
  country_code?: string | null;
}

interface LumaEvent {
  api_id: string;
  name: string;
  url: string;
  start_at: string;
  end_at?: string | null;
  timezone?: string | null;
  cover_url?: string | null;
  event_type?: string | null;
  recurrence_id?: string | null;
  location_type?: string | null;
  geo_address_info?: LumaGeoAddress | null;
}

export interface LumaEventEntry {
  api_id: string;
  start_at: string;
  ticket_info: LumaTicketInfo;
  event: LumaEvent;
}

interface NextData {
  props?: {
    pageProps?: {
      // luma.com/singapore
      initialData?: {
        data?: {
          events?: LumaEventEntry[];
          // luma.com/<event>
          ticket_types?: unknown;
        };
      };
      // luma.com/discover/singapore/<category>
      initialEvents?: unknown;
    };
  };
}

/**
 * Extract and parse the __NEXT_DATA__ JSON blob from a luma.com HTML page.
 *
 * The tag is found by its id alone. On 2026-12-22 luma.com added
 * crossorigin="anonymous" to it, the exact-tag regex stopped matching, and
 * every run threw "script not found" with the data still on the page.
 */
function parseNextData(html: string): NextData {
  const m = html.match(/<script\b[^>]*\bid=["']__NEXT_DATA__["'][^>]*>(.*?)<\/script>/s);
  if (!m) throw new Error("Luma: __NEXT_DATA__ script not found");
  return JSON.parse(m[1]) as NextData;
}

/**
 * An UPSTREAM ceiling: the page holds only its first N and Luma's ToS rule out
 * the paginated API that would reach past it. Reported every run where it
 * applies; the digest files it apart from parser breaks and does not escalate
 * on it (see `StructureWarning.truncation`).
 */
function reportTruncated(selector: string, url: string, detail: string): void {
  console.error(`[luma] ${detail}`);
  recordStructureWarning({ source: "luma", selector, detail, url, truncation: "upstream" });
}

/**
 * The popular page, then every category page, unioned by api_id (popular
 * first). The popular page is the anchor: if it fails, the run fails. A
 * category page failure is recorded and the other pages still count, but a
 * refusal ends the reading (`refused`).
 */
export async function fetchListing(
  fetchFn: typeof fetch = fetch,
): Promise<{ entries: LumaEventEntry[]; refused: boolean }> {
  const popular = await fetchPopularPage(fetchFn);

  const categories: LumaEventEntry[] = [];
  // Sequential on purpose: 13 page loads a run, one at a time, like a reader.
  let refused = false;
  for (const [i, slug] of CATEGORY_SLUGS.entries()) {
    const page = await fetchCategoryPage(slug, fetchFn);
    categories.push(...page.entries);
    if (page.refused) {
      refused = true;
      reportCutShort({
        source: "luma",
        selector: "category pages",
        detail:
          `the site refused category page ${i + 1} of ${CATEGORY_SLUGS.length}, so that one and the ` +
          "later ones are not read, and no start time and no fee is checked this run",
        url: LISTING_URL,
      });
      break;
    }
  }

  const seen = new Set<string>();
  const merged: LumaEventEntry[] = [];
  for (const e of [...popular, ...categories]) {
    const id = e.event?.api_id ?? e.api_id;
    if (seen.has(id)) continue;
    seen.add(id);
    merged.push(e);
  }
  return { entries: merged, refused };
}

async function fetchPopularPage(fetchFn: typeof fetch): Promise<LumaEventEntry[]> {
  // M6: bound the listing fetch. undici's fetch has no default timeout, so a
  // luma.com connection that accepts but never returns would hang this promise
  // forever — and because runScrapers awaits Promise.allSettled, that would
  // stall the entire fast group until the 90-minute CI wall-clock kills it,
  // losing the other sources' results. Matches the detail-page enrich timeout.
  const res = await fetchFn(LISTING_URL, {
    headers: BROWSER_HEADERS,
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  });
  if (!res.ok) throw new Error(`Luma fetch error: ${res.status}`);
  const events = parseNextData(await res.text()).props?.pageProps?.initialData?.data?.events;
  if (!events) {
    throw new Error("Luma: missing props.pageProps.initialData.data.events");
  }
  if (events.length >= SSR_PAGE_SIZE) {
    reportTruncated(
      "__NEXT_DATA__ initialData.data.events",
      LISTING_URL,
      `listing truncated: luma.com/singapore's SSR blob holds only the first ` +
        `${SSR_PAGE_SIZE} popular events (${events.length} entries) — popular events ` +
        "past it are reached only if a category page lists them (HTML only: the " +
        "paginated discover API is not used, per Luma's ToS)",
    );
  }
  return events;
}

/**
 * One city-scoped category page. Never throws: a page that fails to load is
 * recorded by the fetch, a page without the events node goes to
 * recordStructureWarning, and either way the page contributes nothing.
 */
async function fetchCategoryPage(
  slug: string,
  fetchFn: typeof fetch,
): Promise<{ entries: LumaEventEntry[]; refused?: boolean }> {
  const url = `${CATEGORY_BASE}/${slug}`;
  const page = await fetchTextRecorded(
    "luma",
    url,
    {
      headers: BROWSER_HEADERS,
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
      record: recordListingFailure,
    },
    fetchFn,
  );
  if (!page.ok) {
    const why = page.status ? `HTTP ${page.status} (${url})` : `fetch error: ${page.error}`;
    console.error(`[luma] category page ${slug}: ${why}`);
    return { entries: [], refused: isRefusal(page.status) };
  }
  const html = page.body;

  const selector = `discover/singapore/${slug} __NEXT_DATA__ pageProps.initialEvents`;
  let events: unknown;
  try {
    events = parseNextData(html).props?.pageProps?.initialEvents;
  } catch {
    events = undefined;
  }
  if (!Array.isArray(events)) {
    console.error(`[luma] category page ${slug}: no pageProps.initialEvents array`);
    recordStructureWarning({
      source: "luma",
      selector,
      detail: "category page has no __NEXT_DATA__ pageProps.initialEvents array",
      url,
      sample: html.slice(0, 300),
    });
    return { entries: [] };
  }
  if (events.length >= CATEGORY_PAGE_SIZE) {
    reportTruncated(
      selector,
      url,
      `listing truncated: ${slug} category page holds only its first ` +
        `${CATEGORY_PAGE_SIZE} events — later ${slug} events are not reached (HTML ` +
        "only: the paginated discover API is not used, per Luma's ToS)",
    );
  }
  return { entries: events as LumaEventEntry[] };
}

/**
 * Drop entries Luma places outside Singapore. The category feeds select by
 * coordinate + radius, so Johor Bahru (MY) and Batam (ID) events ride along.
 * Only a positive signal drops an entry: `country_code`, else `country`; an
 * entry with no geo at all is kept.
 */
export function filterOutsideSingapore(entries: LumaEventEntry[]): LumaEventEntry[] {
  return entries.filter((e) => {
    const geo = e.event?.geo_address_info;
    if (geo?.country_code) return geo.country_code.toUpperCase() === "SG";
    if (geo?.country) return geo.country.trim().toLowerCase() === "singapore";
    return true;
  });
}

/**
 * Drop series-parent containers, keep child/leaf events (issue #12 §5).
 * A series parent is `event_type === "series"`. Everything else (independent
 * events, recurring children carrying a `recurrence_id`) is kept.
 */
export function filterSeriesParents(entries: LumaEventEntry[]): LumaEventEntry[] {
  return entries.filter((e) => (e.event.event_type ?? "") !== "series");
}

/** What a run has to know of an event besides its row. */
type LumaRow = ScraperEvent & {
  /**
   * Whether its page only collects names for something later: null as long as the page does not
   * tell. Only for a title that can be of such a page.
   */
  _onlyNames?: boolean | null;
};

/**
 * "Waitlist: <a workshop>", "<a meetup> - Call For Interest". Luma wants a date on every page, so the
 * host wrote one on which nothing happens (#891). But "Building a Waitlist That Converts" is a talk
 * and "Founders Dinner - Waitlist" is a full dinner, so a title only says which pages to look at.
 */
const MAY_COLLECT_NAMES =
  /\bwait[- ]?list\b|\b(?:call for|expressions? of|register (?:your )?) ?interest\b|\binterest check\b/i;

/** What such a page opens with: "this is an interest check", "Register here to hear when new dates are announced". */
const ASKS_FOR_A_NAME =
  /\bthis is (?:just |only )?an? (?:interest check|call for interest|wait[- ]?list)\b|\b(?:hear|know|notified|informed|told) when (?:the )?(?:new|next) (?:dates?|sessions?|workshops?|events?)\b|\bleave your (?:details|name|e-?mail|contacts?)\b/i;
const OPENING = 200;

/**
 * Whether the page is no event: anybody can still register, and its first lines say that this only
 * leaves a name. One that is full is an event, whatever its waitlist is called. Null when the page
 * does not tell.
 */
function onlyCollectsNames(ld: JsonLdEvent | null): boolean | null {
  const offers = [ld?.offers ?? []].flat() as Array<{ availability?: string }>;
  if (offers.some(({ availability }) => availability?.endsWith("/SoldOut"))) return false;
  const isOpen =
    offers.length > 0 && offers.every(({ availability }) => availability?.endsWith("/InStock"));
  return (isOpen && ASKS_FOR_A_NAME.test((ld?.description ?? "").slice(0, OPENING))) || null;
}

/** Drop the pages that are no event. The digest names them, and those that may be none. */
function dropPagesForNames(events: LumaRow[]): LumaRow[] {
  return events.filter(({ _onlyNames: onlyNames, source_id, source_url, title }) => {
    if (onlyNames === undefined || onlyNames === false) return true;
    recordStructureWarning({
      source: "luma",
      subject: source_id,
      url: source_url ?? undefined,
      sample: title,
      ...(onlyNames
        ? {
            selector: "pages that only collect names",
            detail: `${source_id} only collects names, so it is not on the site`,
            kind: "no-event",
          }
        : {
            selector: "pages that may only collect names",
            detail:
              `${source_id} may only collect names for a later event, but its page did not say so, ` +
              "so it is on the site",
            kind: "unwritten",
          }),
    });
    return !onlyNames;
  });
}

export function buildImageUrl(entry: LumaEventEntry): string | null {
  return entry.event.cover_url ?? null;
}

export function normalizeEvent(entry: LumaEventEntry): ScraperEvent {
  const ev = entry.event;
  const ti =
    entry.ticket_info ??
    ({ is_free: true, price: null, max_price: null, is_sold_out: false } as LumaTicketInfo);

  // Price branch — luma's payment signal is `ticket_info.price.cents`, NOT
  // `ticket_info.is_free`. Community meetups (Google I/O Extended, AWS Kiro
  // Workshop, Codex Meetup, Hermes AI Agent Night, etc.) carry
  // `price: null, is_free: false, require_approval: true|false` even though
  // they are genuinely free — the approval gate is for RSVP/capacity, not
  // payment. Every paid event on luma carries a non-null `price.cents`
  // (verified by CDP probe of luma.com/singapore on 2026-06-21).
  // See docs/audits/event/2026-06-21-price-fix-plan.md §P1b.
  let priceMin: number | null = null;
  let priceMax: number | null = null;
  let currency = "SGD";
  let isFree: boolean;
  if (ti.price && typeof ti.price.cents === "number") {
    priceMin = ti.price.cents / 100;
    priceMax = (ti.max_price?.cents ?? ti.price.cents) / 100;
    currency = (ti.price.currency ?? "sgd").toUpperCase();
    isFree = priceMin === 0;
  } else {
    // No price object → free (either explicitly flagged is_free, or an
    // approval-gated community meetup with no charge).
    isFree = true;
  }

  const sourceUrl = ev.url ? `${DETAIL_BASE}/${ev.url}` : null;

  return {
    title: ev.name ?? "Untitled",
    description: null,
    start_time: ev.start_at ?? entry.start_at,
    end_time: ev.end_at ?? null,
    price_min: priceMin,
    price_max: priceMax,
    currency,
    is_free: isFree,
    is_sold_out: ti.is_sold_out === true,
    // A real upstream answer when ticket_info is present — the web badges
    // "Sold out" only on is_sold_out_known. The fallback `ti` above is a guess.
    is_sold_out_known: typeof entry.ticket_info?.is_sold_out === "boolean",
    ticket_url: sourceUrl,
    image_url: buildImageUrl(entry),
    source: "luma",
    source_id: ev.api_id ?? entry.api_id,
    source_url: sourceUrl,
    raw_date_text: ev.start_at ?? entry.start_at ?? null,
  };
}

interface LumaTicketType {
  /** "free" or "fiat-price". */
  type?: string | null;
  cents?: number | null;
  currency?: string | null;
  is_hidden?: boolean | null;
}

type Fee = Pick<ScraperEvent, "price_min" | "price_max" | "currency">;

/**
 * What a visitor pays for the tickets of a page: null when one of them is free, and "unclear" when the
 * page shows none, or one for money without an amount.
 */
function feeOfTickets(types: LumaTicketType[]): Fee | null | "unclear" {
  const shown = types.filter((ticket) => !ticket.is_hidden);
  if (shown.some(({ type }) => type === "free")) return null;
  const cents = shown.map((ticket) => ticket.cents ?? 0);
  if (cents.length === 0 || Math.min(...cents) === 0) return "unclear";
  return {
    price_min: Math.min(...cents) / 100,
    price_max: Math.max(...cents) / 100,
    currency: (shown[0].currency ?? "sgd").toUpperCase(),
  };
}

/**
 * A line that only says what the event costs: "Class Fee: $45 per class", "Fees (per pax) - SGD $45",
 * or the amount on the next line. Of the other amounts in the texts of 2026-12-25 one was for a gift to bring and one for a
 * robbery in a play. A fee for not showing up, a drink and another event have a label of their own.
 */
const FEE_LINE =
  /^[^\p{L}\p{N}\n]*(?:(?:class|course|workshop|session|lesson|event|entry|entrance|admission|ticket|participation|registration|programme?) )?(?:fees?|price|cost|charges?|tickets?|entry|admission)(?: ?\([^()\n]*\)| per \p{L}+)?[ *]*(?:[:：–—-][\s*]*)?(?:(?:S?\$|SGD\s*\$?)\s*\d|\d[\d,.]*\s*SGD\b).*/gimu;
const AMOUNT_FIRST = /(\d[\d,.]*)\s*SGD\b/gi;

/** A sentence about money that is not what the event costs. */
const SIDE_FEE = /\bno[- ]?show|\bcancel|\bdeposit|\brefund|\bdrinks?\b/i;

/** Whether a text that calls nothing free names a fee anywhere: "Entrance fee is S$20, pay at the door." */
function mentionsFee(text: string): boolean {
  const sentences = text.split(/\n|[.!?](?=\s)/).filter((sentence) => !SIDE_FEE.test(sentence));
  const fee = FREE_WORD_RE.test(text) ? null : extractLabelledPrice(sentences.join("\n"));
  return fee !== null && !fee.isFree;
}

/**
 * The fee in the text of an event, null without one. "unclear" when the text also says that the event
 * is free, that the money comes back, or when the fee is somewhere in a sentence: luma says free too,
 * so neither is written.
 */
function feeInText(text: string): Fee | null | "unclear" {
  const lines = text.match(FEE_LINE)?.join("\n").replace(AMOUNT_FIRST, "SGD $1");
  if (!lines) return mentionsFee(text) ? "unclear" : null;
  const fee = extractLabelledPrice(lines);
  if (!fee || FEE_CONTEXT_RE.test(lines) || FREE_ADMISSION_RE.test(text)) return "unclear";
  return fee.isFree ? null : { price_min: fee.min, price_max: fee.max, currency: fee.currency };
}

/**
 * Take from an event's own page what it costs, when the listing gives no price (#891). There are two
 * of those: a "free" ticket for a class whose fee goes to the host, which only the text says, and a
 * sold-out event, whose price only its tickets say. Without them a page does not tell, and the row
 * stays `_feeUnread`. A page that is unclear leaves it so too, and then a stored "free" does not hold.
 */
function takeFee(event: ScraperEvent, ld: JsonLdEvent | null, tickets: unknown): void {
  const isListedFree = event.is_free;
  if (!ld || !(isListedFree || Array.isArray(tickets))) return;
  const ofTickets = isListedFree ? null : feeOfTickets(tickets as LumaTicketType[]);
  const fee =
    ofTickets && ofTickets !== "unclear"
      ? ofTickets
      : (feeInText(ld.description ?? "") ?? ofTickets);
  if (fee === "unclear") {
    event._feeUnread = fee;
    return;
  }
  Object.assign(event, fee, { is_free: fee === null });
  delete event._feeUnread;
}

/** The event that the page is about, as `__NEXT_DATA__` has it. */
function pageData(html: string): Record<string, unknown> {
  try {
    return parseNextData(html).props?.pageProps?.initialData?.data ?? {};
  } catch {
    return {};
  }
}

/**
 * Take the times of an event's own page where the listing shows a "display
 * window" instead of the real run (issue #12 §3, same family as STB's
 * feature-window trap), and its fee where the listing gives none.
 */
export async function enrichFromDetailJsonLd(
  events: LumaRow[],
  fetchFn?: typeof fetch,
): Promise<number> {
  const unpriced: Array<{ event: ScraperEvent; data: Record<string, unknown> }> = [];
  // What a run leaves out starts last, so it has its turn on a later day. A page that says whether
  // there is an event at all comes first.
  const startOf = (ev: LumaRow) =>
    ev._onlyNames === null ? 0 : Date.parse(ev.start_time) || Number.MAX_SAFE_INTEGER;
  const soonestFirst = [...events].sort((a, b) => startOf(a) - startOf(b));
  const { corrected } = await overrideFromDetailJsonLd(
    soonestFirst,
    {
      source: "luma",
      url: LISTING_URL,
      within: (listed) =>
        withinChosenLimit(listed, DETAIL_FETCH_LIMIT, {
          source: "luma",
          selector: "event pages (DETAIL_FETCH_LIMIT)",
          pages: "event pages",
          url: LISTING_URL,
        }),
      pauseMs: DETAIL_PAUSE_MS,
      maxUnanswered: MAX_UNANSWERED,
      cutShort: (read, why) => ({
        selector: "event pages",
        detail:
          `read ${read} event pages before ${why}, so the start times and the fees of the rest are ` +
          "not checked this run",
      }),
      onPage: (event: LumaRow, ld, html) => {
        if (event._onlyNames === null) event._onlyNames = onlyCollectsNames(ld);
        if (!event._feeUnread) return;
        const data = pageData(html);
        unpriced.push({ event, data });
        takeFee(event, ld, data.ticket_types);
      },
    },
    fetchFn,
  );
  reportMissingFields({
    source: "luma",
    list: "event pages",
    url: LISTING_URL,
    events: unpriced.map(({ event, data }) => ({ ...data, title: event.title, event })),
    fields: {},
    optional: { fee: ({ event }) => !event._feeUnread },
    nameOf: ({ title }) => title,
  });
  return corrected;
}

export const scrapeLuma = defineSource({
  source: "luma",
  listing: "partial",
  collect: collectLuma,
});

async function collectLuma(): Promise<PartlyCollected | null> {
  const { entries: rawEntries, refused } = await fetchListing();
  const local = filterOutsideSingapore(rawEntries);
  if (local.length < rawEntries.length) {
    console.log(
      `[luma] Dropped ${rawEntries.length - local.length} events outside Singapore ` +
        "(category feeds are radius-based)",
    );
  }
  const entries = filterSeriesParents(local);
  console.log(
    `[luma] Found ${entries.length} events from luma.com/singapore + ` +
      `${CATEGORY_SLUGS.length} category pages`,
  );

  if (entries.length === 0) return null;

  const listed: LumaRow[] = entries.map((entry) => {
    const event = normalizeEvent(entry);
    if (event.price_min != null) return event;
    return {
      ...event,
      is_free: entry.ticket_info?.is_free === true,
      _feeUnread: true,
      ...(MAY_COLLECT_NAMES.test(event.title) && { _onlyNames: null }),
    };
  });

  if (!refused) await enrichFromDetailJsonLd(listed);
  const allEvents = dropPagesForNames(listed);
  // The listing calls a class free whose fee goes to the host, so its word is not enough.
  for (const event of allEvents) if (event._feeUnread) event.is_free = false;

  // Generate occurrences for any recurring events (defensive — the discover
  // feed is mostly one-off, but a recurring series child can surface).
  for (const event of allEvents) attachPendingOccurrences(event);

  return { events: allEvents };
}
