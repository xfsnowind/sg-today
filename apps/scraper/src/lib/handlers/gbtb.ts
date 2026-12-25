/**
 * Gardens by the Bay specific date handling.
 * Handles: the days of the info HTML (parseDateRangeDetailed), gbb-hours span extraction.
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
import { addDays, dayDiff, SGT, sgtDate, weekdayOf } from "../dates/sgt-time.js";
import { recordStructureWarning } from "../health/structure-warnings.js";
import { shouldGenerateOccurrences } from "../occurrences/occurrence-classifier.js";
import {
  generateOccurrences,
  OPEN_RUN_DAYS,
  scheduleDays,
} from "../occurrences/occurrence-generator.js";
import {
  type OccurrenceTextResult,
  parseOccurrenceText,
} from "../occurrences/occurrence-text-parser.js";
import { buildPendingOccurrences } from "../occurrences/pending-occurrences.js";
import { readDays } from "./natgallery-when.js";
import type { OccurrenceInsert, ScraperEvent } from "@sg-today/types";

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
 * - "daily": "Daily" or "Ongoing" and its hours, today as start
 * - "fallback": nothing parseable, today as start
 */
export type GbtbDateKind =
  | "range"
  | "until"
  | "from"
  | "single"
  | "recurring"
  | "daily"
  | "fallback";

export interface GbtbDateResult {
  start: string;
  end: string | null;
  kind: GbtbDateKind;
  /**
   * True when a day in the text is not on the calendar, the first day of a range
   * is in the year before the only one written, or the kind is "daily". The
   * rules learned for gbtb run ahead of this parser and know none of these, so
   * the scraper leaves them out.
   */
  settled?: boolean;
  /**
   * The weekdays of a week without an end, as far as this parser reads them. Unset for
   * every other text. `showsAhead` gives the shows.
   */
  weekdays?: number[];
}

const DAY = String.raw`(?:[A-Za-z]{2,4},\s*)?\d{1,2}(?:\s+[A-Za-z]{3,9})?(?:\s+\d{4})?`;
const CLOCK = String.raw`\d{1,2}(?:[.:]\d{2})?\s*[ap]m`;
const AND = String.raw`\s*(?:[-–,&]|&amp;|\bto\b|\band\b)\s*`;
/**
 * "27 Nov - 11 Dec 2026, 28 - 30 Dec: Additional show at 9.35pm": days on which an event
 * has more shows. They are not its run, and the hours are not those of its other days (#681).
 * Its groups are the days and the hours.
 */
const ADDITIONAL_SHOWS = new RegExp(
  String.raw`\b(${DAY}(?:${AND}${DAY})*)\s*:\s*additional\s+shows?\b` +
    String.raw`(?:\s+at\s+(${CLOCK}(?:${AND}${CLOCK})*))?`,
  "gi",
);
const withoutAdditionalShows = (raw: string) => raw.replace(ADDITIONAL_SHOWS, " ");

/** "Daily 7.45pm & 8.45pm" or "Ongoing 9.00am - 9.00pm", up to its first hour. */
const DAILY = new RegExp(String.raw`^\s*(?:daily|ongoing)[\s,:]+(?=${CLOCK})`, "i");
const WEEKDAY_NAME = new RegExp(String.raw`\b(?:${Object.keys(WEEKDAY_MAP).join("|")})s?\b`, "i");
/** Those in front of a day: "Thu, 31 Dec". */
const WEEKDAY_NAMES = new RegExp(String.raw`${WEEKDAY_NAME.source},?\s*`, "gi");
/**
 * "Daily" says so. "Ongoing" says only that it is on, and that is every day where no weekday
 * follows: "Ongoing 10.00am - 5.00pm Tue - Sun" is closed on Mondays.
 */
const isEveryDay = (text: string) =>
  DAILY.test(text) && (/^\s*daily/i.test(text) || !WEEKDAY_NAME.test(text));
/** "Ongoing Wed - Fri: 4.00pm", but not "Ongoing 9.00am - 9.00pm Sun Pavilion". */
const ONGOING_WEEK =
  /^\s*ongoing[\s,:]+(?:mon|tue|wed|thu|fri|sat|sun)[a-z]*\s*(?:[-–,&:\d]|to\b|and\b)/i;
/** The words of the places in the gardens, as gbtb writes them. */
const PLACE = [
  String.raw`active|american|australian|baobabs|bay|bayfront|canopy|cloud|colonnade|ficus|floral`,
  String.raw`flower|golden|imba|mediterranean|mrt|sg50|silver|south|supertree|ubs|waterfront`,
  String.raw`waterview|west|cent(?:re|er)|counter|court|dome|entrance|fantasy|field|forest|foyer`,
  String.raw`gardens?|grove|hall|lattice|lawn|meadow|plaza|room|theatre|ticketing`,
  String.raw`the|by|at|in|beside|between|outside|towards|next\s+to`,
].join("|");
/**
 * What a text may say and still be on in every week. A word that is not here can limit it:
 * "fortnightly", "from March", "No shows on Mondays".
 */
const WEEK_WORDS = new RegExp(
  String.raw`${CLOCK}|&(?:amp|nbsp);|[-–—,&:@()\s]|\b(?:every|daily|ongoing|only|ph|to|and|` +
    String.raw`(?:${Object.keys(WEEKDAY_MAP).join("|")})s?|various|timings?|locations?|${PLACE})\b`,
  "gi",
);
/** "7.45pm & 8.45pm Supertree Grove", up to the place. */
const SHOW_TIMES = new RegExp(String.raw`${CLOCK}(?:${AND}${CLOCK})+(?=[ \t]+[A-Z])`, "g");

const NAMED_DAY = String.raw`([a-z]{3,5}),\s*(\d{1,2}\s+[a-z]{3,9})`;
const NAMED_RANGE = new RegExp(String.raw`${NAMED_DAY}\s*[-–]\s*${NAMED_DAY}\s+(\d{4})\b`, "i");

/** How long an event that is over can still be in the calendar. */
const LISTED_AFTER_END_DAYS = 30;

/**
 * `text` with the year that it means: "Sat, 26 Dec - Sun, 27 Dec 2027" has both weekdays of
 * 2026 (#868). They can also be left from last year's page, and the year before would then take
 * the event off the site. So the year that is written stays when the run was over for longer
 * than `LISTED_AFTER_END_DAYS` in the year before, or is nearer to today as written. It is
 * changed in the text, not in the dates read from it, because the sessions are read from the
 * text again. `event` is the title that the digest shows.
 */
export function inYearOfWeekdays(text: string, event: string): string {
  const [range, first, from, last, to, year] = NAMED_RANGE.exec(text) ?? [];
  if (!range) return text;
  const yearBefore = String(Number(year) - 1);
  const written = readDays(`${from} - ${to} ${year}`);
  const before = readDays(`${from} - ${to} ${yearBefore}`);
  if (!written || !before) return text;
  const isOn = (day: string, name: string) => weekdayOf(day) === WEEKDAY_MAP[name.toLowerCase()];
  if (!isOn(before[0], first) || !isOn(before.at(-1)!, last)) return text;
  const today = sgtDate(new Date().toISOString());
  const daysOver = dayDiff(today, before.at(-1)!);
  if (daysOver > LISTED_AFTER_END_DAYS || daysOver >= dayDiff(written[0], today)) return text;
  recordStructureWarning({
    source: "gbtb",
    selector: `year of a run: ${event}`,
    detail: `both weekdays of a run are those of ${yearBefore}, so the site has it in that year`,
    sample: `${event}: ${range}`,
    kind: "unwritten",
  });
  return text.replace(range, range.slice(0, -year.length) + yearBefore);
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
  let text = withoutAdditionalShows(raw);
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

  const isWholeWeek = text.replace(WEEK_WORDS, "") === "";
  const reportPartWeek = () => {
    if (isWholeWeek || !source) return;
    recordStructureWarning({
      source,
      selector: `week without an end: ${event}`,
      detail:
        "only the next show is on the site, as the text says more than weekdays, hours and " +
        "a known place",
      sample: raw,
      kind: "unwritten",
    });
  };

  // Recurring weekday: "Every Thu", "Every Sat & Sun only", "Every Sat and Sun"
  const recurringMatch = raw
    .replace(/&amp;/g, "&")
    .match(/\bEvery\s+([A-Za-z]+(?:\s*[&,]\s*[A-Za-z]+|\s+and\s+[A-Za-z]+)*)/i);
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
      reportPartWeek();
      return {
        start: next.toISOString(),
        end: null,
        kind: "recurring",
        ...(isWholeWeek && { weekdays: targetDays }),
      };
    }
  }

  const isDaily = isEveryDay(text);
  if (isDaily && isWholeWeek) {
    const weekdays = [0, 1, 2, 3, 4, 5, 6];
    return { start: fallback, end: null, kind: "daily", settled: true, weekdays };
  }

  // Its hours can also stand in front of the weekdays: "Ongoing 10.00am - 5.00pm Tue - Sun".
  const isWeek = ONGOING_WEEK.test(text) || (isWholeWeek && !isDaily && DAILY.test(text));
  if (isDaily || isWeek) reportPartWeek();
  return {
    start: fallback,
    end: null,
    kind: "fallback",
    ...(isWeek && isWholeWeek && { weekdays: [] }),
  };
}

// A day of the month beside a month name ("13 Mar", "31 March"). The months are
// spelled out so that "18 Marina Gardens Drive" is not read as a date.
const DAY_AND_MONTH =
  /\b\d{1,2}\s+(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\b/i;

export function handle(rawText: string): ScheduleResult | null {
  const { start: startISO, end: endISO, kind, settled } = parseDateRangeDetailed(rawText);
  if (kind === "fallback" && settled) return NO_DATE;
  // A day this parser cannot read goes on to the pipeline's later layers and
  // the DeepSeek backstop, which can answer it.
  if (kind === "fallback" && DAY_AND_MONTH.test(rawText)) return null;
  // Text that names no day ("Ongoing", "Daily") is open every day, so it starts on
  // the scrape's SGT date, worked out again on every run. Not the backstop:
  // DeepSeek could only answer from the clock, and a confident answer is cached
  // for 60 days (#88).
  const date = startISO.slice(0, 10);
  const endDate = endISO ? new Date(endISO).toISOString().slice(0, 10) : null;

  const text = withoutAdditionalShows(rawText);
  const range = parseTimeRange(text);
  if (range) return { date, start: range.start, endDate: endDate ?? date, end: range.end };

  const single = parseTimeToHHMM(text);
  if (single) return { date, start: single, endDate, end: null };

  return { date, start: null, endDate, end: null };
}

/** The additional shows of `raw` (#868). One whose days do not read goes to the digest. */
function additionalShows(raw: string, event: string): OccurrenceInsert[] {
  return [...raw.replace(/&amp;/g, "&").matchAll(ADDITIONAL_SHOWS)].flatMap(
    ([sample, days, hours]) => {
      // "27 Nov - 11 Dec 2026, 28 - 30 Dec": the last days are of the year in front of them.
      const year = days.match(/\d{4}/g)?.at(-1);
      const dates = readDays(days.replace(WEEKDAY_NAMES, ""), year ? Number(year) : undefined);
      const clocks = (hours ?? "").match(new RegExp(CLOCK, "gi"))?.map(parseTimeToHHMM) ?? [];
      if (!dates || clocks.length === 0) {
        recordStructureWarning({
          source: "gbtb",
          selector: `additional shows: ${event}`,
          detail: "the additional shows are not on the site, as their days or hours do not read",
          sample,
          kind: "unwritten",
        });
        return [];
      }
      return dates.flatMap((date) =>
        clocks.map((start_time) => ({ date, start_time, end_time: null })),
      );
    },
  );
}

/**
 * The shows of a week without an end from today on, or null when no weekday is read. Every
 * scrape writes them again. `weekdays` adds to those that `parseOccurrenceText` reads.
 *
 * "Daily" and "Ongoing" become a week for that parser: a card would print the word "Daily"
 * in place of the time of a show. `event` is the title that the digest shows.
 */
export function showsAhead(
  raw: string,
  weekdays: number[],
  event: string,
): Pick<ScraperEvent, "is_recurring" | "recurrence_pattern" | "_pendingOccurrences"> | null {
  const text = withoutAdditionalShows(raw);
  const week = isEveryDay(text) ? text.replace(DAILY, "Mon - Sun ") : text;
  // That parser reads a list of times only from a line that says nothing else.
  const lines = week.replace(SHOW_TIMES, "$&\n");
  const parsed: OccurrenceTextResult = parseOccurrenceText(lines, lines, "gbtb") ?? {};
  const today = sgtDate(new Date().toISOString());
  const lastDay = addDays(today, OPEN_RUN_DAYS - 1);
  const shows = generateOccurrences({
    startDate: today,
    endDate: lastDay,
    weekdays: [...weekdays, ...(parsed.weekdays ?? [])],
    startTime: parsed.startTime,
    endTime: parsed.endTime,
    slots: parsed.slots,
  });
  if (shows.length === 0) return null;
  const more = additionalShows(raw, event).filter(({ date }) => date >= today && date <= lastDay);
  const at = ({ date, start_time }: OccurrenceInsert) => `${date} ${start_time}`;
  const all = [...shows, ...more].sort((a, b) => at(a).localeCompare(at(b)));
  return { is_recurring: true, recurrence_pattern: week, _pendingOccurrences: all };
}

/**
 * Marks an event as recurring when its text or its length says so, and attaches its sessions
 * unless `showsAhead` gave them. Unlike `attachPendingOccurrences` it opens a run on every day
 * of the week when the text has no "every": the weekdays of "Fri, 13 Mar - Wed, 15 Apr" belong
 * to its dates.
 */
export function attachRunSessions(event: ScraperEvent): void {
  if (event._pendingOccurrences || !shouldGenerateOccurrences(event)) return;

  const text = event.raw_date_text ?? "";
  event.is_recurring = true;
  event.recurrence_pattern = text;

  const parsed = parseOccurrenceText(text, text, "gbtb");
  if (parsed?.occurrences) {
    event._pendingOccurrences = parsed.occurrences;
    return;
  }
  if (!parsed?.startTime && !parsed?.weekdays) return;

  const days = scheduleDays(event, parsed);
  // An end without a clock time is midnight of the last day itself.
  if (event.end_time && !parsed.endTime && !parsed.endDate) days.endDate = sgtDate(event.end_time);
  const weekdays = (/every/i.test(text) && parsed.weekdays) || [0, 1, 2, 3, 4, 5, 6];
  const { startTime, endTime } = parsed;
  const sessions = startTime
    ? generateOccurrences({ ...days, weekdays, startTime, endTime, slots: parsed.slots })
    : buildPendingOccurrences(event, { ...days, weekdays });
  if (sessions?.length) event._pendingOccurrences = sessions;
}
