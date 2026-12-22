/**
 * Visit Singapore (STB) specific date handling.
 * Parses MM-DD-YYYY format from VisitSingapore API.
 */

import type { ScheduleResult } from "../schedule-parser.js";
import { fromSGTWallClock, toUtcIso } from "../sgt-time.js";

/**
 * Parse Visit Singapore date format "MM-DD-YYYY" to the SGT midnight of that
 * day, the date-only shape `isSGTMidnight` reads. UTC midnight is 08:00 SGT,
 * which every reader took for a real start time (#261).
 *
 * Month and day are added to 1 January, so an out-of-range value rolls over
 * as `Date.UTC` did ("15-04-2026" is 4 March 2027); rejecting it is #269.
 */
export function parseDate(raw: string): string | null {
  const match = raw.match(/^(\d{2})-(\d{2})-(\d{4})$/);
  if (!match) return null;
  const [, mm, dd, yyyy] = match;
  const day = fromSGTWallClock(`${yyyy}-01-01`).plus({
    months: Number(mm) - 1,
    days: Number(dd) - 1,
  });
  return toUtcIso(day);
}

export function handle(
  _rawText: string,
  _context?: Record<string, unknown>,
): ScheduleResult | null {
  return null;
}
