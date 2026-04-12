/**
 * OnePA specific date handling.
 * Handles: date range parsing ("01 Jan 2026 - 31 Dec 2026"), sessionTime combination.
 */

import { MONTH_MAP } from "../date-utils.js";
import type { ScheduleResult } from "../schedule-parser.js";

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
