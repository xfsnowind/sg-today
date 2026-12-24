/**
 * SISTIC-specific date handling.
 * Handles: parseSisticDate (DD Mon YYYY), parseDateField (ranges with year borrowing).
 * The shared schedule-parser handles event_date_notes formats.
 * The detail API enrichment stays in the scraper (async, API-specific).
 */

import { MONTH_MAP, rangeEndOrReport, ymdOrReport } from "../dates/date-utils.js";
import { NO_DATE, yearOfFirstDay, type ScheduleResult } from "../dates/schedule-parser.js";

function writtenDay(raw: string): { year: number; month: number; day: number } | null {
  const stripped = raw.replace(/^[A-Za-z]+,\s*/, "").trim();
  const match = stripped.match(/^(\d{1,2})\s+([A-Za-z]+)\s+(\d{4})$/);
  if (!match) return null;
  const [, day, mon, year] = match;
  const mi = MONTH_MAP[mon.slice(0, 3).toLowerCase()];
  if (mi === undefined) return null;
  return { year: parseInt(year, 10), month: mi, day: parseInt(day, 10) };
}

/**
 * One day of the listing, as its UTC midnight. `event` is the title that the
 * digest shows beside a day the calendar does not have; without it no day is
 * named: the caller reads the text a second time.
 */
export function parseSisticDate(raw: string, event?: string): string | null {
  return midnightOf(raw, event, ymdOrReport);
}

/** The same for the last day of a run, where "31 Apr" is 30 Apr. */
export function parseSisticRunEnd(raw: string, event?: string): string | null {
  return midnightOf(raw, event, rangeEndOrReport);
}

function midnightOf(
  raw: string,
  event: string | undefined,
  read: typeof rangeEndOrReport,
): string | null {
  const d = writtenDay(raw);
  const date = d && read(d.year, d.month, d.day, `${event}: ${raw}`, event && "sistic");
  return date && `${date}T00:00:00.000Z`;
}

export function parseDateField(
  eventDate: string | null | undefined,
  startDate: string | null | undefined,
  endDate: string | null | undefined,
  event?: string,
): [string | null, string | null] {
  // Structured fields carry explicit years from the SISTIC API and are
  // authoritative for the year. Audit 2026-06-21: 19 rows landed at year+1
  // because event_date's inferred-year heuristic beat start_date. Fix: when
  // start_date/end_date parses cleanly AND its month-day matches event_date's,
  // the structured year overrides.
  const structuredStart = startDate ? parseSisticDate(startDate, event) : null;
  const structuredEnd = endDate ? parseSisticRunEnd(endDate, event) : null;

  if (eventDate) {
    // Normalize en/em dashes so the " - " range split works consistently.
    const normalized = eventDate.replace(/[–—]/g, "-");
    const dashIdx = normalized.indexOf(" - ");
    if (dashIdx !== -1) {
      const leftRaw = normalized.slice(0, dashIdx).trim();
      const rightRaw = normalized.slice(dashIdx + 3).trim();
      const endParsed = parseSisticRunEnd(rightRaw, event);
      let startParsed = parseSisticDate(leftRaw, event);
      if (!startParsed && endParsed) {
        const last = writtenDay(rightRaw);
        const first = last && writtenDay(`${leftRaw} ${last.year}`);
        if (first) {
          const year = yearOfFirstDay(first, last);
          startParsed = parseSisticDate(`${leftRaw} ${year}`, event);
          if (year < last.year) {
            // P1a-Fix-4 (audit 2026-06-21): a prevYear correction landing >6
            // months in the past means the event_date prose is garbage
            // (typically reversed "X Oct - Y Aug 2026", real run = structured).
            // Bail to structured so enrichWithDetailTimes lifts the next session.
            if (startParsed && structuredStart && structuredEnd) {
              const sixMoAgo = Date.now() - 180 * 86400 * 1000;
              if (new Date(startParsed).getTime() < sixMoAgo) {
                return [structuredStart, structuredEnd];
              }
            }
          }
        }
      }
      // P1a-Fix-2 (audit 2026-06-21): an event_date endpoint OUTSIDE the
      // structured [start_date, end_date] window means event_date describes a
      // wider listing-pre-window window or a garbage cross-year shape prevYear
      // couldn't fix — snap it to its structured counterpart. Must run BEFORE
      // preferStructured so a snapped value picks up the structured year via
      // the month-day match path.
      let startParsedAny: string | null = startParsed;
      let endParsedAny: string | null = endParsed;
      if (structuredStart && structuredEnd) {
        if (
          startParsedAny &&
          (startParsedAny < structuredStart || startParsedAny > structuredEnd)
        ) {
          startParsedAny = structuredStart;
        }
        if (endParsedAny && (endParsedAny < structuredStart || endParsedAny > structuredEnd)) {
          endParsedAny = structuredEnd;
        }
      }
      startParsed = startParsedAny;
      const endParsedFinal = endParsedAny;
      const startOverride = preferStructured(startParsed, structuredStart);
      const endOverride = preferStructured(endParsedFinal, structuredEnd);
      if (startOverride && endOverride && endOverride < startOverride) {
        return [startOverride, null];
      }
      if (startOverride) return [startOverride, endOverride ?? null];
    }
    const single = parseSisticDate(normalized, event);
    if (single) {
      const singleOverride = preferStructured(single, structuredStart);
      return [singleOverride ?? single, null];
    }
  }

  // Fix B — when all three inputs fail, return null rather than a synthetic
  // `new Date().toISOString()`: that old fallback was indistinguishable from a
  // real "today" date and made sistic.ts queue legitimately-resolved events
  // into the autofix Set. Callers detect bottom-out via `start === null`.
  if (structuredStart && structuredEnd && structuredEnd < structuredStart) {
    return [structuredStart, null];
  }
  return [structuredStart, structuredEnd ?? null];
}

/**
 * Prefer a structured date over an event_date-derived one when both agree on
 * month-day but differ on year — the structured field is the authoritative
 * year source (always an explicit YYYY from the API).
 *
 * A month-day DISAGREEMENT returns eventDerived: sanity guard against stale
 * structured data that's probably describing a different event.
 */
function preferStructured(eventDerived: string | null, structured: string | null): string | null {
  if (!structured) return eventDerived;
  if (!eventDerived) return structured;
  // Compare month-day — chars 5-10 of YYYY-MM-DD…
  const eventMD = eventDerived.slice(5, 10);
  const structMD = structured.slice(5, 10);
  if (eventMD === structMD) return structured;
  return eventDerived;
}

/**
 * Source handler — date range from raw_date_text. Time is absent there (it
 * comes from the SISTIC detail API), so start/end times are null.
 *
 * Optional context fields carry the SISTIC API's explicit-year strings:
 * `startDate` (e.g. "Sun, 28 Sep 2025") and `endDate` ("Sun, 21 Jun 2026").
 * When present the structured year wins over event_date's end-anchored
 * inferred year — see `preferStructured` above.
 */
export function handle(rawText: string, context?: Record<string, unknown>): ScheduleResult | null {
  const startDate = (context?.startDate as string | undefined) ?? null;
  const endDate = (context?.endDate as string | undefined) ?? null;
  const [startISO, endISO] = parseDateField(rawText, startDate, endDate);
  // A first day that is not on the calendar. After a null the shared parser takes
  // the last day of the run for its start.
  if (!startISO) return startDate && writtenDay(startDate) ? NO_DATE : null;
  const date = new Date(startISO).toISOString().slice(0, 10);
  const endDateStr = endISO ? new Date(endISO).toISOString().slice(0, 10) : null;
  return { date, start: null, endDate: endDateStr, end: null };
}
