/**
 * lu.ma / luma.com scraper — Singapore event discovery.
 *
 * Data shape: luma.com/singapore is a Next.js page whose `__NEXT_DATA__`
 * hydration blob carries the listing at
 *   props.pageProps.initialData.data.events  // array of entries
 *
 * That SSR array is only the FIRST PAGE of the discover feed — exactly 20
 * entries, every run. On 2026-10-20 it reached no further than 10-31, so the
 * 2026-11-10 "Build with ElevenLabs" event (position 26 of 32) and 5 other
 * November events never reached the DB while every run reported
 * `events_found: 20, status: success`. The full feed comes from
 *   api.lu.ma/discover/get-paginated-events?discover_place_api_id=...
 * keyed on the same blob's `data.place.api_id` and paged by `next_cursor`.
 * Its entries have the SSR shape, so both are unioned by api_id. If the API
 * path fails we fall back to the SSR page and say so in the digest — an
 * SSR-only result at the page size is reported as truncated, never as a
 * quiet day.
 *
 * Each entry has a top-level `api_id` + `ticket_info` and a nested `event`
 * object (the real payload: name, url slug, start_at/end_at, timezone,
 * cover_url, geo_address_info, ...).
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
 * Legal: Luma Labs Inc ToS has no anti-scraping clause; robots.txt allows
 * event pages. Tier 🟢/🟡 LOW-MEDIUM. See docs/legal-compliance-audit.md.
 */
import { categorizeEvent } from "../lib/categorize.js";
import { upsertEvents } from "../lib/upsert.js";
import { persistPendingOccurrences } from "../lib/persist-occurrences.js";
import { parseOccurrenceText } from "../lib/occurrence-text-parser.js";
import { generateOccurrences, extractTimeFromISO } from "../lib/occurrence-generator.js";
import { shouldGenerateOccurrences } from "../lib/occurrence-classifier.js";
import { extractEventJsonLd } from "../lib/jsonld-extractor.js";
import { SGTODAY_UA } from "../lib/fetch.js";
import { recordFetchFailure } from "../lib/fetch-failure-stats.js";
import { recordStructureWarning } from "../lib/structure-warnings.js";
import { onSaleColumnEnabled } from "../lib/on-sale-column.js";
import type { EventInsert, ScraperEvent } from "@sg-today/types";

const LISTING_URL = "https://luma.com/singapore";
const DETAIL_BASE = "https://luma.com";
const DISCOVER_API_URL = "https://api.lu.ma/discover/get-paginated-events";

// The SSR blob's first page. A SSR-only result this size means the feed was
// cut off, not that Singapore had exactly 20 events.
const SSR_PAGE_SIZE = 20;
// The API serves up to 50 per page; the whole SG feed was 32 on 2026-10-20.
const API_PAGE_LIMIT = 50;
// Safety stop for a cursor that never clears — 20 × 50 = 1000 entries is
// ~30× the observed feed.
const API_MAX_PAGES = 20;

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
      initialData?: {
        data?: {
          events?: LumaEventEntry[];
          place?: { api_id?: string | null } | null;
        };
      };
    };
  };
}

interface DiscoverPage {
  entries?: unknown;
  has_more?: boolean;
  next_cursor?: string | null;
}

/** Extract and parse the __NEXT_DATA__ JSON blob from a luma.com HTML page. */
function parseNextData(html: string): NextData {
  const m = html.match(/<script id="__NEXT_DATA__" type="application\/json">(.*?)<\/script>/s);
  if (!m) throw new Error("Luma: __NEXT_DATA__ script not found");
  return JSON.parse(m[1]) as NextData;
}

export async function fetchListing(fetchFn: typeof fetch = fetch): Promise<LumaEventEntry[]> {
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
  const html = await res.text();
  const data = parseNextData(html);
  const events = data.props?.pageProps?.initialData?.data?.events;
  if (!events) {
    throw new Error("Luma: missing props.pageProps.initialData.data.events");
  }

  const placeApiId = data.props?.pageProps?.initialData?.data?.place?.api_id;
  let apiEntries: LumaEventEntry[] | null = null;
  if (placeApiId) {
    apiEntries = await fetchDiscoverPages(placeApiId, fetchFn);
  } else {
    recordStructureWarning({
      source: "luma",
      selector: "__NEXT_DATA__ initialData.data.place.api_id",
      detail:
        "SSR blob has no place.api_id, so the paginated discover API cannot be " +
        "queried — only the SSR first page was ingested",
      url: LISTING_URL,
    });
  }

  if (apiEntries === null) {
    if (events.length >= SSR_PAGE_SIZE) {
      const detail =
        `listing truncated: SSR-only result of ${events.length} entries hit the ` +
        `${SSR_PAGE_SIZE}-entry SSR page size and the paginated API did not run — ` +
        "events past the first page are being missed";
      console.error(`[luma] ${detail}`);
      recordStructureWarning({
        source: "luma",
        selector: "__NEXT_DATA__ initialData.data.events",
        detail,
        url: LISTING_URL,
      });
    }
    return events;
  }

  // Union by api_id: API order first, then any SSR entry the API omitted.
  const seen = new Set<string>();
  const merged: LumaEventEntry[] = [];
  for (const e of [...apiEntries, ...events]) {
    const id = e.event?.api_id ?? e.api_id;
    if (seen.has(id)) continue;
    seen.add(id);
    merged.push(e);
  }
  return merged;
}

/**
 * Walk the paginated discover feed for one place. Returns null when the API
 * path failed outright (fetch rejected, non-OK, or a body without `entries`)
 * so the caller falls back to the SSR page; every such failure is recorded
 * for the digest. A partial walk (cursor stalls or the page cap is hit) keeps
 * what it collected and records a truncation warning.
 */
export async function fetchDiscoverPages(
  placeApiId: string,
  fetchFn: typeof fetch = fetch,
): Promise<LumaEventEntry[] | null> {
  const out: LumaEventEntry[] = [];
  let cursor: string | null = null;
  for (let page = 0; page < API_MAX_PAGES; page++) {
    const params = new URLSearchParams({
      discover_place_api_id: placeApiId,
      pagination_limit: String(API_PAGE_LIMIT),
    });
    if (cursor) params.set("pagination_cursor", cursor);
    const url = `${DISCOVER_API_URL}?${params}`;

    let body: DiscoverPage;
    try {
      const res = await fetchFn(url, {
        headers: { ...BROWSER_HEADERS, Accept: "application/json" },
        signal: AbortSignal.timeout(DETAIL_FETCH_TIMEOUT_MS),
      });
      if (!res.ok) {
        console.error(`[luma] discover API HTTP ${res.status} on page ${page + 1} (${url})`);
        recordFetchFailure({ source: "luma", url, status: res.status });
        return page === 0 ? null : out;
      }
      body = (await res.json()) as DiscoverPage;
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      console.error(`[luma] discover API fetch error on page ${page + 1}: ${message}`);
      recordFetchFailure({ source: "luma", url, error: message });
      return page === 0 ? null : out;
    }

    if (!Array.isArray(body?.entries)) {
      console.error(`[luma] discover API page ${page + 1} has no entries array`);
      recordStructureWarning({
        source: "luma",
        selector: "discover API entries[]",
        detail: "paginated discover response has no entries array",
        url,
        sample: JSON.stringify(body).slice(0, 300),
      });
      return page === 0 ? null : out;
    }
    out.push(...(body.entries as LumaEventEntry[]));

    if (!body.has_more) return out;
    if (!body.next_cursor) {
      recordStructureWarning({
        source: "luma",
        selector: "discover API next_cursor",
        detail: `feed truncated: has_more=true with no next_cursor after ${out.length} entries`,
        url,
      });
      return out;
    }
    cursor = body.next_cursor;
  }

  const detail = `feed truncated: has_more still true after the ${API_MAX_PAGES}-page cap (${out.length} entries)`;
  console.error(`[luma] ${detail}`);
  recordStructureWarning({
    source: "luma",
    selector: "discover API has_more",
    detail,
    url: DISCOVER_API_URL,
  });
  return out;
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
 * Best-effort and capped.
 */
export async function enrichFromDetailJsonLd(
  events: EventInsert[],
  fetchFn: typeof fetch = fetch,
): Promise<number> {
  let fetched = 0;
  let corrected = 0;
  for (const ev of events) {
    if (fetched >= DETAIL_FETCH_LIMIT) break;
    if (!ev.source_url) continue;
    fetched++;
    try {
      const res = await fetchFn(ev.source_url, {
        headers: BROWSER_HEADERS,
        signal: AbortSignal.timeout(DETAIL_FETCH_TIMEOUT_MS),
      });
      if (!res.ok) continue;
      const ld = extractEventJsonLd(await res.text());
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
      // Best-effort — skip per-event failures (timeout, 403, malformed JSON-LD).
    }
  }
  return corrected;
}

export async function scrapeLuma(): Promise<{
  found: number;
  created: number;
  updated: number;
}> {
  const rawEntries = await fetchListing();
  const entries = filterSeriesParents(rawEntries);
  console.log(`[luma] Found ${entries.length} events from the luma.com/singapore discover feed`);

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
      const parsed = parseOccurrenceText(scheduleText, scheduleText);
      if (parsed?.occurrences) {
        event._pendingOccurrences = parsed.occurrences;
      } else if (parsed?.weekdays) {
        const startDate = parsed.startDate ?? new Date(event.start_time).toISOString().slice(0, 10);
        const endDate =
          parsed.endDate ??
          (event.end_time ? new Date(event.end_time).toISOString().slice(0, 10) : startDate);
        const occs = generateOccurrences({
          startDate,
          endDate,
          weekdays: parsed.weekdays,
          startTime: parsed.startTime ?? extractTimeFromISO(event.start_time) ?? undefined,
          endTime: parsed.endTime ?? extractTimeFromISO(event.end_time) ?? undefined,
        });
        if (occs.length > 0) event._pendingOccurrences = occs;
      }
    }
  }

  const { created, updated } = await upsertEvents(allEvents);

  // Persist occurrences for recurring events (fault-tolerant per event — H5).
  await persistPendingOccurrences("luma", allEvents);

  return { found: allEvents.length, created, updated };
}
