/**
 * OnePA specific date handling.
 * Handles: date range parsing ("01 Jan 2026 - 31 Dec 2026"), sessionTime combination.
 */

import { MONTH_MAP, parseTimeRange } from "../dates/date-utils.js";
import { DAY_MAP, type ScheduleResult } from "../dates/schedule-parser.js";

export function parseOnePADate(raw: string): Date | null {
  const trimmed = raw.trim().replace(/[–—]/g, "-");
  const rangeMatch = trimmed.match(/^(\d{1,2})\s+([A-Za-z]{3})\s+(\d{4})\s*-/);
  const singleMatch = trimmed.match(/^(\d{1,2})\s+([A-Za-z]{3})\s+(\d{4})$/);
  const match = rangeMatch || singleMatch;
  if (!match) return null;
  const [, day, monStr, year] = match;
  const mon = MONTH_MAP[monStr.toLowerCase()];
  if (mon === undefined) return null;
  const d = new Date(Date.UTC(parseInt(year, 10), mon, parseInt(day, 10)));
  return isNaN(d.getTime()) ? null : d;
}

export function parseOnePAEndDate(raw: string): Date | null {
  const match = raw
    .trim()
    .replace(/[–—]/g, "-")
    .match(/-\s*(\d{1,2})\s+([A-Za-z]{3})\s+(\d{4})$/);
  if (!match) return null;
  const [, day, monStr, year] = match;
  const mon = MONTH_MAP[monStr.toLowerCase()];
  if (mon === undefined) return null;
  const d = new Date(Date.UTC(parseInt(year, 10), mon, parseInt(day, 10)));
  return isNaN(d.getTime()) ? null : d;
}

export function combineDateAndTime(date: Date, timeStr: string): string {
  const startPart = timeStr.split("-")[0].trim();
  const timeMatch = startPart.match(/^(\d{1,2}):(\d{2})\s*(AM|PM)$/i);
  if (!timeMatch) return date.toISOString();

  let hours = parseInt(timeMatch[1], 10);
  const minutes = parseInt(timeMatch[2], 10);
  const meridiem = timeMatch[3].toUpperCase();
  if (meridiem === "AM" && hours === 12) hours = 0;
  if (meridiem === "PM" && hours !== 12) hours += 12;

  const yyyy = date.getUTCFullYear();
  const mm = String(date.getUTCMonth() + 1).padStart(2, "0");
  const dd = String(date.getUTCDate()).padStart(2, "0");
  return `${yyyy}-${mm}-${dd}T${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}:00+08:00`;
}

export function parseAmPm(s: string): string | null {
  const m = s.trim().match(/^(\d{1,2}):(\d{2})\s*(AM|PM)$/i);
  if (!m) return null;
  let h = parseInt(m[1]);
  const min = parseInt(m[2]);
  if (m[3].toUpperCase() === "PM" && h !== 12) h += 12;
  if (m[3].toUpperCase() === "AM" && h === 12) h = 0;
  return `${String(h).padStart(2, "0")}:${String(min).padStart(2, "0")}`;
}

/**
 * Parse "Every Thursday, April to June 2026 | 7:30 PM - 8:30 PM"
 * Returns the next occurrence of the given weekday within the month range.
 */
// `now` is injectable so tests can pin a deterministic clock — without it,
// "next Thursday inside Apr-Jun" silently drifts out of range every time the
// week-of-year passes the last in-range weekday (e.g. running on Mon
// 2026-06-29 pushes the cursor to Thu 2026-07-02, returning null).
// Production calls pass nothing → defaults to real time.
export function parseRecurringWithMonthRange(
  text: string,
  now: Date = new Date(),
): ScheduleResult | null {
  const m = text.match(
    /every\s+((?:mon|tue|wed|thu|fri|sat|sun)\w*)\s*,\s*([A-Za-z]+)\s+to\s+([A-Za-z]+)\s+(\d{4})\s*\|\s*(.+)/i,
  );
  if (!m) return null;

  const [, dayName, startMonth, endMonth, yearStr, timePart] = m;
  const targetDow = DAY_MAP[dayName.toLowerCase()];
  if (targetDow === undefined) return null;

  const startMi = MONTH_MAP[startMonth.slice(0, 3).toLowerCase()];
  const endMi = MONTH_MAP[endMonth.slice(0, 3).toLowerCase()];
  if (startMi === undefined || endMi === undefined) return null;

  const year = parseInt(yearStr, 10);
  const range = parseTimeRange(timePart.trim());
  const start = range?.start ?? null;
  const end = range?.end ?? null;

  // Find the next occurrence of targetDow from today within the month range
  const sgtNow = new Date(now.toLocaleString("en-US", { timeZone: "Asia/Singapore" }));
  const rangeStart = new Date(year, startMi, 1);
  const rangeEnd = new Date(year, endMi + 1, 0); // last day of end month

  const searchFrom = sgtNow > rangeStart ? sgtNow : rangeStart;
  const cursor = new Date(searchFrom);
  cursor.setHours(0, 0, 0, 0);

  // Find next target day of week
  const daysAhead = (targetDow - cursor.getDay() + 7) % 7;
  cursor.setDate(cursor.getDate() + (daysAhead === 0 ? 0 : daysAhead));

  if (cursor > rangeEnd) return null; // past the range

  const date = `${cursor.getFullYear()}-${String(cursor.getMonth() + 1).padStart(2, "0")}-${String(cursor.getDate()).padStart(2, "0")}`;
  const endDate = `${rangeEnd.getFullYear()}-${String(rangeEnd.getMonth() + 1).padStart(2, "0")}-${String(rangeEnd.getDate()).padStart(2, "0")}`;

  return { start, end, date, endDate };
}

export function handle(rawText: string, _context?: Record<string, unknown>): ScheduleResult | null {
  // Format: "DD Mon YYYY - DD Mon YYYY H:MM AM - H:MM PM" (date range with time)
  const rangeMatch = rawText.match(
    /^(\d{1,2})\s+([A-Za-z]{3,9})\s+(\d{4})\s*-\s*(\d{1,2})\s+([A-Za-z]{3,9})\s+(\d{4})\s+(\d{1,2}:\d{2}\s*(?:AM|PM))(?:\s*-\s*(\d{1,2}:\d{2}\s*(?:AM|PM)))?/i,
  );
  if (rangeMatch) {
    const [, day1, mon1, year1, day2, mon2, year2, startStr, endStr] = rangeMatch;
    const mi1 = MONTH_MAP[mon1.slice(0, 3).toLowerCase()];
    const mi2 = MONTH_MAP[mon2.slice(0, 3).toLowerCase()];
    if (mi1 === undefined || mi2 === undefined) return null;
    const date = `${year1}-${String(mi1 + 1).padStart(2, "0")}-${String(parseInt(day1)).padStart(2, "0")}`;
    const endDate = `${year2}-${String(mi2 + 1).padStart(2, "0")}-${String(parseInt(day2)).padStart(2, "0")}`;
    const start = parseAmPm(startStr);
    const end = endStr ? parseAmPm(endStr) : null;
    if (!start) return null;
    return { date, start, endDate, end };
  }

  // Format: "DD Mon YYYY H:MM AM - H:MM PM"
  const match = rawText.match(
    /^(\d{1,2})\s+([A-Za-z]{3,9})\s+(\d{4})\s+(\d{1,2}:\d{2}\s*(?:AM|PM))(?:\s*-\s*(\d{1,2}:\d{2}\s*(?:AM|PM)))?/i,
  );
  if (!match) return null;

  const [, day, mon, year, startStr, endStr] = match;
  const mi = MONTH_MAP[mon.slice(0, 3).toLowerCase()];
  if (mi === undefined) return null;

  const date = `${year}-${String(mi + 1).padStart(2, "0")}-${String(parseInt(day)).padStart(2, "0")}`;
  const start = parseAmPm(startStr);
  const end = endStr ? parseAmPm(endStr) : null;
  if (!start) return null;

  return { date, start, endDate: date, end };
}
