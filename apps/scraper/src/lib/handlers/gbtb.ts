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

  // Recurring weekday: "Every Thu", "Every Sat & Sun only", "Every Sat and Sun"
  const recurringMatch = raw.match(
    /\bEvery\s+([A-Za-z]+(?:\s*[&,]\s*[A-Za-z]+|\s+and\s+[A-Za-z]+)*)/i,
  );
  if (recurringMatch) {
    // Extract all weekday names from the match (e.g., "Sat & Sun" → ["sat", "sun"])
    const parts = recurringMatch[1].split(/\s*[&,]\s*|\s+and\s+/i);
    const targetDays: number[] = [];
    for (const part of parts) {
      const key = part.trim().toLowerCase();
      const day = WEEKDAY_MAP[key] ?? WEEKDAY_MAP[key.replace(/s$/, "")];
      if (day !== undefined) targetDays.push(day);
    }
    if (targetDays.length > 0) {
      // Pick the nearest valid weekday (including today)
      let minAhead = 7;
      for (const target of targetDays) {
        const ahead = (target - today.getUTCDay() + 7) % 7;
        if (ahead < minAhead) minAhead = ahead;
      }
      const next = new Date(today.getTime() + minAhead * 86400000);
      return [next.toISOString(), null];
    }
  }

  return [fallback, null];
}

export function handle(rawText: string, _context?: Record<string, unknown>): ScheduleResult | null {
  const [startISO, endISO] = parseDateRange(rawText);
  const date = new Date(startISO).toISOString().slice(0, 10);
  const endDate = endISO ? new Date(endISO).toISOString().slice(0, 10) : null;

  const range = parseTimeRange(rawText);
  if (range) return { date, start: range.start, endDate: endDate ?? date, end: range.end };

  const single = parseTimeToHHMM(rawText);
  if (single) return { date, start: single, endDate, end: null };

  return { date, start: null, endDate, end: null };
}
