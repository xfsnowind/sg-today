import { categorizeEvent } from "../lib/categorize.js";
import { upsertEvents } from "../lib/upsert.js";
import { MONTH_MAP } from "../lib/date-utils.js";
import { parseTimeToHHMM as _parseTimeToHHMM, parseTimeRange as _parseTimeRange } from "../lib/date-utils.js";
import {
  parseRecurringSchedule as _parseRecurringSchedule,
  parseMultiSessionNotes as _parseMultiSessionNotes,
  type ScheduleResult,
} from "../lib/schedule-parser.js";
import type { EventInsert } from "@sg-today/types";

const API_URL = "https://cms.sistic.com.sg/sistic/docroot/api/events";
const DETAIL_API_URL = "https://cms.sistic.com.sg/sistic/docroot/api/event-detail";
const PAGE_SIZE = 30;
const MAX_PAGES = 11;
const DETAIL_BATCH_SIZE = 5;
const MAX_DETAIL_FETCHES = 350;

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

// Re-export shared time utilities for backward compatibility
export const parseTimeToHHMM = _parseTimeToHHMM;
export const parseTimeRange = _parseTimeRange;

export interface DetailTimeResult {
  start: string;        // "HH:MM"
  end: string | null;   // "HH:MM" or null
  date: string | null;  // "YYYY-MM-DD" — specific session date (if multi-session)
  endDate: string | null; // "YYYY-MM-DD" — last session date (for series end)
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
/** Extract day-of-week numbers from text containing day names */
function extractDaysFromText(text: string): number[] {
  const lower = text.toLowerCase();
  const days: number[] = [];

  // Handle "X to Y" or "X - Y" day ranges (e.g., "Tuesday to Sunday", "Tue - Sun")
  const rangeMatch = lower.match(/((?:mon|tue|wed|thu|fri|sat|sun)\w*)\s+(?:to|-|–)\s+((?:mon|tue|wed|thu|fri|sat|sun)\w*)/i);
  if (rangeMatch) {
    const startDay = DAY_MAP[rangeMatch[1]];
    const endDay = DAY_MAP[rangeMatch[2]];
    if (startDay !== undefined && endDay !== undefined) {
      for (let d = startDay; d !== (endDay + 1) % 7; d = (d + 1) % 7) {
        days.push(d);
      }
      return days;
    }
  }

  // Find individually named days
  for (const [name, dow] of Object.entries(DAY_MAP)) {
    if (name.length >= 3 && lower.includes(name) && !days.includes(dow)) {
      days.push(dow);
    }
  }
  return days;
}

export function parseRecurringSchedule(text: string): DetailTimeResult | null {
  const fullText = text.replace(/<[^>]+>/g, " ").replace(/&amp;/g, "&").replace(/&nbsp;/g, " ").replace(/\s+/g, " ").trim();

  // Get current SGT day of week (0=Sun, 6=Sat)
  const now = new Date();
  const sgtNow = new Date(now.toLocaleString("en-US", { timeZone: "Asia/Singapore" }));
  const todayDow = sgtNow.getDay();

  const scheduleEntries: { days: number[]; start: string; end: string | null }[] = [];

  // Strategy 1: Split by newline/br and parse each line as "day_part : time_part"
  const lines = text.split(/\n|<br\s*\/?>|<\/?p[^>]*>/i)
    .map(s => s.replace(/<[^>]+>/g, " ").replace(/&amp;/g, "&").replace(/&nbsp;/g, " ").trim())
    .filter(s => s.length > 3);

  for (const line of lines) {
    // Try colon-delimited: "Friday : 8PM to 10PM"
    const colonIdx = line.indexOf(":");
    if (colonIdx !== -1) {
      const dayPart = line.slice(0, colonIdx);
      const timePart = line.slice(colonIdx + 1).trim();
      const days = extractDaysFromText(dayPart);
      if (days.length > 0) {
        const range = parseTimeRange(timePart);
        if (range) { scheduleEntries.push({ days, start: range.start, end: range.end }); continue; }
        const single = parseTimeToHHMM(timePart);
        if (single) { scheduleEntries.push({ days, start: single, end: null }); continue; }
      }
    }

    // Try comma-delimited: "Friday, 2PM to 5PM" or "Saturday and Sunday 1PM to 4PM"
    // Split on day-name boundaries
    const dayTimePattern = /(?:every\s+)?((?:mon|tue|wed|thu|fri|sat|sun)\w*(?:\s+(?:and|&)\s+(?:mon|tue|wed|thu|fri|sat|sun)\w*)*)[,\s]+(\d{1,2}(?:[.:]\d{2})?\s*(?:am|pm)(?:\s*(?:to|-|–)\s*\d{1,2}(?:[.:]\d{2})?\s*(?:am|pm))?)/gi;
    let dtMatch;
    while ((dtMatch = dayTimePattern.exec(line)) !== null) {
      const days = extractDaysFromText(dtMatch[1]);
      const timeText = dtMatch[2];
      if (days.length > 0) {
        const range = parseTimeRange(timeText);
        if (range) { scheduleEntries.push({ days, start: range.start, end: range.end }); }
        else {
          const single = parseTimeToHHMM(timeText);
          if (single) { scheduleEntries.push({ days, start: single, end: null }); }
        }
      }
    }
  }

  // Strategy 2: Handle "Closed on Mondays" — compute all 7 days minus closed days
  const closedMatch = fullText.match(/closed\s+(?:on\s+)?((?:mon|tue|wed|thu|fri|sat|sun)\w*(?:\s*(?:,|&|and)\s*(?:mon|tue|wed|thu|fri|sat|sun)\w*)*)/i);
  if (closedMatch && scheduleEntries.length === 0) {
    const closedDays = extractDaysFromText(closedMatch[1]);
    // Open days = all 7 days minus closed days
    const openDays = [0, 1, 2, 3, 4, 5, 6].filter(d => !closedDays.includes(d));
    const range = parseTimeRange(fullText);
    const time = range ?? (parseTimeToHHMM(fullText) ? { start: parseTimeToHHMM(fullText)!, end: null } : null);
    if (openDays.length > 0 && time) {
      scheduleEntries.push({ days: openDays, start: time.start, end: "end" in time ? (time as { start: string; end: string }).end : null });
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
 * Parse grouped-date format without explicit year:
 *   "27 Mar & 24 Jul: 7.30pm"
 *   "28 Mar & 25 Jul: 2pm, 5pm & 7.30pm"
 * Infers year from event_date field. Each line expands to multiple sessions.
 */
function parseGroupedDates(
  html: string,
  eventDateYears: number[],
): { dateStr: string; dateMs: number; start: string }[] {
  const lines = html.split(/\n|<br\s*\/?>|<\/?p[^>]*>/i)
    .map(s => s.replace(/<[^>]+>/g, " ").replace(/&amp;/g, "&").replace(/&nbsp;/g, " ").trim())
    .filter(s => s.length > 3);

  const results: { dateStr: string; dateMs: number; start: string }[] = [];

  // Pattern: "27 Mar & 24 Jul: 7.30pm" or "28 Mar & 25 Jul: 2pm, 5pm & 7.30pm"
  // Date part (before colon): one or more "DD Mon" joined by "&"
  // Time part (after colon): one or more times joined by "," and "&"
  for (const line of lines) {
    const colonIdx = line.indexOf(":");
    if (colonIdx === -1) continue;
    const datePart = line.slice(0, colonIdx).trim();
    const timePart = line.slice(colonIdx + 1).trim();

    // Extract dates: "27 Mar & 24 Jul" → [{day:27,mon:"mar"}, {day:24,mon:"jul"}]
    const dateMatches = [...datePart.matchAll(/(\d{1,2})\s+([A-Za-z]{3})/g)];
    if (dateMatches.length === 0) continue;

    // Extract first time from time part (for start_time)
    const firstTime = parseTimeToHHMM(timePart);
    if (!firstTime) continue;

    // Expand each date with inferred year
    for (const dm of dateMatches) {
      const day = parseInt(dm[1], 10);
      const mi = MONTH_MAP[dm[2].toLowerCase()];
      if (mi === undefined) continue;

      // Try each possible year from event_date, pick the one that makes a valid future date
      let bestDate: Date | null = null;
      for (const year of eventDateYears) {
        const d = new Date(Date.UTC(year, mi, day));
        if (!isNaN(d.getTime())) {
          bestDate = d;
          break;
        }
      }
      if (!bestDate) continue;

      const yyyy = bestDate.getUTCFullYear();
      const mm = String(bestDate.getUTCMonth() + 1).padStart(2, "0");
      const dd = String(bestDate.getUTCDate()).padStart(2, "0");
      results.push({ dateStr: `${yyyy}-${mm}-${dd}`, dateMs: bestDate.getTime(), start: firstTime });
    }
  }

  return results.sort((a, b) => a.dateMs - b.dateMs);
}

/**
 * Parse multi-session schedule from event_date_notes.
 * Handles three formats:
 *   1. Specific dates: "Thu, 08 Jan 2026 7PM - 9.30PM" per <p> block
 *   2. Recurring: "Every Thursdays : 8PM to 10.30PM" (handled by parseRecurringSchedule)
 *   3. Grouped dates: "27 Mar & 24 Jul: 7.30pm" (no year, inferred from eventDate)
 * Returns the next upcoming session.
 */
export function parseMultiSessionNotes(html: string, eventDate?: string): DetailTimeResult | null {
  const stripped = html.replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").trim();

  // Check if this is a recurring/day-of-week schedule.
  // Detect patterns like: "Every Saturdays: 2PM", "Tuesday - Sunday : 11AM",
  // "Friday, 2PM to 5PM Saturday and Sunday 1PM to 4PM", "Closed on Mondays"
  const hasDayNames = /(?:every\s+)?(?:mon|tue|wed|thu|fri|sat|sun)\w*\s*(?:[,:&]|to\s|and\s|-\s)/i.test(stripped);
  const hasClosedPattern = /closed\s+(?:on\s+)?(?:mon|tue|wed|thu|fri|sat|sun)/i.test(stripped);
  if (hasDayNames || hasClosedPattern) {
    const recurring = parseRecurringSchedule(html);
    if (recurring) return recurring;
  }

  // Check for grouped-date format: "27 Mar & 24 Jul: 7.30pm" (no year in dates)
  // Detected by: "DD Mon & DD Mon:" pattern without a 4-digit year before the colon
  if (/\d{1,2}\s+[A-Za-z]{3}\s*&\s*\d{1,2}\s+[A-Za-z]{3}\s*:/.test(stripped)) {
    // Extract years from event_date field
    const yearMatches = eventDate ? [...eventDate.matchAll(/(\d{4})/g)].map(m => parseInt(m[1], 10)) : [];
    if (yearMatches.length === 0) yearMatches.push(new Date().getUTCFullYear());
    const uniqueYears = [...new Set(yearMatches)].sort();

    const grouped = parseGroupedDates(html, uniqueYears);
    if (grouped.length > 0) {
      const todayMidnightUTC = new Date();
      todayMidnightUTC.setUTCHours(0, 0, 0, 0);
      const todayMs = todayMidnightUTC.getTime() - 8 * 60 * 60 * 1000;
      const upcoming = grouped.filter(s => s.dateMs >= todayMs);
      const chosen = upcoming.length > 0 ? upcoming[0] : grouped[grouped.length - 1];
      const last = grouped[grouped.length - 1];
      return { start: chosen.start, end: null, date: chosen.dateStr, endDate: last.dateStr };
    }
  }

  // Otherwise, parse as specific-date sessions
  const sessions = html.split(/<\/?p[^>]*>/i).map(s =>
    s.replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ").trim()
  ).filter(s => s.length > 5);

  if (sessions.length === 0) return null;

  // Pattern 1: date + time range — "Thu, 08 Jan 2026 7PM - 9.30PM"
  const rangePatternG = /(\d{1,2})\s+([A-Za-z]{3})\s+(\d{4})\s+(\d{1,2}(?:[.:]\d{2})?\s*(?:am|pm))\s*(?:to|-|–)\s*(\d{1,2}(?:[.:]\d{2})?\s*(?:am|pm))/gi;
  // Pattern 2: date + single time — "Sun, 12 Apr 2026 10.30AM" or "Thu, 30 Apr 2026, 1PM"
  const singlePatternG = /(\d{1,2})\s+([A-Za-z]{3})\s+(\d{4})[,\s]+(\d{1,2}(?:[.:]\d{2})?\s*(?:am|pm))/gi;

  const parsed: { dateStr: string; dateMs: number; start: string; end: string | null }[] = [];

  for (const session of sessions) {
    // Try range pattern first (matchAll to catch multiple per line)
    let foundRange = false;
    for (const rm of session.matchAll(rangePatternG)) {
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
      foundRange = true;
    }
    if (foundRange) continue;

    // Fallback: single time pattern (matchAll for multiple sessions in one <p>)
    for (const sm of session.matchAll(singlePatternG)) {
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
      const multiSession = parseMultiSessionNotes(detail.event_date_notes, detail.event_date ?? undefined);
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

        const existing = inserts[idx].start_time;
        const dateObj = new Date(existing);
        const existingDateStr = `${dateObj.getUTCFullYear()}-${String(dateObj.getUTCMonth() + 1).padStart(2, "0")}-${String(dateObj.getUTCDate()).padStart(2, "0")}`;

        // Determine the start date:
        // - If multi-session/recurring returned a specific date, use it
        // - But if the event's original date is in the FUTURE, keep it (only apply time)
        //   This prevents future musicals (CATS Oct 29) from being moved to "next Tuesday"
        const nowMs = Date.now();
        let startDate: string;
        if (result.date) {
          const originalMs = dateObj.getTime();
          if (originalMs > nowMs) {
            // Event hasn't started yet — keep original date, just apply time
            startDate = existingDateStr;
          } else {
            startDate = result.date;
          }
        } else {
          startDate = existingDateStr;
        }

        inserts[idx].start_time = `${startDate}T${result.start}:00+08:00`;

        // Set end_time: use the last session date (or series end) + daily end time
        if (result.end) {
          const endDateSource = result.endDate
            ?? (inserts[idx].end_time ? (() => {
              const d = new Date(inserts[idx].end_time!);
              return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}-${String(d.getUTCDate()).padStart(2, "0")}`;
            })() : startDate);
          inserts[idx].end_time = `${endDateSource}T${result.end}:00+08:00`;
        }

        // Fix B: If end_time is same-day midnight UTC and now BEFORE start,
        // it's a date-only marker that's now inverted — clear it
        if (inserts[idx].end_time) {
          const newStart = new Date(inserts[idx].start_time).getTime();
          const newEnd = new Date(inserts[idx].end_time!).getTime();
          if (newEnd <= newStart) {
            inserts[idx].end_time = null;
          }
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
        raw_date_text: ev.event_date ?? null,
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

  // Filter out expired events (end_time in the past)
  const nowMs = Date.now();
  const validInserts = inserts.filter((e) => {
    if (!e.end_time) return true; // no end → keep
    return new Date(e.end_time).getTime() > nowMs;
  });
  const expired = inserts.length - validInserts.length;
  if (expired > 0) console.log(`[sistic] Filtered out ${expired} expired events`);

  const { created, updated } = await upsertEvents(validInserts);
  return { found: validInserts.length, created, updated };
}
