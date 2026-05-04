/**
 * SISTIC-specific date handling.
 * Handles: parseSisticDate (DD Mon YYYY), parseDateField (ranges with year borrowing).
 * The shared schedule-parser handles event_date_notes formats.
 * The detail API enrichment stays in the scraper (async, API-specific).
 */

import { MONTH_MAP } from "../date-utils.js";
import type { ScheduleResult } from "../schedule-parser.js";

export function parseSisticDate(raw: string): string | null {
  const stripped = raw.replace(/^[A-Za-z]+,\s*/, "").trim();
  const match = stripped.match(/^(\d{1,2})\s+([A-Za-z]+)\s+(\d{4})$/);
  if (!match) return null;
  const [, day, mon, year] = match;
  const mi = MONTH_MAP[mon.slice(0, 3).toLowerCase()];
  if (mi === undefined) return null;
  const d = new Date(Date.UTC(parseInt(year, 10), mi, parseInt(day, 10)));
  return isNaN(d.getTime()) ? null : d.toISOString();
}

export function parseDateField(
  eventDate: string | null | undefined,
  startDate: string | null | undefined,
  endDate: string | null | undefined,
): [string | null, string | null] {
  if (eventDate) {
    // Normalize en/em dashes to ASCII hyphen so range splitting works consistently
    const normalized = eventDate.replace(/[–—]/g, "-");
    const dashIdx = normalized.indexOf(" - ");
    if (dashIdx !== -1) {
      const leftRaw = normalized.slice(0, dashIdx).trim();
      const rightRaw = normalized.slice(dashIdx + 3).trim();
      const endParsed = parseSisticDate(rightRaw);
      let startParsed = parseSisticDate(leftRaw);
      if (!startParsed && endParsed) {
        const yearMatch = rightRaw.match(/\d{4}$/);
        if (yearMatch) {
          startParsed = parseSisticDate(`${leftRaw} ${yearMatch[0]}`);
          if (startParsed && endParsed && startParsed > endParsed) {
            const prevYear = parseInt(yearMatch[0], 10) - 1;
            startParsed = parseSisticDate(`${leftRaw} ${prevYear}`);
          }
        }
      }
      if (startParsed && endParsed && endParsed < startParsed) {
        return [startParsed, null];
      }
      if (startParsed) return [startParsed, endParsed ?? null];
    }
    const single = parseSisticDate(normalized);
    if (single) return [single, null];
  }

  // Fix B — return [null, null] when all three inputs failed instead of a
  // synthetic `new Date().toISOString()` fallback. The previous fallback was
  // indistinguishable from a real "today" date and caused sistic.ts to
  // queue legitimately-resolved events into the autofix Set whenever the
  // pipeline declined. Now the caller can detect bottom-out by checking
  // `start === null` and decide what to substitute.
  const start = startDate ? parseSisticDate(startDate) : null;
  const end = endDate ? parseSisticDate(endDate) : null;
  if (start && end && end < start) return [start, null];
  return [start, end ?? null];
}

/**
 * Source handler — extracts date range from raw_date_text.
 * Time is not available in raw_date_text (comes from SISTIC detail API),
 * so start/end are returned as null for time.
 */
export function handle(rawText: string, _context?: Record<string, unknown>): ScheduleResult | null {
  const [startISO, endISO] = parseDateField(rawText, null, null);
  if (!startISO) return null;
  const date = new Date(startISO).toISOString().slice(0, 10);
  const endDate = endISO ? new Date(endISO).toISOString().slice(0, 10) : null;
  return { date, start: null, endDate, end: null };
}
