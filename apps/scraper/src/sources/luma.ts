/**
 * lu.ma / luma.com scraper — Singapore event discovery.
 *
 * Data shape: luma.com/singapore is a Next.js page whose `__NEXT_DATA__`
 * hydration blob carries the listing at
 *   props.pageProps.initialData.data.events  // array of entries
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
import { upsertEvents, upsertOccurrences } from "../lib/upsert.js";
import { parseOccurrenceText } from "../lib/occurrence-text-parser.js";
import { generateOccurrences, extractTimeFromISO } from "../lib/occurrence-generator.js";
import { shouldGenerateOccurrences } from "../lib/occurrence-classifier.js";
import { extractEventJsonLd } from "../lib/jsonld-extractor.js";
import { SGTODAY_UA } from "../lib/fetch.js";
import { supabase } from "../lib/supabase.js";
import type { EventInsert, ScraperEvent } from "@sg-today/types";

const LISTING_URL = "https://luma.com/singapore";
const DETAIL_BASE = "https://luma.com";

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
        };
      };
    };
  };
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
  // forever — and because runFastScrapers awaits Promise.allSettled, that would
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
  return events;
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
  console.log(`[luma] Found ${entries.length} events from luma.com/singapore`);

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

  for (const ev of allEvents) {
    const pending = ev._pendingOccurrences;
    if (pending?.length && ev.source_id) {
      const { data } = await supabase
        .from("events")
        .select("id")
        .eq("source", "luma")
        .eq("source_id", ev.source_id)
        .single();
      if (data?.id) await upsertOccurrences(data.id, pending);
    }
  }

  return { found: allEvents.length, created, updated };
}
