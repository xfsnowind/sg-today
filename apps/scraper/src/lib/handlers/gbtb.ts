/**
 * Gardens by the Bay specific date handling.
 * Handles: parseDateRange from info HTML, gbb-hours span extraction.
 */

import { MONTH_MAP, parseTimeToHHMM, parseTimeRange } from "../date-utils.js";
import type { ScheduleResult } from "../schedule-parser.js";

export function parseDateRange(raw: string): [string, string | null] {
  const today = new Date();
  today.setUTCHours(0, 0, 0, 0);
  const fallback = today.toISOString();

  const rangeMatch = raw.match(
    /(\d{1,2})\s+([A-Za-z]{3})(?:\s+(\d{4}))?\s*[-–]\s*(\d{1,2})\s+([A-Za-z]{3})\s+(\d{4})/,
  );
  if (rangeMatch) {
    const [, sDay, sMon, sYearRaw, eDay, eMon, eYear] = rangeMatch;
    const sYear = sYearRaw ?? eYear;
    const sMi = MONTH_MAP[sMon.toLowerCase()];
    const eMi = MONTH_MAP[eMon.toLowerCase()];
    if (sMi !== undefined && eMi !== undefined) {
      const start = new Date(Date.UTC(parseInt(sYear, 10), sMi, parseInt(sDay, 10)));
      const end = new Date(Date.UTC(parseInt(eYear, 10), eMi, parseInt(eDay, 10)));
      if (!isNaN(start.getTime()) && !isNaN(end.getTime())) {
        return [start.toISOString(), end.toISOString()];
      }
    }
  }

  const singleMatch = raw.match(/(\d{1,2})\s+([A-Za-z]{3})\s+(\d{4})/);
  if (singleMatch) {
    const [, day, mon, year] = singleMatch;
    const mi = MONTH_MAP[mon.toLowerCase()];
    if (mi !== undefined) {
      const d = new Date(Date.UTC(parseInt(year, 10), mi, parseInt(day, 10)));
      if (!isNaN(d.getTime())) return [d.toISOString(), null];
    }
  }

  return [fallback, null];
}

export function handle(rawText: string, _context?: Record<string, unknown>): ScheduleResult | null {
  // Extract date from info text (may be a range like "Fri, 13 Mar - Wed, 15 Apr 2026").
  // parseDateRange returns the end date for "DD Mon - DD Mon YYYY" ranges (no year on start),
  // which matches what the GBTB scraper stores via the same singleMatch path.
  const [startISO] = parseDateRange(rawText);
  const today = new Date();
  today.setUTCHours(0, 0, 0, 0);
  const date = new Date(startISO).toISOString().slice(0, 10);

  const range = parseTimeRange(rawText);
  if (range) return { date, start: range.start, endDate: date, end: range.end };

  const single = parseTimeToHHMM(rawText);
  if (single) return { date, start: single, endDate: null, end: null };

  return { date, start: null, endDate: null, end: null };
}
