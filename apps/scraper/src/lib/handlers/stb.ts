/**
 * Visit Singapore (STB) specific date handling.
 * Parses MM-DD-YYYY format from VisitSingapore API.
 */

import { ymdIfReal } from "../dates/date-utils.js";
import type { ScheduleResult } from "../dates/schedule-parser.js";

/**
 * Parse Visit Singapore date format "MM-DD-YYYY" to SGT midnight of that day,
 * the shape of a date without a time (`isSGTMidnight`). UTC midnight is 08:00
 * SGT, which every reader took for a real start time (#261).
 */
export function parseDate(raw: string): string | null {
  const match = raw.match(/^(\d{2})-(\d{2})-(\d{4})$/);
  if (!match) return null;
  const [, mm, dd, yyyy] = match;
  // `Date.UTC` has no invalid date to report: it rolls a day the calendar
  // does not have into the next month ("04-31-2026" → 1 May), and a month
  // past 12 into the next year ("15-04-2026" → 4 Mar 2027) (#269).
  const ymd = ymdIfReal(parseInt(yyyy, 10), parseInt(mm, 10) - 1, parseInt(dd, 10));
  return ymd === null ? null : `${ymd}T00:00:00+08:00`;
}

export function handle(
  _rawText: string,
  _context?: Record<string, unknown>,
): ScheduleResult | null {
  return null;
}
