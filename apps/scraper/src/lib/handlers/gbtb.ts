/**
 * Gardens by the Bay specific date handling.
 * Handles: parseDateRange from info HTML, gbb-hours span extraction.
 */

import { DateTime } from "luxon";
import {
  MONTH_MAP,
  parseTimeToHHMM,
  parseTimeRange,
  rangeEndOrReport,
  ymd,
  ymdOrReport,
} from "../dates/date-utils.js";
import { NO_DATE, readRange, type ScheduleResult } from "../dates/schedule-parser.js";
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
  /**
   * True when a day in the text is not on the calendar, or the first day of a
   * range is in the year before the only one written. The rules learned for gbtb
   * run ahead of this parser and know neither, so the scraper leaves them out.
   */
  settled?: boolean;
}

/** In front of the last day of a range, or of an "Until" date. */
const BEFORE_END = /(?:[-–]|\b(?:to|until|through|till))(?:\s|&nbsp;)*(?:[A-Za-z]{2,4},\s*)?$/i;

/**
 * `event` is the title that the digest shows beside a day the calendar does not
 * have. Without it no day is named: the caller reads the text a second time.
 */
export function parseDateRangeDetailed(raw: string, event?: string): GbtbDateResult {
  // The SGT date, held as UTC midnight like every date below. At the 03:00 SGT
  // scrape the UTC date is still yesterday, so "Every Sat" on a Sunday gave the
  // Saturday that had just ended (#121).
  const today = new Date(`${DateTime.now().setZone(SGT).toISODate()}T00:00:00.000Z`);
  const fallback = today.toISOString();
  const midnight = (day: string) => `${day}T00:00:00.000Z`;

  // A date with a day that is not on the calendar is not read, and is taken out:
  // the event keeps another date that the text gives (#598).
  let text = raw;
  let unread = false;
  const takeOut = (match: RegExpMatchArray) => {
    text = text.replace(match[0], "|");
    unread = true;
  };
  const source = event && "gbtb";
  const sample = `${event}: ${raw}`;

  // Two-edge range: hyphen, en-dash, or "to" separator. Every grammar below
  // also reads a spelled-out month ("31 March"): left unread, the pipeline's
  // shared parser takes the end date as the start.
  const RANGE =
    /(?:[A-Za-z]{2,4},\s*)?(\d{1,2})\s+([A-Za-z]{3,9})(?:\s+(\d{4}))?\s*(?:[-–]|\s+to\s+)\s*(?:[A-Za-z]{2,4},\s*)?(\d{1,2})\s+([A-Za-z]{3,9})\s+(\d{4})/;
  for (let match = text.match(RANGE); match; match = text.match(RANGE)) {
    const [, sDay, sMon, sYear, eDay, eMon, eYear] = match;
    const sMi = MONTH_MAP[sMon.slice(0, 3).toLowerCase()];
    const eMi = MONTH_MAP[eMon.slice(0, 3).toLowerCase()];
    if (sMi === undefined || eMi === undefined) break;
    const first = { year: sYear ? Number(sYear) : null, month: sMi, day: Number(sDay) };
    const last = { year: Number(eYear), month: eMi, day: Number(eDay) };
    const range = readRange(first, last, sample, source);
    if (range) {
      const asWritten =
        range.start === ymd(first.year ?? last.year, first.month, first.day) &&
        range.end === ymd(last.year, last.month, last.day);
      return {
        start: midnight(range.start),
        end: midnight(range.end),
        kind: "range",
        settled: unread || !asWritten,
      };
    }
    takeOut(match);
  }

  // Single-edge "Until/Through/Till <DD Mon YYYY>" — only end is known.
  // GBTB renders long-running exhibitions this way once they've started.
  const untilMatch = text.match(
    /\b(?:Until|Through|Till)\b\s*(?:[A-Za-z]{2,4},\s*)?(\d{1,2})\s+([A-Za-z]{3,9})\s+(\d{4})/i,
  );
  if (untilMatch) {
    const [, day, mon, year] = untilMatch;
    const mi = MONTH_MAP[mon.slice(0, 3).toLowerCase()];
    if (mi !== undefined) {
      const end = rangeEndOrReport(Number(year), mi, Number(day), sample, source);
      if (end) return { start: fallback, end: midnight(end), kind: "until" };
      takeOut(untilMatch);
    }
  }

  // Single-edge "From/Starts <DD Mon YYYY>" — only start is known.
  const fromMatch = text.match(
    /\b(?:From|Starts|Starting)\b\s*(?:[A-Za-z]{2,4},\s*)?(\d{1,2})\s+([A-Za-z]{3,9})\s+(\d{4})/i,
  );
  if (fromMatch) {
    const [, day, mon, year] = fromMatch;
    const mi = MONTH_MAP[mon.slice(0, 3).toLowerCase()];
    if (mi !== undefined) {
      const start = ymdOrReport(Number(year), mi, Number(day), sample, source);
      if (start) return { start: midnight(start), end: null, kind: "from", settled: unread };
      takeOut(fromMatch);
    }
  }

  const SINGLE = /(\d{1,2})\s+([A-Za-z]{3,9})\s+(\d{4})/;
  for (let match = text.match(SINGLE); match; match = text.match(SINGLE)) {
    const [, day, mon, year] = match;
    const mi = MONTH_MAP[mon.slice(0, 3).toLowerCase()];
    if (mi === undefined) break;
    // The end of a range whose first day was taken out is not the start.
    const isEnd = unread && BEFORE_END.test(text.slice(0, match.index));
    const start = isEnd ? null : ymdOrReport(Number(year), mi, Number(day), sample, source);
    if (start) return { start: midnight(start), end: null, kind: "single", settled: unread };
    takeOut(match);
  }

  // Nor does "Every Sat" beside such a day say when the first one is.
  if (unread) return { start: fallback, end: null, kind: "fallback", settled: true };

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
  const { start: startISO, end: endISO, kind, settled } = parseDateRangeDetailed(rawText);
  if (kind === "fallback" && settled) return NO_DATE;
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
