/**
 * Gardens by the Bay specific date handling.
 * Handles: parseDateRange from info HTML, gbb-hours span extraction.
 */

import { DateTime } from "luxon";
import { MONTH_MAP, parseTimeToHHMM, parseTimeRange } from "../dates/date-utils.js";
import type { ScheduleResult } from "../dates/schedule-parser.js";
import { SGT } from "../dates/sgt-time.js";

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

/**
 * Detailed parse result. `kind` distinguishes single-edge phrasings so the
 * scraper can decide whether to overwrite a historical start_time on re-scrape.
 *
 * - "range": both edges parsed (start + end)
 * - "until": only end-edge parsed ("Until 30 Jun 2026") — start is today-fallback,
 *   scraper should preserve any existing start_time in DB
 * - "from": only start-edge parsed ("From 13 Feb 2026") — end is null
 * - "single": a single bare date — start only
 * - "recurring": every-weekday phrase
 * - "fallback": nothing parseable, today as start
 */
export type GbtbDateKind = "range" | "until" | "from" | "single" | "recurring" | "fallback";

export interface GbtbDateResult {
  start: string;
  end: string | null;
  kind: GbtbDateKind;
}

export function parseDateRangeDetailed(raw: string): GbtbDateResult {
  // The SGT date, held as UTC midnight like every date below. At the 03:00 SGT
  // scrape the UTC date is still yesterday, so "Every Sat" on a Sunday gave the
  // Saturday that had just ended (#121).
  const today = new Date(`${DateTime.now().setZone(SGT).toISODate()}T00:00:00.000Z`);
  const fallback = today.toISOString();

  // Two-edge range: hyphen, en-dash, or "to" separator. Every grammar below
  // also reads a spelled-out month ("31 March"): left unread, the pipeline's
  // shared parser takes the end date as the start.
  const rangeMatch = raw.match(
    /(?:[A-Za-z]{2,4},\s*)?(\d{1,2})\s+([A-Za-z]{3,9})(?:\s+(\d{4}))?\s*(?:[-–]|\s+to\s+)\s*(?:[A-Za-z]{2,4},\s*)?(\d{1,2})\s+([A-Za-z]{3,9})\s+(\d{4})/,
  );
  if (rangeMatch) {
    const [, sDay, sMon, sYearRaw, eDay, eMon, eYear] = rangeMatch;
    const sYear = sYearRaw ?? eYear;
    const sMi = MONTH_MAP[sMon.slice(0, 3).toLowerCase()];
    const eMi = MONTH_MAP[eMon.slice(0, 3).toLowerCase()];
    if (sMi !== undefined && eMi !== undefined) {
      const start = new Date(Date.UTC(parseInt(sYear, 10), sMi, parseInt(sDay, 10)));
      const end = new Date(Date.UTC(parseInt(eYear, 10), eMi, parseInt(eDay, 10)));
      if (!isNaN(start.getTime()) && !isNaN(end.getTime())) {
        return { start: start.toISOString(), end: end.toISOString(), kind: "range" };
      }
    }
  }

  // Single-edge "Until/Through/Till <DD Mon YYYY>" — only end is known.
  // GBTB renders long-running exhibitions this way once they've started.
  const untilMatch = raw.match(
    /\b(?:Until|Through|Till)\b\s*(?:[A-Za-z]{2,4},\s*)?(\d{1,2})\s+([A-Za-z]{3,9})\s+(\d{4})/i,
  );
  if (untilMatch) {
    const [, day, mon, year] = untilMatch;
    const mi = MONTH_MAP[mon.slice(0, 3).toLowerCase()];
    if (mi !== undefined) {
      const d = new Date(Date.UTC(parseInt(year, 10), mi, parseInt(day, 10)));
      if (!isNaN(d.getTime())) {
        return { start: fallback, end: d.toISOString(), kind: "until" };
      }
    }
  }

  // Single-edge "From/Starts <DD Mon YYYY>" — only start is known.
  const fromMatch = raw.match(
    /\b(?:From|Starts|Starting)\b\s*(?:[A-Za-z]{2,4},\s*)?(\d{1,2})\s+([A-Za-z]{3,9})\s+(\d{4})/i,
  );
  if (fromMatch) {
    const [, day, mon, year] = fromMatch;
    const mi = MONTH_MAP[mon.slice(0, 3).toLowerCase()];
    if (mi !== undefined) {
      const d = new Date(Date.UTC(parseInt(year, 10), mi, parseInt(day, 10)));
      if (!isNaN(d.getTime())) {
        return { start: d.toISOString(), end: null, kind: "from" };
      }
    }
  }

  const singleMatch = raw.match(/(\d{1,2})\s+([A-Za-z]{3,9})\s+(\d{4})/);
  if (singleMatch) {
    const [, day, mon, year] = singleMatch;
    const mi = MONTH_MAP[mon.slice(0, 3).toLowerCase()];
    if (mi !== undefined) {
      const d = new Date(Date.UTC(parseInt(year, 10), mi, parseInt(day, 10)));
      if (!isNaN(d.getTime())) {
        return { start: d.toISOString(), end: null, kind: "single" };
      }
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
      return { start: next.toISOString(), end: null, kind: "recurring" };
    }
  }

  return { start: fallback, end: null, kind: "fallback" };
}

/** Backward-compatible tuple wrapper. Prefer parseDateRangeDetailed for new callers. */
export function parseDateRange(raw: string): [string, string | null] {
  const r = parseDateRangeDetailed(raw);
  return [r.start, r.end];
}

// A day of the month beside a month name ("13 Mar", "31 March"). The months are
// spelled out so that "18 Marina Gardens Drive" is not read as a date.
const DAY_AND_MONTH =
  /\b\d{1,2}\s+(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\b/i;

export function handle(rawText: string, _context?: Record<string, unknown>): ScheduleResult | null {
  const { start: startISO, end: endISO, kind } = parseDateRangeDetailed(rawText);
  // A day this parser cannot read goes on to the pipeline's later layers and
  // the DeepSeek backstop, which can answer it.
  if (kind === "fallback" && DAY_AND_MONTH.test(rawText)) return null;
  // Text that names no day ("Ongoing", "Daily") is open every day, so it goes on
  // the scrape's SGT date, worked out again on every run. Not the backstop:
  // DeepSeek could only answer from the clock, and a confident answer is cached
  // for 60 days (#88).
  const date = startISO.slice(0, 10);
  const endDate = endISO ? new Date(endISO).toISOString().slice(0, 10) : null;

  const range = parseTimeRange(rawText);
  if (range) return { date, start: range.start, endDate: endDate ?? date, end: range.end };

  const single = parseTimeToHHMM(rawText);
  if (single) return { date, start: single, endDate, end: null };

  return { date, start: null, endDate, end: null };
}
