/**
 * NParks specific date handling.
 * Handles: parseDateRange from event cards, time range extraction.
 */

import { MONTH_MAP, ymdOrReport } from "../dates/date-utils.js";
import { NO_DATE, readRange, type ScheduleResult } from "../dates/schedule-parser.js";

/**
 * The card's start and end dates, each as UTC midnight of its calendar date,
 * or null when the text names no date this reads. Null, not a stand-in date:
 * `handle()` could not tell today's date from a card that starts on it (#271).
 *
 * `event` is the title that the digest shows beside a day the calendar does not
 * have. Without it no day is named: the caller reads the text a second time.
 */
export function parseDateRange(raw: string, event?: string): [string, string | null] | null {
  const source = event && "nparks";
  const sample = `${event}: ${raw}`;
  const midnight = (day: string) => `${day}T00:00:00.000Z`;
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
      const first = { year: Number(sYear), month: sMi, day: Number(sDay) };
      const last = { year: Number(eYear), month: eMi, day: Number(eDay) };
      const range = readRange(first, last, sample, source);
      return range && [midnight(range.start), midnight(range.end)];
    }
  }

  const singleMatch = normalised.match(/(\d{1,2})\s+([A-Za-z]{3})\s+(\d{4})/);
  if (singleMatch) {
    const [, day, mon, year] = singleMatch;
    const mi = MONTH_MAP[mon.toLowerCase()];
    if (mi !== undefined) {
      const date = ymdOrReport(Number(year), mi, Number(day), sample, source);
      return date === null ? null : [midnight(date), null];
    }
  }

  return null;
}

export function handle(rawText: string, _context?: Record<string, unknown>): ScheduleResult | null {
  const range = parseDateRange(rawText);
  if (!range) {
    // Only a day the calendar does not have is written like this and not read.
    const written = rawText.match(/\d{1,2}\s+([A-Za-z]{3})\s+\d{4}/);
    return written && written[1].toLowerCase() in MONTH_MAP ? NO_DATE : null;
  }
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
