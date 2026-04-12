/**
 * Gardens by the Bay specific date handling.
 * Handles: parseDateRange from info HTML, gbb-hours span extraction.
 */

import { MONTH_MAP, parseTimeToHHMM, parseTimeRange } from "../date-utils.js";
import type { ScheduleResult } from "../schedule-parser.js";

const WEEKDAY_MAP: Record<string, number> = {
  sun: 0,
  sunday: 0,
  mon: 1,
  monday: 1,
  tue: 2,
  tues: 2,
  tuesday: 2,
  wed: 3,
  wednesday: 3,
  thu: 4,
  thurs: 4,
  thursday: 4,
  fri: 5,
  friday: 5,
  sat: 6,
  saturday: 6,
};

export function parseDateRange(raw: string): [string, string | null] {
  const today = new Date();
  today.setUTCHours(0, 0, 0, 0);
  const fallback = today.toISOString();

  const rangeMatch = raw.match(
    /(?:[A-Za-z]{2,4},\s*)?(\d{1,2})\s+([A-Za-z]{3})(?:\s+(\d{4}))?\s*[-–]\s*(?:[A-Za-z]{2,4},\s*)?(\d{1,2})\s+([A-Za-z]{3})\s+(\d{4})/,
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

  // Recurring weekday: "Every Thu", "Every Thursday", "Every Thursdays"
  const recurringMatch = raw.match(/\bEvery\s+([A-Za-z]+)/i);
  if (recurringMatch) {
    const dayKey = recurringMatch[1].toLowerCase();
    const targetDay = WEEKDAY_MAP[dayKey] ?? WEEKDAY_MAP[dayKey.replace(/s$/, "")];
    if (targetDay !== undefined) {
      const daysAhead = (targetDay - today.getUTCDay() + 7) % 7;
      const next = new Date(today.getTime() + daysAhead * 86400000);
      return [next.toISOString(), null];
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
