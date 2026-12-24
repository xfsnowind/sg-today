/**
 * National Gallery-specific date handling.
 * Handles "Now till DD Mon YYYY" pattern + standard ranges via shared utility.
 */

import { MONTH_MAP, parseDateRangeString } from "../dates/date-utils.js";
import type { ScheduleResult } from "../dates/schedule-parser.js";

/**
 * Parse a National Gallery date string.
 * Patterns:
 *   "Now till 23 Aug 2026"   → start = today, end = 23 Aug 2026
 *   "1 Apr – 23 Aug 2026"    → standard range (shared utility)
 *   "23 Aug 2026"             → single date (shared utility)
 */
export function parseDateString(raw: string): [string, string | null] {
  const today = new Date();
  today.setUTCHours(0, 0, 0, 0);
  const nowIso = today.toISOString();

  const normalised = raw.replace(/[–—]/g, "-").trim();

  // "Now till DD Mon YYYY"
  const nowTillMatch = normalised.match(
    /^now\s+(?:till|to|-)\s+(\d{1,2})\s+([A-Za-z]{3})\s+(\d{4})/i,
  );
  if (nowTillMatch) {
    const [, day, monStr, year] = nowTillMatch;
    const mon = MONTH_MAP[monStr.toLowerCase()];
    if (mon !== undefined) {
      const end = new Date(Date.UTC(parseInt(year, 10), mon, parseInt(day, 10)));
      if (!isNaN(end.getTime())) return [nowIso, end.toISOString()];
    }
    return [nowIso, null];
  }

  // Standard ranges — delegate to shared utility
  return parseDateRangeString(raw);
}

export function handle(
  _rawText: string,
  _context?: Record<string, unknown>,
): ScheduleResult | null {
  return null;
}
