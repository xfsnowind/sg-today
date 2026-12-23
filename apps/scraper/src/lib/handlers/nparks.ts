/**
 * NParks specific date handling.
 * Handles: parseDateRange from event cards, time range extraction.
 */

import { MONTH_MAP } from "../dates/date-utils.js";
import type { ScheduleResult } from "../dates/schedule-parser.js";

/**
 * The card's start and end dates, each as UTC midnight of its calendar date,
 * or null when the text names no date this reads. Null, not a stand-in date:
 * `handle()` could not tell today's date from a card that starts on it (#271).
 */
export function parseDateRange(raw: string): [string, string | null] | null {
  const normalised = raw
    .replace(/[–—]/g, "-")
    // Strip weekday prefixes ("Mon, ", "Sat, ", "Sunday, " etc.) so the
    // range regex below sees "DD Mon YYYY - DD Mon YYYY" cleanly. Real
    // NParks raw_date_text always carries weekday prefixes (e.g.
    // "Wed, 06 May 2026 - Thu, 03 Sep 2026 05:00AM - 12:00AM"), which
    // previously fell through to singleMatch and lost the end date.
    .replace(
      /\b(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun)(?:day|nesday|sday|urday|riday|esday)?\.?,?\s+/gi,
      "",
    )
    .replace(/\s+/g, " ")
    .trim();

  const rangeMatch = normalised.match(
    /(\d{1,2})\s+([A-Za-z]{3})\s+(\d{4})\s*-\s*(\d{1,2})\s+([A-Za-z]{3})\s+(\d{4})/,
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

  return null;
}

export function handle(rawText: string, _context?: Record<string, unknown>): ScheduleResult | null {
  const range = parseDateRange(rawText);
  if (!range) return null;
  const [startISO, endISO] = range;

  const dateStr = new Date(startISO).toISOString().slice(0, 10);
  const endDateStr = endISO ? new Date(endISO).toISOString().slice(0, 10) : dateStr;

  // Extract time range: "09:00AM - 10:00AM" or "9AM - 4PM"
  const timeMatch = rawText.match(
    /(\d{1,2}(?::\d{2})?\s*(?:AM|PM))\s*[-–]\s*(\d{1,2}(?::\d{2})?\s*(?:AM|PM))/i,
  );

  function parseAmPm(s: string): string | null {
    const m = s.match(/(\d{1,2})(?::(\d{2}))?\s*(AM|PM)/i);
    if (!m) return null;
    let h = parseInt(m[1]);
    const min = m[2] ? parseInt(m[2]) : 0;
    // Guard: skip meridiem adjustment when input already 24-hour
    // (e.g. NParks listings sometimes surface "18:00 PM" verbatim →
    // without this we'd add 12 → hour 30 → ISO out-of-range).
    if (h <= 12) {
      if (m[3].toUpperCase() === "PM" && h !== 12) h += 12;
      if (m[3].toUpperCase() === "AM" && h === 12) h = 0;
    }
    if (h > 23) h = 23;
    if (h < 0) h = 0;
    return `${String(h).padStart(2, "0")}:${String(min).padStart(2, "0")}`;
  }

  const start = timeMatch ? parseAmPm(timeMatch[1]) : null;
  const end = timeMatch ? parseAmPm(timeMatch[2]) : null;

  return { date: dateStr, start, endDate: endDateStr, end };
}
