import type { OccurrenceInsert } from "@sg-today/types";
import { ymd } from "../dates/date-utils.js";
import { fromDate, fromSGTWallClock, sgtDate, sgtInstant, toUtcIso } from "../dates/sgt-time.js";

/**
 * On how many days, today included, a run without an end is stored. The date picker of the
 * home page goes to today + 30 (`maxAheadDays`), which is 31 days. Until the 03:00 scrape
 * the rows are those of the day before, which is one more (#709).
 */
export const OPEN_RUN_DAYS = 32;

/**
 * Extract the SGT time portion (HH:MM) from an ISO timestamp.
 * Returns null if the timestamp is null/invalid or the time is midnight (no meaningful time).
 */
export function extractTimeFromISO(isoTimestamp: string | null | undefined): string | null {
  if (!isoTimestamp) return null;
  const sgt = fromDate(new Date(isoTimestamp));
  if (!sgt.isValid || (sgt.hour === 0 && sgt.minute === 0)) return null;
  return sgt.toFormat("HH:mm");
}

/**
 * The SGT date the last session of a run starts on, given the row's start
 * (the first session's start) and end (the last session's end). An end before
 * the start's time of day means the session ran past midnight. Only an end
 * before 08:00 SGT counts as that: no night runs later, and 08:00 SGT is UTC
 * midnight, which sources stamp on a date-only end.
 */
export function lastSessionDate(startIso: string, endIso: string): string {
  const startClock = sgtInstant(startIso).toFormat("HH:mm:ss.SSS");
  const end = sgtInstant(endIso);
  const endClock = end.toFormat("HH:mm:ss.SSS");
  return (endsPastMidnight(startClock, endClock) ? end.minus({ days: 1 }) : end).toFormat(
    "yyyy-MM-dd",
  );
}

/**
 * The first and the last day of a schedule. One that its text does not name is the row's own:
 * the day the row starts, and the day its last session starts.
 */
export function scheduleDays(
  row: { start_time: string; end_time?: string | null },
  named: { startDate?: string; endDate?: string },
): { startDate: string; endDate: string } {
  const startDate = named.startDate ?? sgtDate(row.start_time);
  const endDate =
    named.endDate ?? (row.end_time ? lastSessionDate(row.start_time, row.end_time) : startDate);
  return { startDate, endDate };
}

/**
 * The UTC instant a session ends, given the SGT date it starts on and its SGT
 * start and end times ("HH:MM"). The inverse of lastSessionDate, by the same
 * rule: "10pm - 2am" ends the next day (#344).
 */
export function sessionEndIso(day: string, start: string, end: string): string {
  const endInstant = fromSGTWallClock(`${sessionEndDay(day, start, end)}T${end}`);
  if (!endInstant.isValid) throw new RangeError(`Not an SGT date and time: "${day}T${end}"`);
  return toUtcIso(endInstant);
}

/** The SGT date (YYYY-MM-DD) that a session starting on `day` ends on. */
export function sessionEndDay(day: string, start: string, end: string): string {
  if (!endsPastMidnight(start, end)) return day;
  return fromSGTWallClock(`${day}T00:00`).plus({ days: 1 }).toFormat("yyyy-MM-dd");
}

/**
 * The SGT date a run ends on, from the first and last day written for it and one
 * session's times. "10pm - 2am" ends the morning after the last night (#399).
 *
 * A last day that is the day after the first reads as that morning: "31 Dec -
 * 1 Jan, 10pm - 2am" is one night. Two nights written that way therefore come
 * out one night short. Three days or more written up to the morning they end on
 * ("11 - 13 Dec, 7pm - 7.30am", two nights) come out one day long: it is written
 * like three nights. A parser that knows better sets `ScheduleResult.endDay`.
 */
export function runEndDay(firstDay: string, lastDay: string, start: string, end: string): string {
  const morningAfter = fromSGTWallClock(`${firstDay}T00:00`).plus({ days: 1 });
  if (lastDay === morningAfter.toFormat("yyyy-MM-dd")) return lastDay;
  return sessionEndDay(lastDay, start, end);
}

/** Compares the times as strings: both zero-padded, "HH:MM" or longer. */
function endsPastMidnight(startClock: string, endClock: string): boolean {
  return endClock < "08:00" && endClock < startClock;
}

export interface ExplicitDate {
  date: string;
  start: string;
  end?: string;
}

/** One session a week: every Saturday at 2pm, or with `nth` only some of a month's Saturdays. */
export interface WeeklySlot {
  /** 0 = Sunday. */
  weekday: number;
  /** [1, 3] is the 1st and the 3rd of the month. */
  nth?: number[];
  start_time: string;
  end_time: string | null;
}

export interface OccurrenceInput {
  startDate: string;
  endDate: string;
  weekdays?: number[];
  /** A week with more than one time. Replaces `weekdays`, `startTime` and `endTime`. */
  slots?: WeeklySlot[];
  nthWeekday?: { n: number[]; weekday: number };
  excludeDates?: string[];
  startTime?: string;
  endTime?: string;
  timeOverrides?: Record<string, { start: string; end: string }>;
  explicitDates?: ExplicitDate[];
}

function toDateStr(d: Date): string {
  return ymd(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
}

function getNthWeekdayOfMonth(
  year: number,
  month: number,
  weekday: number,
  n: number,
): Date | null {
  if (n === -1) {
    const lastDay = new Date(Date.UTC(year, month + 1, 0));
    for (let d = lastDay.getUTCDate(); d >= 1; d--) {
      const dt = new Date(Date.UTC(year, month, d));
      if (dt.getUTCDay() === weekday) return dt;
    }
    return null;
  }
  let count = 0;
  for (let d = 1; d <= 31; d++) {
    const dt = new Date(Date.UTC(year, month, d));
    if (dt.getUTCMonth() !== month) break;
    if (dt.getUTCDay() === weekday) {
      count++;
      if (count === n) return dt;
    }
  }
  return null;
}

export function generateOccurrences(input: OccurrenceInput): OccurrenceInsert[] {
  const { startDate, endDate, excludeDates, startTime, endTime, timeOverrides, explicitDates } =
    input;
  const excludeSet = new Set(excludeDates ?? []);
  const results: OccurrenceInsert[] = [];

  // Guard against a mis-parsed / far-future endDate expanding into tens of
  // thousands of rows: a single bad end_time (e.g. a 2099 sentinel on a
  // "Daily" event) would bloat event_occurrences and the unpaginated recurring
  // read in getEvents. Cap the span at ~12 months — real recurring events fit
  // well within a year, and each scrape re-derives from the current window.
  // The cap is hoisted above every branch so it is an INVARIANT, not a
  // weekday/nthWeekday special-case: the explicitDates branch (used by gbtb)
  // must be capped too, otherwise a bad endDate slips straight through (H4).
  const MAX_SPAN_MS = 366 * 24 * 60 * 60 * 1000;
  let start = new Date(startDate + "T00:00:00Z");
  let maxEnd = new Date(start.getTime() + MAX_SPAN_MS);

  if (explicitDates && explicitDates.length > 0) {
    for (const ed of explicitDates) {
      if (excludeSet.has(ed.date)) continue;
      if (new Date(ed.date + "T00:00:00Z").getTime() > maxEnd.getTime()) continue;
      results.push({ date: ed.date, start_time: ed.start, end_time: ed.end ?? null });
    }
    return results;
  }

  const rawEnd = new Date(endDate + "T00:00:00Z");
  if (rawEnd > maxEnd) {
    // A run longer than the cap keeps what is still ahead. Its first 366 days
    // left "Thu, 04 Dec - Sat, 30 Jan 2027" with no session from 6 Dec 2026 on,
    // and a recurring event with none ahead is nowhere on the site (#267). The
    // window ends with the run, or 366 days from today when the run goes on.
    const today = new Date(sgtDate(new Date().toISOString()) + "T00:00:00Z");
    const latestStart = Math.min(today.getTime(), rawEnd.getTime() - MAX_SPAN_MS);
    start = new Date(Math.max(start.getTime(), latestStart));
    maxEnd = new Date(start.getTime() + MAX_SPAN_MS);
  }
  const end = rawEnd > maxEnd ? maxEnd : rawEnd;

  if (input.nthWeekday) {
    const { n: nths, weekday } = input.nthWeekday;
    let current = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth(), 1));
    const endMonth = new Date(Date.UTC(end.getUTCFullYear(), end.getUTCMonth() + 1, 0));
    while (current <= endMonth) {
      const year = current.getUTCFullYear();
      const month = current.getUTCMonth();
      for (const nth of nths) {
        const date = getNthWeekdayOfMonth(year, month, weekday, nth);
        if (date && date >= start && date <= end) {
          const dateStr = toDateStr(date);
          if (!excludeSet.has(dateStr)) {
            const override = timeOverrides?.[dateStr];
            results.push({
              date: dateStr,
              start_time: override ? override.start : (startTime ?? null),
              end_time: override ? override.end : (endTime ?? null),
            });
          }
        }
      }
      current = new Date(Date.UTC(year, month + 1, 1));
    }
    return results;
  }

  if (input.slots && input.slots.length > 0) {
    for (const day = new Date(start); day <= end; day.setUTCDate(day.getUTCDate() + 1)) {
      const date = toDateStr(day);
      if (excludeSet.has(date)) continue;
      for (const slot of input.slots) {
        if (slot.weekday !== day.getUTCDay()) continue;
        if (slot.nth && !slot.nth.includes(Math.ceil(day.getUTCDate() / 7))) continue;
        results.push({ date, start_time: slot.start_time, end_time: slot.end_time });
      }
    }
    return results;
  }

  const weekdays = input.weekdays;
  if (!weekdays || weekdays.length === 0) return results;
  const weekdaySet = new Set(weekdays);
  const cursor = new Date(start);
  while (cursor <= end) {
    if (weekdaySet.has(cursor.getUTCDay())) {
      const dateStr = toDateStr(cursor);
      if (!excludeSet.has(dateStr)) {
        const override = timeOverrides?.[dateStr];
        results.push({
          date: dateStr,
          start_time: override ? override.start : (startTime ?? null),
          end_time: override ? override.end : (endTime ?? null),
        });
      }
    }
    cursor.setUTCDate(cursor.getUTCDate() + 1);
  }
  return results;
}
