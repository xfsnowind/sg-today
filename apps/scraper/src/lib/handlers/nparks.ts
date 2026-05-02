/**
 * NParks specific date handling.
 * Handles: parseDateRange from event cards, time range extraction.
 */

import { MONTH_MAP } from "../date-utils.js";
import type { ScheduleResult } from "../schedule-parser.js";

export function parseDateRange(raw: string): [string, string | null] {
  const today = new Date();
  today.setUTCHours(0, 0, 0, 0);
  const fallback = today.toISOString();
  const normalised = raw
    .replace(/[–—]/g, "-")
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

  return [fallback, null];
}

export function handle(rawText: string, _context?: Record<string, unknown>): ScheduleResult | null {
  const [startISO] = parseDateRange(rawText);
  const today = new Date();
  today.setUTCHours(0, 0, 0, 0);
  // Reject fallback (today's date used when no date found)
  if (!startISO || startISO === today.toISOString()) return null;

  const dateStr = new Date(startISO).toISOString().slice(0, 10);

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

  return { date: dateStr, start, endDate: dateStr, end };
}
