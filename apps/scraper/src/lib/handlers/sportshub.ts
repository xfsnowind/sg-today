/**
 * Sports Hub (The Kallang) specific date handling.
 * Handles: parseDateString (DD Mon YYYY ranges from card HTML).
 * Detail page enrichment (DOORS OPEN, exhibition hours) stays in scraper (async fetch).
 */

import { MONTH_MAP } from "../date-utils.js";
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

  // Compact same-month range: "DD - DD Mon YYYY" (e.g. "22 - 24 May 2026, Friday to Sunday")
  const compactRange = normalised.match(/(\d{1,2})\s*-\s*(\d{1,2})\s+([A-Za-z]{3})\s+(\d{4})/);
  if (compactRange) {
    const [, startDay, endDay, mon, year] = compactRange;
    const mi = MONTH_MAP[mon.toLowerCase()];
    if (mi !== undefined) {
      const startDate = new Date(Date.UTC(parseInt(year, 10), mi, parseInt(startDay, 10)));
      const endDate = new Date(Date.UTC(parseInt(year, 10), mi, parseInt(endDay, 10)));
      if (!isNaN(startDate.getTime()) && !isNaN(endDate.getTime())) {
        return [startDate.toISOString(), endDate.toISOString()];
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
  // Extract date from formats like "3 May 2026, Sunday" or "11 & 12 Apr 2026, Saturday & Sunday"
  // Time is not in raw_date_text — comes from detail page
  const [startISO, endISO] = parseDateString(rawText);
  if (!startISO) return null;

  const date = new Date(startISO).toISOString().slice(0, 10);
  const endDate = endISO ? new Date(endISO).toISOString().slice(0, 10) : null;
  return { date, start: null, endDate, end: null };
}
