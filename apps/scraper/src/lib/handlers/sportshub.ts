/**
 * Sports Hub (The Kallang) specific date handling.
 * Handles: parseDateString (DD Mon YYYY ranges from card HTML).
 * Detail page enrichment (DOORS OPEN, exhibition hours) stays in scraper (async fetch).
 */

import { MONTH_MAP, parseTimeToHHMM, parseTimeRange } from "../date-utils.js";
import type { ScheduleResult } from "../schedule-parser.js";

export function parseDateString(raw: string): [string | null, string | null] {
  const normalised = raw
    .replace(/[–—]/g, "-")
    .replace(/\s+/g, " ")
    .trim();

  const rangeMatch = normalised.match(
    /(\d{1,2})\s+([A-Za-z]{3})\s+(\d{4})(?:,\s*\w+)?\s*-\s*(\d{1,2})\s+([A-Za-z]{3})\s+(\d{4})/,
  );
  if (rangeMatch) {
    const [, sDay, sMon, sYear, eDay, eMon, eYear] = rangeMatch;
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

  const singleMatch = normalised.match(/(\d{1,2})\s+([A-Za-z]{3})\s+(\d{4})/);
  if (singleMatch) {
    const [, day, mon, year] = singleMatch;
    const mi = MONTH_MAP[mon.toLowerCase()];
    if (mi !== undefined) {
      const d = new Date(Date.UTC(parseInt(year, 10), mi, parseInt(day, 10)));
      if (!isNaN(d.getTime())) return [d.toISOString(), null];
    }
  }

  return [null, null];
}

export function handle(rawText: string, _context?: Record<string, unknown>): ScheduleResult | null {
  // Try to extract hours from text like "11:00AM - 10:00PM"
  const range = parseTimeRange(rawText);
  if (range) return { start: range.start, end: range.end, date: null, endDate: null };

  const single = parseTimeToHHMM(rawText);
  if (single) return { start: single, end: null, date: null, endDate: null };

  return null;
}
