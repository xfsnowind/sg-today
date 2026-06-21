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
  // Parse structured fields up-front — these carry explicit years from the
  // SISTIC API and are the authoritative source for the year.
  // Audit 2026-06-21: 19 SISTIC rows landed with year+1 because the
  // event_date inferred-year heuristic won out over the structured start_date
  // field. Resolution: when start_date (or end_date) parses cleanly AND its
  // month-day matches what we extract from event_date, override the
  // event_date year with the structured year.
  const structuredStart = startDate ? parseSisticDate(startDate) : null;
  const structuredEnd = endDate ? parseSisticDate(endDate) : null;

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
      // Prefer the structured start_date when its month-day matches the
      // event_date start. The structured field always carries an explicit
      // year, while event_date's start may have lost its year to the
      // end-anchored inferred-year heuristic.
      const startOverride = preferStructured(startParsed, structuredStart);
      const endOverride = preferStructured(endParsed, structuredEnd);
      if (startOverride && endOverride && endOverride < startOverride) {
        return [startOverride, null];
      }
      if (startOverride) return [startOverride, endOverride ?? null];
    }
    const single = parseSisticDate(normalized);
    if (single) {
      const singleOverride = preferStructured(single, structuredStart);
      return [singleOverride ?? single, null];
    }
  }

  // Fix B — return [null, null] when all three inputs failed instead of a
  // synthetic `new Date().toISOString()` fallback. The previous fallback was
  // indistinguishable from a real "today" date and caused sistic.ts to
  // queue legitimately-resolved events into the autofix Set whenever the
  // pipeline declined. Now the caller can detect bottom-out by checking
  // `start === null` and decide what to substitute.
  if (structuredStart && structuredEnd && structuredEnd < structuredStart) {
    return [structuredStart, null];
  }
  return [structuredStart, structuredEnd ?? null];
}

/**
 * Prefer a structured date over an event_date-derived date when both
 * agree on month-day but differ on year. The structured field is the
 * authoritative year source (it always has an explicit YYYY from the API).
 *
 * Returns:
 *  - structured when month-day matches but year differs (year fix)
 *  - structured when eventDerived is null (no eventDate-side date)
 *  - eventDerived when structured is null (structured field missing)
 *  - eventDerived when month-day disagrees (sanity guard against stale
 *    structured data — if month-day differs by more than 1 day, the
 *    structured field is probably about a different event)
 */
function preferStructured(eventDerived: string | null, structured: string | null): string | null {
  if (!structured) return eventDerived;
  if (!eventDerived) return structured;
  // Both available — compare month-day (chars 5-10 of YYYY-MM-DD...)
  const eventMD = eventDerived.slice(5, 10);
  const structMD = structured.slice(5, 10);
  if (eventMD === structMD) return structured;
  return eventDerived;
}

/**
 * Source handler — extracts date range from raw_date_text.
 * Time is not available in raw_date_text (comes from SISTIC detail API),
 * so start/end are returned as null for time.
 *
 * Context fields (optional, used when caller threads structured fields):
 *   - startDate: SISTIC API `start_date` (e.g. "Sun, 28 Sep 2025") — explicit year
 *   - endDate:   SISTIC API `end_date`   (e.g. "Sun, 21 Jun 2026") — explicit year
 *
 * When both are present, the structured year wins over event_date's
 * end-anchored inferred year. See `preferStructured` above.
 */
export function handle(rawText: string, context?: Record<string, unknown>): ScheduleResult | null {
  const startDate = (context?.startDate as string | undefined) ?? null;
  const endDate = (context?.endDate as string | undefined) ?? null;
  const [startISO, endISO] = parseDateField(rawText, startDate, endDate);
  if (!startISO) return null;
  const date = new Date(startISO).toISOString().slice(0, 10);
  const endDateStr = endISO ? new Date(endISO).toISOString().slice(0, 10) : null;
  return { date, start: null, endDate: endDateStr, end: null };
}
