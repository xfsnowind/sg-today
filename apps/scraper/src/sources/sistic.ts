import { categorizeEvent } from "../lib/categorize.js";
import { upsertEvents } from "../lib/upsert.js";
import type { EventInsert } from "@sg-today/types";

const API_URL = "https://cms.sistic.com.sg/sistic/docroot/api/events";
const DETAIL_API_URL = "https://cms.sistic.com.sg/sistic/docroot/api/event-detail";
const PAGE_SIZE = 30; // SISTIC API max limit is 30, returns 422 for higher values
const MAX_PAGES = 11; // ceil(314/30) = 11 pages to get all events
const DETAIL_BATCH_SIZE = 5;
const MAX_DETAIL_FETCHES = 100;

const MONTH_MAP: Record<string, number> = {
  jan: 0,
  feb: 1,
  mar: 2,
  apr: 3,
  may: 4,
  jun: 5,
  jul: 6,
  aug: 7,
  sep: 8,
  oct: 9,
  nov: 10,
  dec: 11,
};

/**
 * Parse a SISTIC date string like "Wed, 30 Nov 2022" into an ISO timestamp.
 * Strips the leading day-of-week portion and parses "30 Nov 2022".
 */
function parseSisticDate(raw: string): string | null {
  // Strip optional leading "Wed, " day name prefix
  const stripped = raw.replace(/^[A-Za-z]+,\s*/, "").trim();
  const match = stripped.match(/^(\d{1,2})\s+([A-Za-z]+)\s+(\d{4})$/);
  if (!match) return null;
  const [, day, mon, year] = match;
  const mi = MONTH_MAP[mon.slice(0, 3).toLowerCase()];
  if (mi === undefined) return null;
  const d = new Date(Date.UTC(parseInt(year, 10), mi, parseInt(day, 10)));
  return isNaN(d.getTime()) ? null : d.toISOString();
}

/**
 * Parse SISTIC event_date which may be:
 *   "Wed, 30 Nov 2022"                    → single date
 *   "Wed, 30 Nov - Fri, 31 Dec 2027"      → range (year only on end)
 *   "Wed, 30 Nov 2022 - Fri, 31 Dec 2027" → range (year on both)
 *
 * Returns [start_time, end_time].
 */
function parseDateField(
  eventDate: string | null | undefined,
  startDate: string | null | undefined,
  endDate: string | null | undefined,
): [string, string | null] {
  const fallback = new Date().toISOString();

  if (eventDate) {
    // Try range split: "Wed, 30 Nov - Fri, 31 Dec 2027"
    // The separator " - " can appear between the two halves
    const dashIdx = eventDate.indexOf(" - ");
    if (dashIdx !== -1) {
      const leftRaw = eventDate.slice(0, dashIdx).trim();
      const rightRaw = eventDate.slice(dashIdx + 3).trim();

      const endParsed = parseSisticDate(rightRaw);

      // The left half may be missing the year; borrow year from the right half
      let startParsed = parseSisticDate(leftRaw);
      if (!startParsed && endParsed) {
        // Extract year from rightRaw and append to leftRaw
        const yearMatch = rightRaw.match(/\d{4}$/);
        if (yearMatch) {
          startParsed = parseSisticDate(`${leftRaw} ${yearMatch[0]}`);
        }
      }

      if (startParsed) return [startParsed, endParsed ?? null];
    }

    // Single date
    const single = parseSisticDate(eventDate);
    if (single) return [single, null];
  }

  // Fallback: use start_date / end_date fields
  const start = startDate ? parseSisticDate(startDate) : null;
  const end = endDate ? parseSisticDate(endDate) : null;
  return [start ?? fallback, end ?? null];
}

interface SisticEvent {
  id: string;
  title: string;
  alias: string;
  start_date: string;
  end_date: string;
  event_date: string;
  venue_name: string;
  primary_genre: string;
  min_price: string | null;
  max_price: string | null;
  price: string | null;
  thumb_image: string | null;
  tag_name: string | null;
}

interface SisticResponse {
  total_records: number;
  data: SisticEvent[];
}

interface SisticDetailResponse {
  event_date?: string | null; // e.g. "Sun, 5 Apr 2026, 2pm" — most reliable time source
  event_date_notes?: string | null; // HTML with detailed schedule
  publish_end_date_time?: string | null; // always 23:59, NOT event time
}

/**
 * Fetch the SISTIC event detail for a given alias and return a parsed time
 * string (HH:MM) if one can be found, otherwise null.
 */
async function fetchDetailTime(alias: string): Promise<string | null> {
  try {
    const url = `${DETAIL_API_URL}?client=1&code=${encodeURIComponent(alias)}`;
    const res = await fetch(url, {
      headers: {
        Accept: "application/json",
        "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36",
      },
    });
    if (!res.ok) return null;
    const detail = (await res.json()) as SisticDetailResponse;

    // Helper to parse time from a string like "2pm", "10.00am", "7:30pm"
    function parseTimeStr(text: string): string | null {
      // Match "2pm", "10am" (no minutes)
      const shortMatch = text.match(/\b(\d{1,2})\s*(am|pm)\b/i);
      // Match "10.00am", "7:30pm"
      const fullMatch = text.match(/(\d{1,2})[.:](\d{2})\s*(am|pm)/i);

      const m = fullMatch || shortMatch;
      if (!m) return null;

      let hours = parseInt(m[1], 10);
      const minutes = fullMatch ? parseInt(m[2], 10) : 0;
      const meridiem = (fullMatch ? m[3] : m[2]).toLowerCase();
      if (meridiem === "pm" && hours !== 12) hours += 12;
      if (meridiem === "am" && hours === 12) hours = 0;
      return `${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}`;
    }

    // 1. Try event_date field — e.g. "Sun, 5 Apr 2026, 2pm" (most reliable)
    if (detail.event_date) {
      const stripped = detail.event_date.replace(/<[^>]+>/g, " ");
      const time = parseTimeStr(stripped);
      if (time) return time;
    }

    // 2. Try event_date_notes HTML — detailed schedule with times
    if (detail.event_date_notes) {
      const stripped = detail.event_date_notes.replace(/<[^>]+>/g, " ");
      const time = parseTimeStr(stripped);
      if (time) return time;
    }

    // publish_end_date_time is always "23:59" (expiry, not event time) — skip it
  } catch {
    // swallow errors for individual detail fetches
  }
  return null;
}

/**
 * Patch the start_time of events that currently have midnight UTC time by
 * fetching the SISTIC detail API.  Processes in batches of DETAIL_BATCH_SIZE.
 */
async function enrichWithDetailTimes(
  inserts: EventInsert[],
  aliasMap: Map<string, number>,
): Promise<void> {
  // Collect events that have midnight UTC time (i.e. no time info yet)
  const candidates: { idx: number; alias: string }[] = [];
  for (const [alias, idx] of aliasMap) {
    if (candidates.length >= MAX_DETAIL_FETCHES) break;
    const ev = inserts[idx];
    // Midnight UTC → ends with "T00:00:00.000Z"
    if (ev.start_time.endsWith("T00:00:00.000Z")) {
      candidates.push({ idx, alias });
    }
  }

  console.log(`[sistic] Fetching detail times for ${candidates.length} events (midnight-UTC)`);

  for (let i = 0; i < candidates.length; i += DETAIL_BATCH_SIZE) {
    const batch = candidates.slice(i, i + DETAIL_BATCH_SIZE);
    await Promise.all(
      batch.map(async ({ idx, alias }) => {
        const timeStr = await fetchDetailTime(alias);
        if (!timeStr) return;
        // Rebuild the start_time with SGT offset (+08:00)
        const existing = inserts[idx].start_time;
        const dateObj = new Date(existing);
        const yyyy = dateObj.getUTCFullYear();
        const mm = String(dateObj.getUTCMonth() + 1).padStart(2, "0");
        const dd = String(dateObj.getUTCDate()).padStart(2, "0");
        inserts[idx].start_time = `${yyyy}-${mm}-${dd}T${timeStr}:00+08:00`;
        console.log(`[sistic] Enriched "${inserts[idx].title}" → ${inserts[idx].start_time}`);
      }),
    );
  }
}

export async function scrapeSistic(): Promise<{ found: number; created: number; updated: number }> {
  const inserts: EventInsert[] = [];
  const seen = new Set<string>();
  // Maps alias → index in inserts array, for use by enrichWithDetailTimes
  const aliasMap = new Map<string, number>();

  let page = 0;
  let totalRecords = Infinity;

  while (page < MAX_PAGES && page * PAGE_SIZE < totalRecords) {
    const offset = page * PAGE_SIZE;
    const url = `${API_URL}?client=1&first=${offset}&limit=${PAGE_SIZE}`;

    let data: SisticResponse;
    try {
      const res = await fetch(url, {
        headers: {
          Accept: "application/json",
          "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36",
        },
      });
      if (!res.ok) {
        console.warn(`[sistic] HTTP ${res.status} on page ${page + 1}`);
        break;
      }
      data = (await res.json()) as SisticResponse;
    } catch (err) {
      console.error(`[sistic] Fetch error on page ${page + 1}: ${err}`);
      break;
    }

    if (page === 0) {
      totalRecords = data.total_records ?? 0;
      console.log(`[sistic] Total records reported: ${totalRecords}`);
    }

    const events: SisticEvent[] = data.data ?? [];
    if (events.length === 0) break;

    for (const ev of events) {
      const title = (ev.title ?? "").trim().replace(/\n/g, " ").replace(/\s+/g, " ");
      if (!title) continue;

      const sourceId = ev.alias || ev.id;
      if (seen.has(sourceId)) continue;
      seen.add(sourceId);

      const [startTime, endTime] = parseDateField(ev.event_date, ev.start_date, ev.end_date);

      const priceMin =
        ev.min_price != null && ev.min_price !== "" ? parseFloat(ev.min_price) || null : null;
      const priceMax =
        ev.max_price != null && ev.max_price !== "" ? parseFloat(ev.max_price) || null : null;

      const isFree =
        ev.min_price === "0" || (ev.price != null && ev.price.toLowerCase().includes("free"));

      const description = ev.venue_name ? ev.venue_name.trim() || null : null;

      const genre = ev.primary_genre ?? "";
      aliasMap.set(sourceId, inserts.length);
      inserts.push({
        title,
        description,
        start_time: startTime,
        end_time: endTime,
        category: categorizeEvent(title, genre),
        price_min: priceMin,
        price_max: priceMax,
        is_free: isFree,
        is_sold_out: false,
        ticket_url: `https://www.sistic.com.sg/events/${sourceId}`,
        image_url: ev.thumb_image || null,
        source: "sistic",
        source_id: sourceId,
        source_url: `https://www.sistic.com.sg/events/${sourceId}`,
      } satisfies EventInsert);
    }

    console.log(
      `[sistic] Page ${page + 1}: fetched ${events.length} events (total so far: ${inserts.length})`,
    );
    page++;
  }

  if (inserts.length === 0) {
    return { found: 0, created: 0, updated: 0 };
  }

  // Enrich events that have midnight-UTC times by fetching the detail API
  await enrichWithDetailTimes(inserts, aliasMap);

  const { created, updated } = await upsertEvents(inserts);
  return { found: inserts.length, created, updated };
}
