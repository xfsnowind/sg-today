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
import { categorizeEvent } from "../lib/category/categorize.js";
import { upsertEvents } from "../lib/store/upsert.js";
import { persistPendingOccurrences } from "../lib/occurrences/persist-occurrences.js";
import { parseOccurrenceText } from "../lib/occurrences/occurrence-text-parser.js";
import {
  generateOccurrences,
  extractTimeFromISO,
  lastSessionDate,
} from "../lib/occurrences/occurrence-generator.js";
import { sgtDate } from "../lib/dates/sgt-time.js";
import { shouldGenerateOccurrences } from "../lib/occurrences/occurrence-classifier.js";
import { extractEventJsonLd } from "../lib/jsonld/jsonld-extractor.js";
import { SGTODAY_UA } from "../lib/fetch/fetch.js";
import {
  type FetchFailure,
  recordFetchFailure,
  recordSweepFailures,
} from "../lib/health/fetch-failure-stats.js";
import { recordListingFailure } from "../lib/health/listing-failure.js";
import { recordStructureWarning } from "../lib/health/structure-warnings.js";
import { onSaleColumnEnabled } from "../lib/onsale/on-sale-column.js";
import type { EventInsert, ScraperEvent } from "@sg-today/types";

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
// start"). Best-effort, low cap — the listing start_at is already absolute,
// so this is a safety net, not the primary path.
const DETAIL_FETCH_LIMIT = 30;
const DETAIL_FETCH_TIMEOUT_MS = 10_000;
const OVERRIDE_THRESHOLD_MINUTES = 30;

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
 * category page failure is recorded and the other pages still count.
 */
export async function fetchListing(fetchFn: typeof fetch = fetch): Promise<LumaEventEntry[]> {
  const popular = await fetchPopularPage(fetchFn);

  const categories: LumaEventEntry[] = [];
  // Sequential on purpose: 13 page loads a run, one at a time, like a reader.
  for (const slug of CATEGORY_SLUGS) {
    categories.push(...(await fetchCategoryPage(slug, fetchFn)));
  }

  const seen = new Set<string>();
  const merged: LumaEventEntry[] = [];
  for (const e of [...popular, ...categories]) {
    const id = e.event?.api_id ?? e.api_id;
    if (seen.has(id)) continue;
    seen.add(id);
    merged.push(e);
  }
  return merged;
}

async function fetchPopularPage(fetchFn: typeof fetch): Promise<LumaEventEntry[]> {
  // M6: bound the listing fetch. undici's fetch has no default timeout, so a
  // luma.com connection that accepts but never returns would hang this promise
  // forever — and because runScrapers awaits Promise.allSettled, that would
  // stall the entire fast group until the 90-minute CI wall-clock kills it,
  // losing the other sources' results. Matches the detail-page enrich timeout.
  const res = await fetchFn(LISTING_URL, {
    headers: BROWSER_HEADERS,
    signal: AbortSignal.timeout(DETAIL_FETCH_TIMEOUT_MS),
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
 * One city-scoped category page. Never throws: a non-OK status goes to
 * recordListingFailure, a network error to recordFetchFailure, a page without the
 * events node to recordStructureWarning, and either way the page contributes nothing.
 */
async function fetchCategoryPage(slug: string, fetchFn: typeof fetch): Promise<LumaEventEntry[]> {
  const url = `${CATEGORY_BASE}/${slug}`;
  let html: string;
  try {
    const res = await fetchFn(url, {
      headers: BROWSER_HEADERS,
      signal: AbortSignal.timeout(DETAIL_FETCH_TIMEOUT_MS),
    });
    if (!res.ok) {
      console.error(`[luma] category page ${slug}: HTTP ${res.status} (${url})`);
      recordListingFailure({ source: "luma", url, status: res.status });
      return [];
    }
    html = await res.text();
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.error(`[luma] category page ${slug}: fetch error: ${message}`);
    recordFetchFailure({ source: "luma", url, error: message });
    return [];
  }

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
    return [];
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
  return events as LumaEventEntry[];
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

export function buildImageUrl(entry: LumaEventEntry): string | null {
  return entry.event.cover_url ?? null;
}

export function normalizeEvent(entry: LumaEventEntry): EventInsert {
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
    category: categorizeEvent(ev.name ?? "", null, isFree, "luma"),
    price_min: priceMin,
    price_max: priceMax,
    currency,
    is_free: isFree,
    is_sold_out: ti.is_sold_out === true,
    // A real upstream answer when ticket_info is present — the web badges
    // "Sold out" only on is_sold_out_known. The fallback `ti` above is a guess.
    ...(onSaleColumnEnabled() && {
      is_sold_out_known: typeof entry.ticket_info?.is_sold_out === "boolean",
    }),
    ticket_url: sourceUrl,
    image_url: buildImageUrl(entry),
    source: "luma",
    source_id: ev.api_id ?? entry.api_id,
    source_url: sourceUrl,
    raw_date_text: ev.start_at ?? entry.start_at ?? null,
  };
}

/**
 * Override start_time / end_time from the detail page's schema.org Event
 * JSON-LD when it differs from the listing by more than the threshold —
 * guards against the listing surfacing a "display window" instead of the
 * real run (issue #12 §3, same family as STB's feature-window trap).
 * Best-effort and capped: a page that fails is skipped, and recorded through
 * `recordSweepFailures` so a block reaches the digest (#126).
 */
export async function enrichFromDetailJsonLd(
  events: EventInsert[],
  fetchFn: typeof fetch = fetch,
): Promise<number> {
  let fetched = 0;
  let corrected = 0;
  const failed: Array<Omit<FetchFailure, "count">> = [];
  for (const ev of events) {
    if (fetched >= DETAIL_FETCH_LIMIT) break;
    if (!ev.source_url) continue;
    fetched++;
    const url = ev.source_url;
    let html: string;
    try {
      const res = await fetchFn(url, {
        headers: BROWSER_HEADERS,
        signal: AbortSignal.timeout(DETAIL_FETCH_TIMEOUT_MS),
      });
      if (!res.ok) {
        failed.push({ source: "luma", url, status: res.status });
        continue;
      }
      // The abort timer still runs while the body streams.
      html = await res.text();
    } catch (err) {
      failed.push({ source: "luma", url, error: err instanceof Error ? err.message : String(err) });
      continue;
    }
    try {
      const ld = extractEventJsonLd(html);
      if (!ld?.startDate) continue;
      const newStart = new Date(String(ld.startDate));
      const oldStart = new Date(ev.start_time);
      if (Number.isNaN(newStart.getTime()) || Number.isNaN(oldStart.getTime())) continue;
      const deltaMin = Math.abs(newStart.getTime() - oldStart.getTime()) / 60_000;
      if (deltaMin >= OVERRIDE_THRESHOLD_MINUTES) {
        ev.start_time = newStart.toISOString();
        if (ld.endDate) {
          const newEnd = new Date(String(ld.endDate));
          if (!Number.isNaN(newEnd.getTime())) ev.end_time = newEnd.toISOString();
        }
        corrected++;
      }
    } catch {
      // Best-effort — skip a page whose JSON-LD will not parse.
    }
  }
  recordSweepFailures(failed, fetched);
  return corrected;
}

export async function scrapeLuma(): Promise<{
  found: number;
  created: number;
  updated: number;
}> {
  const rawEntries = await fetchListing();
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

  if (entries.length === 0) return { found: 0, created: 0, updated: 0 };

  const allEvents: ScraperEvent[] = entries.map(normalizeEvent);

  await enrichFromDetailJsonLd(allEvents);

  // Generate occurrences for any recurring events (defensive — the discover
  // feed is mostly one-off, but a recurring series child can surface).
  for (const event of allEvents) {
    if (
      shouldGenerateOccurrences({
        source: event.source,
        start_time: event.start_time,
        end_time: event.end_time,
        raw_date_text: event.raw_date_text,
      })
    ) {
      const scheduleText = event.raw_date_text ?? "";
      event.is_recurring = true;
      event.recurrence_pattern = scheduleText;
      const parsed = parseOccurrenceText(scheduleText, scheduleText, "luma");
      if (parsed?.occurrences) {
        event._pendingOccurrences = parsed.occurrences;
      } else if (parsed?.weekdays) {
        const startDate = parsed.startDate ?? sgtDate(event.start_time);
        const endDate =
          parsed.endDate ??
          (event.end_time ? lastSessionDate(event.start_time, event.end_time) : startDate);
        const occs = generateOccurrences({
          startDate,
          endDate,
          weekdays: parsed.weekdays,
          startTime: parsed.startTime ?? extractTimeFromISO(event.start_time) ?? undefined,
          endTime: parsed.endTime ?? extractTimeFromISO(event.end_time) ?? undefined,
          slots: parsed.slots,
        });
        if (occs.length > 0) event._pendingOccurrences = occs;
      }
    }
  }

  // Persist occurrences for recurring events (fault-tolerant per event — H5).
  const { created, updated } = await upsertEvents(allEvents, {
    afterWrite: (written) => persistPendingOccurrences("luma", written),
  });

  return { found: allEvents.length, created, updated };
}
