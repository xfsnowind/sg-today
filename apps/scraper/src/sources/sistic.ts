import { categorizeEvent } from "../lib/categorize.js";
import { upsertEvents } from "../lib/upsert.js";
import type { EventInsert } from "@sg-today/types";

const API_URL = "https://cms.sistic.com.sg/sistic/docroot/api/events";
const DETAIL_API_URL = "https://cms.sistic.com.sg/sistic/docroot/api/event-detail";
const PAGE_SIZE = 30; // SISTIC API max limit is 30, returns 422 for higher values
const MAX_PAGES = 11; // ceil(314/30) = 11 pages to get all events
const DETAIL_BATCH_SIZE = 5;
const MAX_DETAIL_FETCHES = 350; // Enough to cover all ~310 events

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
export function parseSisticDate(raw: string): string | null {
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
export function parseDateField(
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
          // If borrowing the end year makes start > end, the range spans a year boundary
          // e.g. "30 Nov - 1 Jan 2027" → start should be 2026, not 2027
          if (startParsed && endParsed && startParsed > endParsed) {
            const prevYear = parseInt(yearMatch[0], 10) - 1;
            startParsed = parseSisticDate(`${leftRaw} ${prevYear}`);
          }
        }
      }

      // Final sanity check: if end_time < start_time, discard end_time
      if (startParsed && endParsed && endParsed < startParsed) {
        return [startParsed, null];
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
  // Sanity: discard end_time if it's before start_time
  if (start && end && end < start) return [start, null];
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
 * Parse a time string like "2pm", "10.00am", "7:30pm" → "HH:MM"
 */
export function parseTimeToHHMM(text: string): string | null {
  const pattern = /(\d{1,2})(?:[.:](\d{2}))?\s*(am|pm)/gi;
  const m = pattern.exec(text);
  if (!m) return null;
  let hours = parseInt(m[1], 10);
  const minutes = m[2] ? parseInt(m[2], 10) : 0;
  const meridiem = m[3].toLowerCase();
  if (meridiem === "pm" && hours !== 12) hours += 12;
  if (meridiem === "am" && hours === 12) hours = 0;
  return `${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}`;
}

export interface DetailTimeResult {
  start: string;        // "HH:MM"
  end: string | null;   // "HH:MM" or null
  date: string | null;  // "YYYY-MM-DD" — specific session date (if multi-session)
  endDate: string | null; // "YYYY-MM-DD" — last session date (for series end)
}

/** Parse a time range like "8PM to 10.30PM" or "11AM - 6PM" */
export function parseTimeRange(text: string): { start: string; end: string } | null {
  const rangePattern = /(\d{1,2}(?:[.:]\d{2})?\s*(?:am|pm))\s*(?:to|-|–)\s*(\d{1,2}(?:[.:]\d{2})?\s*(?:am|pm))/i;
  const m = rangePattern.exec(text);
  if (!m) return null;
  const start = parseTimeToHHMM(m[1]);
  const end = parseTimeToHHMM(m[2]);
  if (start && end && start !== end) return { start, end };
  return null;
}

const DAY_MAP: Record<string, number> = {
  sun: 0, sunday: 0, sundays: 0,
  mon: 1, monday: 1, mondays: 1,
  tue: 2, tuesday: 2, tuesdays: 2,
  wed: 3, wednesday: 3, wednesdays: 3,
  thu: 4, thursday: 4, thursdays: 4,
  fri: 5, friday: 5, fridays: 5,
  sat: 6, saturday: 6, saturdays: 6,
};

/**
 * Parse recurring schedule like:
 *   "Every Thursdays : 8PM to 10.30PM"
 *   "Every Fridays & Saturdays : 9PM to 11.30PM"
 *   "Thursdays to Saturdays : 9PM to 11.30PM"
 *   "Tuesdays, Thursdays & Saturdays : 10AM or 2PM"
 *
 * Returns the schedule entry matching today (or the next upcoming day).
 */
export function parseRecurringSchedule(text: string): DetailTimeResult | null {
  // Split by newline/br to get individual schedule lines
  const lines = text.split(/\n|<br\s*\/?>/).map(s =>
    s.replace(/<[^>]+>/g, " ").replace(/&amp;/g, "&").replace(/&nbsp;/g, " ").trim()
  ).filter(s => s.length > 3);

  // Get current SGT day of week (0=Sun, 6=Sat)
  const now = new Date();
  const sgtNow = new Date(now.toLocaleString("en-US", { timeZone: "Asia/Singapore" }));
  const todayDow = sgtNow.getDay();

  // Pattern: day names followed by ":" then time(s)
  // e.g., "Every Thursdays : 8PM to 10.30PM"
  // e.g., "Fri & Sat: 8pm"
  const scheduleEntries: { days: number[]; start: string; end: string | null }[] = [];

  for (const line of lines) {
    // Extract the day part (before the colon) and time part (after)
    const colonIdx = line.indexOf(":");
    if (colonIdx === -1) continue;
    const dayPart = line.slice(0, colonIdx).toLowerCase();
    const timePart = line.slice(colonIdx + 1).trim();

    // Extract day-of-week numbers from the day part
    const days: number[] = [];

    // Handle "X to Y" day ranges (e.g., "Thursdays to Saturdays")
    const rangeMatch = dayPart.match(/(\w+day\w*)\s+to\s+(\w+day\w*)/i);
    if (rangeMatch) {
      const startDay = DAY_MAP[rangeMatch[1].toLowerCase()];
      const endDay = DAY_MAP[rangeMatch[2].toLowerCase()];
      if (startDay !== undefined && endDay !== undefined) {
        for (let d = startDay; d !== (endDay + 1) % 7; d = (d + 1) % 7) {
          days.push(d);
        }
      }
    }

    // Also find individually named days
    if (days.length === 0) {
      for (const [name, dow] of Object.entries(DAY_MAP)) {
        if (name.length >= 3 && dayPart.includes(name) && !days.includes(dow)) {
          days.push(dow);
        }
      }
    }

    if (days.length === 0) continue;

    // Parse time range from the time part
    const range = parseTimeRange(timePart);
    if (range) {
      scheduleEntries.push({ days, start: range.start, end: range.end });
    } else {
      // Single time like "8PM"
      const single = parseTimeToHHMM(timePart);
      if (single) {
        scheduleEntries.push({ days, start: single, end: null });
      }
    }
  }

  if (scheduleEntries.length === 0) return null;

  // Find the entry that matches today, or the next upcoming day
  let match = scheduleEntries.find(e => e.days.includes(todayDow));
  let daysOffset = 0;

  if (!match) {
    for (let offset = 1; offset <= 7; offset++) {
      const checkDow = (todayDow + offset) % 7;
      match = scheduleEntries.find(e => e.days.includes(checkDow));
      if (match) { daysOffset = offset; break; }
    }
  }

  if (!match) match = scheduleEntries[0];

  // Compute the actual next occurrence date in SGT
  const nextDate = new Date(sgtNow);
  nextDate.setDate(nextDate.getDate() + daysOffset);
  const yyyy = nextDate.getFullYear();
  const mm = String(nextDate.getMonth() + 1).padStart(2, "0");
  const dd = String(nextDate.getDate()).padStart(2, "0");
  const nextDateStr = `${yyyy}-${mm}-${dd}`;

  return { start: match.start, end: match.end, date: nextDateStr, endDate: null };
}

/**
 * Parse multi-session schedule from event_date_notes.
 * Handles two formats:
 *   1. Specific dates: "Thu, 08 Jan 2026 7PM - 9.30PM" per <p> block
 *   2. Recurring: "Every Thursdays : 8PM to 10.30PM" (handled by parseRecurringSchedule)
 * Returns the next upcoming session.
 */
export function parseMultiSessionNotes(html: string): DetailTimeResult | null {
  const stripped = html.replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").trim();

  // First check if this is a recurring schedule (has day-of-week names + colon + time)
  if (/(?:every\s+)?(?:mon|tue|wed|thu|fri|sat|sun)\w*\s*(?:&|,|to)\s*\w*\s*:/i.test(stripped)
    || /(?:every\s+)(?:mon|tue|wed|thu|fri|sat|sun)\w*\s*:/i.test(stripped)) {
    const recurring = parseRecurringSchedule(html);
    if (recurring) return recurring;
  }

  // Otherwise, parse as specific-date sessions
  const sessions = html.split(/<\/?p[^>]*>/i).map(s =>
    s.replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ").trim()
  ).filter(s => s.length > 5);

  if (sessions.length === 0) return null;

  // Pattern 1: date + time range — "Thu, 08 Jan 2026 7PM - 9.30PM"
  const rangePattern = /(\d{1,2})\s+([A-Za-z]{3})\s+(\d{4})\s+(\d{1,2}(?:[.:]\d{2})?\s*(?:am|pm))\s*(?:to|-|–)\s*(\d{1,2}(?:[.:]\d{2})?\s*(?:am|pm))/i;
  // Pattern 2: date + single time — "Sun, 12 Apr 2026 10.30AM" or "Thu, 30 Apr 2026, 1PM"
  const singlePattern = /(\d{1,2})\s+([A-Za-z]{3})\s+(\d{4})[,\s]+(\d{1,2}(?:[.:]\d{2})?\s*(?:am|pm))/i;

  const parsed: { dateStr: string; dateMs: number; start: string; end: string | null }[] = [];

  for (const session of sessions) {
    // Try range pattern first
    const rm = rangePattern.exec(session);
    if (rm) {
      const [, day, mon, year, startRaw, endRaw] = rm;
      const mi = MONTH_MAP[mon.toLowerCase()];
      if (mi === undefined) continue;
      const d = new Date(Date.UTC(parseInt(year, 10), mi, parseInt(day, 10)));
      if (isNaN(d.getTime())) continue;
      const startTime = parseTimeToHHMM(startRaw);
      const endTime = parseTimeToHHMM(endRaw);
      if (!startTime) continue;
      const yyyy = d.getUTCFullYear();
      const mm = String(d.getUTCMonth() + 1).padStart(2, "0");
      const dd = String(d.getUTCDate()).padStart(2, "0");
      parsed.push({ dateStr: `${yyyy}-${mm}-${dd}`, dateMs: d.getTime(), start: startTime, end: endTime });
      continue;
    }
    // Fallback: single time pattern — "Sun, 12 Apr 2026 10.30AM"
    const sm = singlePattern.exec(session);
    if (sm) {
      const [, day, mon, year, timeRaw] = sm;
      const mi = MONTH_MAP[mon.toLowerCase()];
      if (mi === undefined) continue;
      const d = new Date(Date.UTC(parseInt(year, 10), mi, parseInt(day, 10)));
      if (isNaN(d.getTime())) continue;
      const startTime = parseTimeToHHMM(timeRaw);
      if (!startTime) continue;
      const yyyy = d.getUTCFullYear();
      const mm = String(d.getUTCMonth() + 1).padStart(2, "0");
      const dd = String(d.getUTCDate()).padStart(2, "0");
      parsed.push({ dateStr: `${yyyy}-${mm}-${dd}`, dateMs: d.getTime(), start: startTime, end: null });
    }
  }

  if (parsed.length === 0) return null;

  const todayMidnightUTC = new Date();
  todayMidnightUTC.setUTCHours(0, 0, 0, 0);
  const todayMs = todayMidnightUTC.getTime() - 8 * 60 * 60 * 1000;

  const upcoming = parsed.filter(s => s.dateMs >= todayMs);
  const chosen = upcoming.length > 0 ? upcoming[0] : parsed[parsed.length - 1];
  const lastSession = parsed[parsed.length - 1];

  return {
    start: chosen.start,
    end: chosen.end,
    date: chosen.dateStr,
    endDate: lastSession.dateStr,
  };
}

/**
 * Fetch the SISTIC event detail for a given alias and return parsed time(s).
 * For multi-session events, returns the next upcoming session.
 */
async function fetchDetailTime(alias: string): Promise<DetailTimeResult | null> {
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

    // 1. Try multi-session parsing from event_date_notes (most precise)
    //    Handles: "Thu, 08 Jan 2026 7PM - 9.30PM\nSat, 10 Jan 2026 4PM - 6.30PM"
    if (detail.event_date_notes) {
      const multiSession = parseMultiSessionNotes(detail.event_date_notes);
      if (multiSession) return multiSession;
    }

    // 2. Try event_date field — e.g. "Sun, 5 Apr 2026, 2pm" (single time)
    if (detail.event_date) {
      const stripped = detail.event_date.replace(/<[^>]+>/g, " ");
      const range = parseTimeRange(stripped);
      if (range) return { ...range, date: null, endDate: null };
      const single = parseTimeToHHMM(stripped);
      if (single) return { start: single, end: null, date: null, endDate: null };
    }

    // 3. Fallback: try event_date_notes as plain text (for non-multi-session formats)
    if (detail.event_date_notes) {
      const stripped = detail.event_date_notes.replace(/<[^>]+>/g, " ");
      const range = parseTimeRange(stripped);
      if (range) return { ...range, date: null, endDate: null };
      const single = parseTimeToHHMM(stripped);
      if (single) return { start: single, end: null, date: null, endDate: null };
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
        const result = await fetchDetailTime(alias);
        if (!result) return;

        // If multi-session parsing returned a specific date, use it
        // Otherwise fall back to the existing event start date
        const existing = inserts[idx].start_time;
        const dateObj = new Date(existing);
        const startDate = result.date
          ? result.date // "YYYY-MM-DD" from next upcoming session
          : `${dateObj.getUTCFullYear()}-${String(dateObj.getUTCMonth() + 1).padStart(2, "0")}-${String(dateObj.getUTCDate()).padStart(2, "0")}`;

        inserts[idx].start_time = `${startDate}T${result.start}:00+08:00`;

        // Set end_time: use the last session date (or series end) + daily end time
        if (result.end) {
          // For series end: prefer endDate from multi-session, or existing end_time
          const endDateSource = result.endDate
            ?? (inserts[idx].end_time ? (() => {
              const d = new Date(inserts[idx].end_time!);
              return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}-${String(d.getUTCDate()).padStart(2, "0")}`;
            })() : startDate);
          inserts[idx].end_time = `${endDateSource}T${result.end}:00+08:00`;
        }

        const dateInfo = result.date ? ` [session: ${result.date}]` : "";
        const endInfo = result.end ? ` (end: ${result.end})` : "";
        console.log(`[sistic] Enriched "${inserts[idx].title?.slice(0, 40)}" → ${inserts[idx].start_time}${endInfo}${dateInfo}`);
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
