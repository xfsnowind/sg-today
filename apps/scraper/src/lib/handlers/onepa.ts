/**
 * OnePA specific date handling.
 * Handles: date range parsing ("01 Jan 2026 - 31 Dec 2026"), sessionTime combination.
 */

import { MONTH_MAP } from "../date-utils.js";
import type { ScheduleResult } from "../schedule-parser.js";

export function parseOnePADate(raw: string): Date | null {
  const trimmed = raw.trim();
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
  const match = raw.trim().match(/-\s*(\d{1,2})\s+([A-Za-z]{3})\s+(\d{4})$/);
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

export function handle(
  _rawText: string,
  _context?: Record<string, unknown>,
): ScheduleResult | null {
  return null;
}
