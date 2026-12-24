import { isDeepStrictEqual } from "node:util";
import type { OccurrenceInsert, SchedulePattern, SchedulePatternByDay } from "@sg-today/types";
import {
  MONTH_MAP,
  MONTH_RE,
  rangeEndOrReport,
  ymd,
  ymdIfReal,
  ymdOrReport,
} from "../dates/date-utils.js";
import { generateOccurrences, type WeeklySlot } from "./occurrence-generator.js";
import {
  DAY_MAP,
  groupedSessionYear,
  readRange,
  weekdayBefore,
  yearBesideDay,
  yearOfFirstDay,
} from "../dates/schedule-parser.js";
import { dayDiff, sgtDate, weekdayOf } from "../dates/sgt-time.js";
import { recordStructureWarning } from "../health/structure-warnings.js";

export interface OccurrenceTextResult {
  occurrences?: OccurrenceInsert[];
  weekdays?: number[];
  /** The first time the text names. The whole week's when `slots` is unset. */
  startTime?: string;
  endTime?: string;
  /** Every weekly session, when the text gives the week more than one time (#336). */
  slots?: WeeklySlot[];
  startDate?: string;
  endDate?: string;
  /**
   * I4 — structured schema.org Schedule when the parser recognises a
   * cadence ("Every Tuesday 8pm", "Daily", "Last Friday of the month").
   * EXPLICIT / GROUPED formats with concrete one-off dates leave this
   * `undefined` — the occurrence rows are the canonical source of truth.
   * A week with `slots` has a pattern of its days without a time, as a pattern
   * holds one time and the site prints it on every session. It has none when it
   * is open all seven days.
   */
  schedulePattern?: SchedulePattern;
}

/** Map JS Date weekday (0=Sun..6=Sat) to schema.org byDay code. */
const WEEKDAY_TO_BYDAY: SchedulePatternByDay[] = ["SU", "MO", "TU", "WE", "TH", "FR", "SA"];

function weekdaysToByDay(weekdays: number[]): SchedulePatternByDay[] {
  return weekdays.map((w) => WEEKDAY_TO_BYDAY[w]).filter((d): d is SchedulePatternByDay => !!d);
}

/**
 * Detect the schema.org repeatFrequency from the surrounding prose. The
 * weekday array alone can't distinguish "Every Friday" (P1W) from
 * "Last Friday of the month" (P1M) — the cadence comes from the wording.
 *
 *   - "fortnight" / "every other week" / "bi-weekly" → P2W
 *   - "of the month" / "monthly" / ordinal weeks ("2nd Friday") → P1M
 *   - "daily" / "every day" / no weekdays + a time → P1D
 *   - everything else with at least one weekday → P1W
 */
function detectFrequency(text: string, weekdays: number[]): SchedulePattern["repeatFrequency"] {
  const lower = text.toLowerCase();
  if (/\b(?:fortnight|fortnightly|bi[-\s]?weekly|every other week)\b/.test(lower)) return "P2W";
  if (
    /\bof the month\b|\bmonthly\b|\b(?:first|second|third|fourth|last|1st|2nd|3rd|4th)\s+(?:and\s+)?(?:first|second|third|fourth|last|1st|2nd|3rd|4th\s+)?(?:mon|tue|wed|thu|fri|sat|sun)/.test(
      lower,
    )
  )
    return "P1M";
  if (weekdays.length === 0 && /\b(?:daily|every day)\b/.test(lower)) return "P1D";
  return "P1W";
}

/**
 * Build a SchedulePattern from a recognised RECURRING parse result.
 * Returns `undefined` when no structured cadence can be derived
 * (e.g. weekday-less and no "daily" wording).
 */
function buildSchedulePattern(
  text: string,
  weekdays: number[],
  startTime: string | null,
  endTime: string | null,
): SchedulePattern | undefined {
  const freq = detectFrequency(text, weekdays);
  if (freq === "P1D" && weekdays.length === 0) {
    const sp: SchedulePattern = {
      repeatFrequency: "P1D",
      scheduleTimezone: "Asia/Singapore",
    };
    if (startTime) sp.startTime = startTime;
    if (endTime) sp.endTime = endTime;
    return sp;
  }
  if (weekdays.length === 0) return undefined;
  // A weekly pattern naming all 7 days IS a daily pattern — e.g. GBTB
  // two-band opening hours ("Mon–Thu: … / Fri–Sun & PH: …") whose union
  // covers the whole week. P1D without byDay renders as "Daily" instead of
  // an "Every Mon, Tue, …" mouthful.
  if (freq === "P1W" && weekdays.length === 7) {
    const sp: SchedulePattern = {
      repeatFrequency: "P1D",
      scheduleTimezone: "Asia/Singapore",
    };
    if (startTime) sp.startTime = startTime;
    if (endTime) sp.endTime = endTime;
    return sp;
  }
  const sp: SchedulePattern = {
    repeatFrequency: freq,
    byDay: weekdaysToByDay(weekdays),
    scheduleTimezone: "Asia/Singapore",
  };
  if (startTime) sp.startTime = startTime;
  if (endTime) sp.endTime = endTime;
  return sp;
}

/**
 * Parse time strings to "HH:MM".
 * Handles: "4PM", "7.30pm", "4:15PM", "10.30AM", "10:00 AM", "6:30pm", "12pm", "1pm"
 * The key variations are:
 *   - Optional space before AM/PM: "10:00 AM" vs "10:00AM"
 *   - Dot or colon as minute separator: "7.30pm" vs "7:30pm"
 *   - No minutes: "4PM"
 */
function parseTimeToHHMM(t: string): string | null {
  const m = t.trim().match(/^(\d{1,2})(?:[.:](\d{2}))?\s*(AM|PM)$/i);
  if (!m) return null;
  let hours = parseInt(m[1], 10);
  const mins = m[2] ? parseInt(m[2], 10) : 0;
  if (hours > 23 || mins > 59) return null; // "25PM", "12.75PM" (#635)
  const ampm = m[3].toUpperCase();
  if (ampm === "PM" && hours < 12) hours += 12;
  if (ampm === "AM" && hours === 12) hours = 0;
  return `${String(hours).padStart(2, "0")}:${String(mins).padStart(2, "0")}`;
}

/** Time token pattern used in regexes — matches "4PM", "7.30pm", "4:15PM", "10:00 AM" */
const TIME_TOKEN = String.raw`\d{1,2}(?:[.:]\d{2})?\s*[AaPp][Mm]`;

/** Looser time token that also matches "12:30" without AM/PM suffix */
const TIME_TOKEN_LOOSE = String.raw`\d{1,2}(?:[.:]\d{2})?\s*(?:[AaPp][Mm])?`;

/** Parse time that may lack AM/PM — returns HH:MM or null. Without AM/PM treats as 24h. */
function parseTimeLoose(t: string): string | null {
  // First try standard AM/PM parse
  const standard = parseTimeToHHMM(t);
  if (standard) return standard;
  // Try without AM/PM: "12:30" or "6:30"
  const m = t.trim().match(/^(\d{1,2})[.:](\d{2})$/);
  if (!m) return null;
  const hours = parseInt(m[1], 10);
  const mins = parseInt(m[2], 10);
  if (hours > 23 || mins > 59) return null;
  return `${String(hours).padStart(2, "0")}:${String(mins).padStart(2, "0")}`;
}

/** Where a day stands. */
interface DayPlace {
  /** The whole text and the scraper that read it, for the digest. */
  text: string;
  source?: string;
  /** The day's own line, times included. It joins `dropped` when there is no such day. */
  line?: string;
  dropped?: string[];
}

function parseDateStr(
  dayStr: string,
  monthStr: string,
  yearStr: string,
  { text, source, line, dropped }: DayPlace,
): string | null {
  const month = MONTH_MAP[monthStr.toLowerCase().slice(0, 3)];
  if (month === undefined) return null;
  // The calendar decides: "29 Feb 2027" was written to `event_occurrences.date`,
  // a DATE column that refuses it, and took the whole event's sessions with
  // it (#269).
  const date = ymdOrReport(+yearStr, month, +dayStr, text, source);
  if (!date && line) dropped?.push(line);
  return date;
}

/** Clean day name: "thursdays" → "thursday", "suns" → "sun" */
function cleanDayName(name: string): string {
  return name.toLowerCase().replace(/days$/i, "day").replace(/s$/i, "");
}

/** Day name regex fragment for use in larger patterns */
const DAY_NAME_RE = String.raw`mon(?:day)?s?|tue(?:sday)?s?|wed(?:nesday)?s?|thu(?:r(?:sday)?)?s?|fri(?:day)?s?|sat(?:urday)?s?|sun(?:day)?s?`;

const NAMES_A_MONTH = new RegExp(String.raw`\b(${MONTH_RE})\b`, "i");

/**
 * EXPLICIT-WITH-TIME-LIST format: a single date followed by a colon and a
 * comma/&-separated list of times — emits one occurrence per (date, time).
 * Example: "Saturday, 12 Jul 2026: 10am, 1pm & 4pm" → 3 occurrences on Jul 12.
 * Multiple lines stack: each "Day, DD Mon YYYY: TIME, TIME" line yields its
 * own set. Must run before tryParseExplicit because the colon between year
 * and time list would otherwise prevent that branch from matching.
 */
function tryParseExplicitWithTimeList(
  text: string,
  dropped: string[],
  source?: string,
): OccurrenceInsert[] | null {
  // Match "[Day,] DD Mon YYYY: TIME[, TIME, & TIME ...]" — the colon
  // distinguishes this from the bare-time EXPLICIT branch. Single-time
  // entries are allowed so a mixed schedule like
  //   "Sat, 01 Aug 2026: 9.30AM, 11.30AM & 2.30PM
  //    Wed, 05 Aug 2026: 11.30AM"
  // produces occurrences for every line.
  const re = new RegExp(
    String.raw`(?:\w{3,9},?\s+)?(\d{1,2})\s+(\w{3})\s+(\d{4})\s*:\s*` +
      String.raw`((?:${TIME_TOKEN})(?:\s*[,&]\s*(?:${TIME_TOKEN}))*)`,
    "gi",
  );
  const results: OccurrenceInsert[] = [];
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) !== null) {
    const date = parseDateStr(m[1], m[2], m[3], { text, source, line: m[0], dropped });
    if (!date) continue;
    const timesPart = m[4];
    const timeRe = new RegExp(TIME_TOKEN, "gi");
    let tm: RegExpExecArray | null;
    while ((tm = timeRe.exec(timesPart)) !== null) {
      const start = parseTimeToHHMM(tm[0]);
      if (!start) continue;
      results.push({ date, start_time: start, end_time: null });
    }
  }
  return results.length > 0 ? results : null;
}

/**
 * EXPLICIT format: individual date+time per session.
 * Handles: separate <p>, <br>-separated, with/without comma, "to"/"-"/"–" separators,
 * &nbsp; entities, colon times (4:15PM), dot times (2.30PM), start-only times.
 *
 * `lastDay` is the "DD Mon YYYY" on which the run of `eventDate` ends. In "Mon, 1
 * Mar - Fri, 30 Apr 2027 9AM - 9PM" it stands beside a time and is no session.
 */
function tryParseExplicit(
  text: string,
  source?: string,
  lastDay?: string,
): OccurrenceInsert[] | null {
  const re = new RegExp(
    String.raw`(?:\w{3},?\s+)?(\d{1,2})\s+(\w{3})\s+(\d{4}),?\s*(${TIME_TOKEN})(?:\s*(?:to|[-–])\s*(${TIME_TOKEN}))?`,
    "gi",
  );
  const results: OccurrenceInsert[] = [];
  const noSuchDay: RegExpExecArray[] = [];
  let listed = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) !== null) {
    const start = parseTimeToHHMM(m[4]);
    const end = m[5] ? parseTimeToHHMM(m[5]) : null;
    if (!start || MONTH_MAP[m[2].toLowerCase()] === undefined) continue;
    listed++;
    const date = parseDateStr(m[1], m[2], m[3], { text });
    if (date) results.push({ date, start_time: start, end_time: end });
    else noSuchDay.push(m);
  }
  // Two sessions make a list, counting one on a day that does not exist: the
  // other is still real ("Sun, 28 Feb 2027 8PM, Mon, 29 Feb 2027 8PM").
  const isList = listed >= 2 && results.length > 0;
  for (const [, day, month, year] of noSuchDay) {
    // `parseDateRangeFromEventDate` reads the end of a run, and names it (#598).
    if (!isList && `${day} ${month} ${year}` === lastDay) continue;
    parseDateStr(day, month, year, { text, source });
  }
  return isList ? results : null;
}

/**
 * Extract weekday numbers from a "days part" string.
 * Handles lists ("Mon, Thu & Fri"), ranges ("Tue - Fri", "Wed to Sun"),
 * and "and" connectors ("Friday and Saturday").
 */
export function extractWeekdaysFromDaysPart(daysPart: string): number[] {
  const weekdays: number[] = [];
  const lower = daysPart.toLowerCase();

  // Extract explicitly named days
  const dayNameRe = new RegExp(String.raw`\b(${DAY_NAME_RE})\b`, "gi");
  const dayNames = lower.match(dayNameRe);
  if (dayNames) {
    for (const dn of dayNames) {
      const num = DAY_MAP[cleanDayName(dn)];
      if (num !== undefined && !weekdays.includes(num)) weekdays.push(num);
    }
  }

  // Handle "to" / "-" ranges between days: "Tue to Fri" → [2,3,4,5].
  // En/em dashes included — GBTB opening-hours prose writes "Mon–Thu".
  const rangeRe = new RegExp(String.raw`(${DAY_NAME_RE})\s*(?:to|[-–—])\s*(${DAY_NAME_RE})`, "gi");
  let rm: RegExpExecArray | null;
  while ((rm = rangeRe.exec(lower)) !== null) {
    const from = DAY_MAP[cleanDayName(rm[1])];
    const to = DAY_MAP[cleanDayName(rm[2])];
    if (from !== undefined && to !== undefined) {
      let d = from;
      while (true) {
        if (!weekdays.includes(d)) weekdays.push(d);
        if (d === to) break;
        d = (d + 1) % 7;
      }
    }
  }

  return weekdays;
}

/**
 * "Every Thursdays : 8PM to 10.30PM", "Mon & Tue: 1pm", "Friday, 2PM to 5PM", and en-dash
 * day ranges with an optional public-holiday suffix: "Mon–Thu: 10.00am - 7.00pm", "Fri–Sun
 * & PH: 10.00am - 8.00pm" (GBTB opening hours — without the en-dash in the connector set,
 * the range's trailing day alone matched and "Botero" showed as "Every Thu").
 */
const DAYS_COLON_TIME = new RegExp(
  String.raw`(?:every\s+(?:(?:first|second|third|fourth|last|1st|2nd|3rd|4th)\s+(?:and\s+)?)*)?` +
    String.raw`((?:${DAY_NAME_RE})(?:\s*(?:,|&|and|to|[-–—])\s*(?:(?:first|second|third|fourth|last|1st|2nd|3rd|4th)\s+(?:and\s+)?)*(?:${DAY_NAME_RE}))*)` +
    String.raw`(?:\s+of\s+the\s+month)?` +
    String.raw`(?:\s*\([^)]*\))?` + // skip parenthesized clauses like "(1 January 2026 to 30 June 2026)"
    String.raw`(?:\s*&\s*PH)?` + // "Fri–Sun & PH" — public holidays ride along with the day range
    String.raw`\s*[,:]\s*(${TIME_TOKEN})(?:\s*(?:to|[-–])\s*(${TIME_TOKEN}))?`,
  "gi",
);
/** Without a colon or comma: "Saturday and Sunday 1PM to 4PM". */
const DAYS_TIME = new RegExp(
  String.raw`(?:every\s+)?` +
    String.raw`((?:${DAY_NAME_RE})(?:\s*(?:and|&|,)\s*(?:${DAY_NAME_RE}))*)` +
    String.raw`\s+(${TIME_TOKEN})(?:\s*(?:to|[-–])\s*(${TIME_TOKEN}))?`,
  "gi",
);
/** A hyphenated day range: "Mon-Fri 6:30pm-9:30pm". */
const DAY_RANGE_TIME = new RegExp(
  String.raw`((?:${DAY_NAME_RE})\s*-\s*(?:${DAY_NAME_RE}))` +
    String.raw`\s+(${TIME_TOKEN})(?:\s*(?:to|[-–])\s*(${TIME_TOKEN}))?`,
  "gi",
);
/** "7pm - 8pm", with no day beside it. */
const TIME_RANGE = new RegExp(String.raw`(${TIME_TOKEN})\s*(?:to|[-–])\s*(${TIME_TOKEN})`, "gi");
/** "Every 2nd Friday of the month", "Last Friday of the month": the time is elsewhere. */
const ORDINAL_DAYS = new RegExp(
  String.raw`(?:every\s+)?(?:(?:first|second|third|fourth|last|1st|2nd|3rd|4th)\s+(?:and\s+)?)+` +
    String.raw`((?:${DAY_NAME_RE})(?:\s*(?:and|&|,)\s*(?:${DAY_NAME_RE}))*)` +
    String.raw`(?:\s+of\s+the\s+month)?`,
  "gi",
);
/** The first time lacks its AM/PM: "Every Tuesday and Friday, 12:30 - 1pm". */
const DAYS_LOOSE_TIME = new RegExp(
  String.raw`(?:every\s+)?` +
    String.raw`((?:${DAY_NAME_RE})(?:\s*(?:,|&|and|to|-)\s*(?:${DAY_NAME_RE}))*)` +
    String.raw`\s*[,:]\s*(${TIME_TOKEN_LOOSE})\s*(?:to|[-–])\s*(${TIME_TOKEN})`,
  "gi",
);

/**
 * RECURRING format: weekday pattern + time slots.
 * Handles all real API variations including:
 *   "Every Thursdays : 8PM to 10.30PM", "Tue - Fri: 7.30pm",
 *   "Every Saturday, 2PM - 3PM", "Saturday and Sunday 1PM to 4PM",
 *   "Mon-Fri 6:30pm-9:30pm, Sat 10am-1pm, closed Sun/PH",
 *   "Every 2nd Friday of the month, 7:00 PM - 9:45 PM",
 *   "Every Second and Fourth Saturday of the Month (...), 7:30 AM - 8:30 AM",
 *   "Last Friday of the month, 10:00 AM - 12:00 PM",
 *   "Wednesdays, 10:00 AM - 11:00 AM",
 *   "7pm - 8pm, Excluding 1 May 2026 (Labour Day)"
 */
function tryParseRecurring(
  text: string,
): { weekdays: number[]; startTime: string | null; endTime: string | null } | null {
  type Time = string | null;
  const week = { weekdays: [] as number[], startTime: null as Time, endTime: null as Time };
  let found = false;
  /** One match: its days join the week, and the first time that the text names is the week's. */
  const add = (weekdays: number[], startTime: Time, endTime: Time) => {
    found = true;
    week.weekdays.push(...weekdays.filter((w) => !week.weekdays.includes(w)));
    if (week.startTime || !startTime) return;
    week.startTime = startTime;
    week.endTime = endTime;
  };
  const endOf = (time: string | undefined) => (time ? parseTimeToHHMM(time) : null);

  // The first three add up: "Mon-Fri 6:30pm-9:30pm, Sat: 10am-1pm".
  for (const [, days, start, end] of text.matchAll(DAYS_COLON_TIME)) {
    if (NAMES_A_MONTH.test(days)) continue; // GROUPED or EXPLICIT, not RECURRING
    add(extractWeekdaysFromDaysPart(days), parseTimeToHHMM(start), endOf(end));
  }
  for (const pattern of [DAYS_TIME, DAY_RANGE_TIME]) {
    for (const [, days, start, end] of text.matchAll(pattern)) {
      const weekdays = extractWeekdaysFromDaysPart(days);
      if (NAMES_A_MONTH.test(days) || weekdays.length === 0) continue;
      add(weekdays, parseTimeToHHMM(start), endOf(end));
    }
  }

  // Each of the others is read only when nothing before it matched.
  if (!found) {
    // Times without days: the days may be elsewhere, so the caller gets the time alone.
    for (const [, start, end] of text.matchAll(TIME_RANGE)) {
      add([], parseTimeToHHMM(start), parseTimeToHHMM(end));
    }
    if (found) return week;
  }
  if (!found) {
    // No range is left to find here, only a single time.
    const time = parseTimeToHHMM(text.match(new RegExp(TIME_TOKEN))?.[0] ?? "");
    for (const [, days] of text.matchAll(ORDINAL_DAYS)) {
      const weekdays = extractWeekdaysFromDaysPart(days);
      if (weekdays.length > 0) add(weekdays, time, null);
    }
  }
  if (!found) {
    for (const [, days, start, end] of text.matchAll(DAYS_LOOSE_TIME)) {
      const weekdays = extractWeekdaysFromDaysPart(days);
      if (NAMES_A_MONTH.test(days) || weekdays.length === 0) continue;
      add(weekdays, parseTimeLoose(start), parseTimeToHHMM(end));
    }
  }

  if (week.weekdays.length === 0) return null;
  week.weekdays.sort((a, b) => a - b);
  return week;
}

/**
 * GROUPED format: specific dates grouped with shared times.
 * Handles:
 *   "Sun, 05 Apr & 26 Apr : 2PM - 3PM"          (day, DD Mon & DD Mon)
 *   "Sat, 04 Apr & 25 Apr : 3PM to 4PM"          ("to" separator)
 *   "Thursday (12 Mar, 19 Mar, ...) : 11AM - 12PM" (parenthesized list)
 *   "Saturday (28 Mar) : 11AM - 12PM"             (single date in parens)
 *   "Wednesday (22Apr) : 10.30AM - 11.30AM"       (no space before month)
 * Each date takes the year `yearOf` gives its month (0-11) and day.
 */
function tryParseGrouped(
  text: string,
  yearOf: (month: number, day: number) => number,
  dropped: string[],
  source?: string,
): OccurrenceInsert[] | null {
  const results: OccurrenceInsert[] = [];
  const dateOf = (dayStr: string, monthStr: string, line: string): string | null => {
    const month = MONTH_MAP[monthStr.toLowerCase().slice(0, 3)];
    if (month === undefined) return null;
    const year = String(yearOf(month, parseInt(dayStr, 10)));
    return parseDateStr(dayStr, monthStr, year, { text, source, line, dropped });
  };

  // Pattern 1: "Day, DD Mon & DD Mon : TIME [- TIME]"
  const p1 = new RegExp(
    String.raw`(?:\w{3},?\s+)?(\d{1,2}\s+\w{3}(?:\s*&\s*\d{1,2}\s+\w{3})*)\s*:\s*(${TIME_TOKEN})(?:\s*(?:to|[-–])\s*(${TIME_TOKEN}))?`,
    "gi",
  );
  let m: RegExpExecArray | null;
  while ((m = p1.exec(text)) !== null) {
    const datesPart = m[1];
    const start = parseTimeToHHMM(m[2]);
    const end = m[3] ? parseTimeToHHMM(m[3]) : null;
    if (!start) continue;

    const dates = datesPart.split(/\s*&\s*/);
    for (const d of dates) {
      const dm = d.trim().match(/(\d{1,2})\s+(\w{3})/);
      if (dm) {
        const date = dateOf(dm[1], dm[2], m[0]);
        if (date) results.push({ date, start_time: start, end_time: end });
      }
    }
  }

  // Pattern 2: "DayName (DD Mon, DD Mon, ...) : TIME [- TIME]"
  // Also handles no-space: "Wednesday (22Apr)"
  const p2 = new RegExp(
    String.raw`\w+(?:day)?\s*\(([^)]+)\)\s*:\s*(${TIME_TOKEN})(?:\s*(?:to|[-–])\s*(${TIME_TOKEN}))?`,
    "gi",
  );
  while ((m = p2.exec(text)) !== null) {
    const dateList = m[1];
    const start = parseTimeToHHMM(m[2]);
    const end = m[3] ? parseTimeToHHMM(m[3]) : null;
    if (!start) continue;

    const dates = dateList.split(/\s*[,&]\s*/);
    for (const d of dates) {
      // Match "DD Mon" or "DDMon" (no space, like "22Apr")
      const dm = d.trim().match(/(\d{1,2})\s*(\w{3})/);
      if (dm) {
        const date = dateOf(dm[1], dm[2], m[0]);
        if (date) results.push({ date, start_time: start, end_time: end });
      }
    }
  }

  // Allow single-date groups (e.g., "Saturday (28 Mar) : 11AM") when combined with others
  return results.length >= 1 ? results : null;
}

/*
 * What the patterns above leave out: the first dates of a list (#333), a day range
 * right before its time (#335), and every time of a week or a day after the first
 * (#336, #350).
 *
 * It is read only from lines that are schedule and nothing else, up to the first line
 * that is not: "Box office" may be the heading of all that follows. So no word has to
 * be known as an exception. An unknown one leaves the text to the patterns above.
 */
const JOIN = String.raw`\s*(?:,|&|\band\b|\bor\b)\s*`;
const DASH = String.raw`\s*(?:to|[-–—])\s*`;
const listOf = (item: string) => `(?:${item})(?:${JOIN}(?:${item}))*`;

/** "1PM, 3PM & 5PM" or "10AM - 1PM & 2.30PM - 5.30PM", not both kinds in one list. */
const TIMES = `${listOf(TIME_TOKEN + DASH + TIME_TOKEN)}|${listOf(TIME_TOKEN)}`;
const DAYS = listOf(`(?:${DAY_NAME_RE})(?:${DASH}(?:${DAY_NAME_RE}))?`);
const MONTH = `(?:${MONTH_RE})`;
const dateWith = (month: string) => String.raw`(?:(?:${DAYS}),?\s+)?\d{1,2}${month}(?:\s+\d{4})?`;
const DATE = dateWith(String.raw`\s+${MONTH}\b`);
/** The month can be left to a later date of the list: "8, 22 & 28 Apr". */
const EARLIER_DATE = dateWith(String.raw`(?:\s+${MONTH}\b)?`);
const DATES = `(?:${EARLIER_DATE}${JOIN})*${DATE}`;

/** "Every 1st and 3rd Thu 1.30pm", "Fri–Sun & PH: 10.00am - 8.00pm". */
export const WEEKLY = new RegExp(
  String.raw`\b(?:every\s+)?(${listOf("[1-4](?:st|nd|rd|th)")}\s+)?(${DAYS})` +
    String.raw`(?:\s+of\s+the\s+month)?(?:\s*&\s*PH)?\s*[,:]?\s*(${TIMES})`,
  "gi",
);
/** "8 Apr, 22 Apr & 28 Apr: 7.30pm", "Sun, 24 Jan 2027 10AM - 1PM & 2.30PM - 5.30PM". */
export const DATED = new RegExp(String.raw`\b(${DATES})\s*[,:]?\s*(${TIMES})`, "gi");
/** What can stand before a schedule: the run, or its dates on a line of their own. */
export const RUN = new RegExp(
  String.raw`^\s*(?:ongoing|${DATE}${DASH}${DATE}|${listOf(DATE)}(?=\s*\n))`,
  "i",
);
/** National Gallery's languages, and what ArtScience Museum writes under each line. */
export const WEEKLY_REMARK = new RegExp(
  String.raw`\b(?:English|Mandarin|Japanese)[,:]|\(last admission: ${TIME_TOKEN}\)`,
  "gi",
);
/** A heading of SISTIC's, "January 2027 Sessions", and "(Preview)" behind a show. */
export const DATED_REMARK = new RegExp(
  String.raw`\b${MONTH}[a-z]*\s+\d{4}\s+sessions\b|\(preview\)`,
  "gi",
);

const LONG_MONTH =
  /\b(?:january|february|march|april|june|july|august|sept(?:ember)?|october|november|december)\b/gi;
const DAY_OF_MONTH = String.raw`(?:(?:${DAYS}),?\s+)?(\d{1,2})\s+(${MONTH})`;
/**
 * "Every Sat 8pm - 9pm From 27 Nov 2026 - 3 Jan 2027: 9.05pm - 9.20pm", up to its last hours.
 * A date behind them has hours of its own, and the text is not this form.
 */
const HOURS_OF_A_PERIOD = new RegExp(
  String.raw`^\s*(every\s+(?:${DAYS}))\s*[,:]?\s*(?:${TIMES})` +
    String.raw`\s*from\s+${DAY_OF_MONTH}(?:\s+(\d{4}))?${DASH}${DAY_OF_MONTH}\s+(\d{4})` +
    String.raw`\s*:\s*(?=${TIME_TOKEN})(?![\s\S]*${DATE})`,
  "i",
);
/** "8 Jan - 9 Jan 2027, 8pm" as the whole text: beside other lines it can be their run. */
const TWO_DAYS = new RegExp(
  String.raw`^(\s*(?:${DAYS},?\s+)?(\d{1,2})(?:\s+(${MONTH})\b)?(?:\s+(\d{4}))?)${DASH}` +
    String.raw`(?=(?:${DAYS},?\s+)?(\d{1,2})\s+(${MONTH})\s+(\d{4})` +
    String.raw`\s*[,:]?\s*(${TIME_TOKEN})(?:${DASH}(${TIME_TOKEN}))?\s*$)`,
  "i",
);

/** "02 April" as `DATED` has it, "02 Apr". */
export const shortMonths = (text: string) => text.replace(LONG_MONTH, (name) => name.slice(0, 3));

const ONE_RUN = new RegExp(
  String.raw`^\s*${EARLIER_DATE}${DASH}${DATE}(?:\s*[,:]?\s*(?:${TIMES})|\s*\(extended\))?[\s.]*$`,
  "i",
);
/** Whether `text` is one run, with its hours or "(Extended)" at most: "2 Oct - 2 Apr 2027, 10am". */
export const isOneRun = (text: string) => ONE_RUN.test(shortMonths(text));

/**
 * Writes the dates as `DATED` has them: "02 April" as "02 Apr", and a run of two days as
 * the list it is, "8 Jan & 9 Jan 2027, 8pm". A longer run names only its ends, and not
 * whether the days between them have a show. An end after midnight, a start from 9pm on
 * or before 6am, and New Year's Eve (the days are not in one year) can all be one night,
 * as in `runEndDay`.
 */
function spellDates(text: string): string {
  return shortMonths(text).replace(
    TWO_DAYS,
    (run, first, day1, month1, year1, day2, month2, year2, start, end) => {
      const at = (day: string, month: string) =>
        Date.UTC(+year2, MONTH_MAP[month.toLowerCase()], +day);
      const firstDay = at(day1, month1 ?? month2);
      // "Thu, 8 Jan - Sat, 9 Jan 2027" began in 2026, when 8 Jan is a Thursday.
      const weekday = weekdayBefore(first, first.search(/\d/));
      const inARow =
        at(day2, month2) - firstDay === 86_400_000 &&
        (year1 ?? year2) === year2 &&
        (weekday === null || weekday === new Date(firstDay).getUTCDay());
      const from = parseTimeToHHMM(start) ?? "";
      const inTheDay =
        from >= "06:00" && (end ? (parseTimeToHHMM(end) ?? "") > from : from < "21:00");
      return inARow && inTheDay ? `${first} & ` : run;
    },
  );
}

const SAYS_MORE = /[^\s,;.&|]/;

/** The matches of `grammar` in the lines before the first that says anything else. */
export function readPureLines(text: string, grammar: RegExp, remark: RegExp) {
  const found: RegExpMatchArray[] = [];
  for (const line of text.replace(RUN, "").split("\n")) {
    const rest = line.replace(grammar, "").replace(remark, "");
    if (SAYS_MORE.test(rest)) return { found, whole: false };
    found.push(...line.matchAll(grammar));
  }
  return { found, whole: true };
}

const BULLET = /^\s*[-•●]\s+(?=\d)/gm;
/** "27 - 29 Jan 2027, 8pm" at the start of a line. */
const DAYS_IN_A_ROW = new RegExp(
  String.raw`^\s*(\d{1,2})\s*[-–—]\s*(\d{1,2})(?=\s+(${MONTH})\b)`,
  "gim",
);
/** "Every Saturday", "Saturdays only": the run beside it is of weeks. */
const WEEKLY_RULE = /\b(?:every|weekly|[a-z]+days)\b/i;

/** Whether `text` names the day, alone or in a list or run: 28 Jan in "28 & 29 Jan". */
function namesDay(text: string, day: number, month: string): boolean {
  const more = String.raw`(?:(?:${JOIN}|${DASH})(?:(?:${DAYS}),?\s+)?\d{1,2})*`;
  return new RegExp(String.raw`\b0?${day}${more}\s+${month}`, "i").test(text);
}

/**
 * Writes "27 - 29 Jan 2027, 8pm" as the list it is, "27 & 28 & 29 Jan 2027, 8pm", when
 * the other lines have other dates: together they say which days have a show (#669). On
 * its own such a line names only its ends, as in `spellDates`. So it does when a date of
 * the other lines is in it: then it can be the run, and they the shows.
 */
export function nameEachDay(text: string): string {
  if (WEEKLY_RULE.test(text)) return text;
  let isRun = false;
  const named = shortMonths(text)
    .replace(BULLET, "")
    .replace(DAYS_IN_A_ROW, (row, first: string, last: string, month: string, at, all: string) => {
      const days = Array.from({ length: +last - +first + 1 }, (_, i) => +first + i);
      const others = `${all.slice(0, at).replace(RUN, "")};${all.slice(at + row.length)}`;
      isRun ||= days.some((day) => namesDay(others, day, month));
      return days.length > 1 ? days.join(" & ") : row;
    });
  const { found } = readPureLines(named, DATED, DATED_REMARK);
  return found.length > 1 && !isRun ? named : text;
}

function readTimes(list: string): { start_time: string; end_time: string | null }[] {
  return list.split(new RegExp(JOIN, "i")).flatMap((time) => {
    const [first = "", end] = time.match(new RegExp(TIME_TOKEN, "g")) ?? [];
    const start_time = parseTimeToHHMM(first);
    return start_time ? [{ start_time, end_time: end ? parseTimeToHHMM(end) : null }] : [];
  });
}

/**
 * The sessions of the dated lines. A date without a month or a year has those of the
 * date after it. In a list without any year it is `yearOf`, as in `tryParseGrouped`.
 * `isAlone` says that no pattern above reads the text too.
 */
export function readPureDates(
  asWritten: string,
  yearOf: (month: number, day: number) => number,
  source?: string,
  isAlone = false,
): { sessions: OccurrenceInsert[]; isSchedule: boolean } {
  const text = nameEachDay(asWritten);
  // Another spelling counts only when the whole text is schedule.
  const spelling = spellDates(text);
  const spelled = readPureLines(spelling, DATED, DATED_REMARK);
  const { found, whole } = spelled.whole ? spelled : readPureLines(text, DATED, DATED_REMARK);
  const written = new RegExp(String.raw`(\d{1,2})(?:\s+(${MONTH})\b)?(?:\s+(\d{4}))?`, "gi");
  const sessions: OccurrenceInsert[] = [];
  let named = 0;
  for (const [, list, timeList] of found) {
    const dates: { year: number; month: number; day: number; weekday: null }[] = [];
    for (const [, day, month, year] of [...list.matchAll(written)].reverse()) {
      const after = dates[0];
      const its = {
        month: month ? MONTH_MAP[month.toLowerCase()] : after.month,
        day: Number(day),
        weekday: null,
      };
      const near =
        after && /\d{4}/.test(list)
          ? yearBesideDay(its, after, "before", "&")
          : yearOf(its.month, its.day);
      dates.unshift({ ...its, year: year ? Number(year) : near });
    }
    const times = readTimes(timeList);
    named += dates.length * times.length;
    dates.forEach(({ year, month, day }, i) => {
      // The patterns above report a last date that does not exist, unless it was spelled
      // in a way that they do not read.
      const isSpelled = spelling !== text || shortMonths(asWritten) !== asWritten;
      const reported = !isAlone && !dates[i + 1] && !isSpelled;
      const date = ymdOrReport(year, month, day, text, reported ? undefined : source);
      if (date) sessions.push(...times.map((time) => ({ date, ...time })));
    });
  }
  // Dates that no pattern above reads are the schedule only when they are the whole
  // text: "9 & 10 Jan 2027, 2pm. Open daily" is not on for two days.
  return { sessions, isSchedule: whole && named >= 2 && sessions.length > 0 };
}

/** The weekly sessions of one match of `WEEKLY`. */
function slotsOf([, ordinals, days, timeList]: RegExpMatchArray): WeeklySlot[] {
  const nth = ordinals?.match(/\d/g)?.map(Number);
  return extractWeekdaysFromDaysPart(days).flatMap((weekday) =>
    readTimes(timeList).map((time) => ({ weekday, ...(nth ? { nth } : {}), ...time })),
  );
}

/**
 * The week as single sessions, when it has more than one time. A day that only the
 * patterns above `read` keeps the time they gave it.
 */
function readPureWeek(
  text: string,
  read: { weekdays: number[]; startTime: string | null; endTime: string | null },
): { weekdays: number[]; slots?: WeeklySlot[] } {
  const slots: WeeklySlot[] = [];
  for (const slot of readPureLines(text, WEEKLY, WEEKLY_REMARK).found.flatMap(slotsOf)) {
    // A show can stand under two prices, see `withoutPrices`.
    if (!slots.some((other) => isDeepStrictEqual(other, slot))) slots.push(slot);
  }
  for (const weekday of read.weekdays) {
    if (slots.some((s) => s.weekday === weekday)) continue;
    slots.push({ weekday, start_time: read.startTime!, end_time: read.endTime });
  }
  slots.sort((a, b) => a.weekday - b.weekday || a.start_time.localeCompare(b.start_time));
  const times = new Set(slots.map((s) => `${s.start_time}-${s.end_time}`));
  const weekdays = [...new Set(slots.map((s) => s.weekday))];
  return { weekdays, ...(times.size > 1 ? { slots } : {}) };
}

/** A run of days, YYYY-MM-DD, each end only when it is known. */
export interface DateSpan {
  startDate?: string;
  endDate?: string;
}

const END_OF_RUN = /-\s*\w{3},\s+(\d{1,2})\s+(\w{3})\s+(\d{4})/;

/**
 * Parse date range from event_date field for RECURRING bounds.
 * Handles:
 *   "Wed, 28 Jan - Sun, 31 May 2026"              (standard)
 *   "Thu, 09 Apr 2026 - Sat, 2 May 2026"          (year on both sides)
 *   "Wed, 8 Apr 2026, 7.30pm - Tue, 28 Apr 2026, 7.30pm" (with times)
 *   "Apr & May 2026"                               (month-only)
 *   "Daily"                                        (no date range)
 */
function parseDateRangeFromEventDate(
  eventDate: string,
  source?: string,
  listed?: string,
): DateSpan {
  // Standard: "Day, DD Mon [YYYY] - Day, DD Mon YYYY"
  const startDayMatch = eventDate.match(/\w{3},\s+(\d{1,2})\s+(\w{3})(?:\s+(\d{4}))?/);
  const endDayMatch = eventDate.match(END_OF_RUN);

  if (startDayMatch && endDayMatch) {
    // SISTIC writes the year only at the end. The start's weekday says how far
    // before it the run began ("Thu, 04 Dec - Sat, 30 Jan 2027": 2025); the
    // end's own year put a run across New Year backwards, with no session (#267).
    const written = (m: RegExpMatchArray) => ({
      month: MONTH_MAP[m[2].toLowerCase()],
      day: parseInt(m[1], 10),
      weekday: weekdayBefore(eventDate, m.index! + m[0].search(/\d/)),
    });
    const end = { ...written(endDayMatch), year: parseInt(endDayMatch[3], 10) };
    const startYear =
      startDayMatch[3] ?? String(yearBesideDay(written(startDayMatch), end, "before", "-", listed));
    const from = { text: eventDate, source };
    return {
      startDate: parseDateStr(startDayMatch[1], startDayMatch[2], startYear, from) ?? undefined,
      endDate:
        end.month === undefined
          ? undefined
          : (rangeEndOrReport(end.year, end.month, end.day, eventDate, source) ?? undefined),
    };
  }

  // Month-only: "Apr & May 2026"
  const monthMatch = eventDate.match(/(\w{3})\s*&\s*(\w{3})\s+(\d{4})/);
  if (monthMatch) {
    const startMonth = MONTH_MAP[monthMatch[1].toLowerCase().slice(0, 3)];
    const endMonth = MONTH_MAP[monthMatch[2].toLowerCase().slice(0, 3)];
    const y = monthMatch[3];
    if (startMonth !== undefined && endMonth !== undefined) {
      return {
        startDate: `${y}-${String(startMonth + 1).padStart(2, "0")}-01`,
        endDate: `${y}-${String(endMonth + 1).padStart(2, "0")}-28`,
      };
    }
  }

  return {};
}

/** "December 2026 Schedule", "January to March 2027 Schedule", "April to June 2026 Sessions". */
const MONTHS_HEADING = new RegExp(
  String.raw`^\s*(${MONTH})[a-z]*(?:${DASH}(${MONTH})[a-z]*)?\s+(\d{4})\s+(?:schedule|sessions)\s*$`,
  "i",
);
const WHOLE_MONTH = String.raw`(?:${MONTH}|january|february|march|april|june|july|august|september|october|november|december)\b`;
const MONTH_AND_YEAR = String.raw`${WHOLE_MONTH}(?:\s+\d{4})?`;
/** Any heading that begins with a month: "February Schedule", "Dec 2026/Jan 2027 Holiday Classes". */
const MONTH_LINE = new RegExp(
  String.raw`^[^\w\n]*${MONTH_AND_YEAR}(?:(?:${JOIN}|${DASH}|\s*\/\s*)${MONTH_AND_YEAR})*` +
    String.raw`(?:\s+\w+){0,2}[^\w\n]*$`,
  "im",
);
/** A heading whose months are a list, or have no year: "November & December Sessions". */
const MONTHS_WITHOUT_YEAR = new RegExp(
  String.raw`^\s*(${listOf(WHOLE_MONTH)}|${WHOLE_MONTH}${DASH}${WHOLE_MONTH})` +
    String.raw`(?:\s+(\d{4}))?\s+(schedule|sessions)\s*$`,
  "i",
);

/**
 * That heading as `MONTHS_HEADING` has it: "Nov to Dec 2026 Sessions" (#845). It stays as it is when
 * months of the list are not in a row, and when the year is not certain: `run` has these months
 * in no year, or in more than one.
 */
function spellMonths(line: string, run: DateSpan): string {
  const [, list = "", year, kind] = MONTHS_WITHOUT_YEAR.exec(line) ?? [];
  const names: string[] = list.match(new RegExp(WHOLE_MONTH, "gi")) ?? [];
  const months = names.map((name) => MONTH_MAP[name.slice(0, 3).toLowerCase()]);
  const isRange = new RegExp(`^${WHOLE_MONTH}${DASH}${WHOLE_MONTH}$`, "i").test(list);
  const inARow = months.every((month, i) => i === 0 || month === (months[i - 1] + 1) % 12);
  if (months.length === 0 || !(isRange || inARow)) return line;
  const ends = [...new Set([names[0], names.at(-1)!])].map((name) => name.slice(0, 3));
  const spelled = (its: string | number) => `${ends.join(" to ")} ${its} ${kind}`;
  if (year) return spelled(year);
  if (!run.startDate || !run.endDate) return line;
  const [from, to] = [run.startDate, run.endDate].map((day) => Number(day.slice(0, 4)));
  // Months over New Year have the year of the last one, which can be the year after the run.
  const years = Array.from({ length: to - from + 2 }, (_, i) => from + i).filter((its) => {
    const { startDate, endDate } = daysUnder(MONTHS_HEADING.exec(spelled(its))!, run);
    return startDate! <= endDate!;
  });
  return years.length === 1 ? spelled(years[0]) : line;
}

/** Whether a schedule begins with the months that it is of. */
export const isUnderMonths = (lines: string[]) =>
  MONTHS_HEADING.test(lines.find((line) => SAYS_MORE.test(line)) ?? "");
/** "Preview (Wed, 14 Apr 2027): 8pm". */
const PREVIEW = /^\s*preview\s*\(([^)]*)\)/i;

const LENGTH =
  String.raw`(?:(?:half\s+)?an?|\d{1,3}(?:\.\d)?(?:${DASH}\d{1,3})?)[\s-]*(?:hours?|hrs?|minutes?|mins?)\b` +
  String.raw`(?:\s+(?:and\s+)?\d{1,2}\s*min(?:ute)?s?\b)?`;
const AGE =
  String.raw`\d{1,2}\b(?:${DASH}\d{1,2}\b)?(?:\s*y(?:ea)?rs?\b(?:\s+old\b)?)?` +
  String.raw`(?:\s*\+|\s+(?:and|&)\s+(?:above|below|over|under)\b)?`;
const PRICE = String.raw`S?\$\s?\d{1,4}(?:\.\d{2})?\b`;
const LANGUAGES = listOf("English|Mandarin|Cantonese|Chinese|Malay|Tamil|Hindi|Japanese|Korean");
/**
 * Remarks that never take a show away or move one (#797). Words outside of these make a line
 * unread. A list of the words that do take one away is never whole: "Excluding CNY" was missing.
 */
const REMARKS = new RegExp(
  [
    String.raw`(?:doors?\s+(?:will\s+)?open|please\s+(?:arrive|be\s+seated))\s+(?:early|(?:at\s+least\s+)?${LENGTH}\s+(?:early|before))\b` +
      String.raw`(?:\s+the\s+(?:show|performance|concert)\b(?:\s+(?:starts|begins)\b)?)?`,
    String.raw`(?:duration|running\s+time)\b\s*:?\s*(?:(?:about|approx\b\.?|approximately)\s*)?${LENGTH}`,
    String.raw`(?:(?:no|with|without|including)\s+)?(?:an?\s+)?(?:${LENGTH}\s+)?(?:intermission|interval)\b`,
    String.raw`(?:(?:(?:recommended|suitable)\s+)?for\s+)?(?:ages?|(?:no\s+admission\s+for\s+)?children\s+(?:aged|under|below))\s*:?\s+${AGE}`,
    String.raw`(?:(?:rated|rating|advisory)\b\s*:?\s*)?(?:PG-?13|NC-?16|M-?18|R-?21)\b`,
    String.raw`(?:rated|rating|advisory)\b\s*:?\s*(?:G|PG|16|18)\b|some\s+mature\s+content\b`,
    String.raw`latecomers\s+(?:may|will)\s+not\s+be\s+admitted\b|no\s+re-?entry\b`,
    String.raw`free\s+(?:seating|admission)\b|admission\s+is\s+free\b`,
    String.raw`tickets?\s*:?\s*(?:from\s+)?${listOf(PRICE)}|(?:strictly\s+)?no\s+refunds?(?:\s+or\s+exchanges?)?\b`,
    String.raw`(?:(?:performed|presented|conducted)\s+in|language\s*:)\s+${LANGUAGES}\b(?:\s+with\s+${LANGUAGES}\s+(?:sur|sub)titles\b)?`,
    String.raw`no\s+${listOf(String.raw`photography|videography|(?:video\s+|audio\s+)?recording`)}\b`,
  ].join("|"),
  "gi",
);
/** What can stand around and between remarks: "* Duration: 2 hours (no intermission)." */
const NO_WORD = /^[\s,;.:()*•–-]*$/;

const EVERY_DAY = String.raw`(?:open\s+)?(?:daily|every\s?day)\b`;
const OPENING_HOURS = String.raw`(?:daily\s+)?(?:opening|operating)\s+hours\b`;
/** Times without a date: "Opening hours: 10am - 6pm", "Daily: 8pm", "10am - 6pm daily", "8pm". */
const HOURS = new RegExp(
  String.raw`^\s*(?!.*\d\s*${WHOLE_MONTH})(?:(${EVERY_DAY})|(${OPENING_HOURS}))?\s*[,:]?\s*` +
    String.raw`(${TIMES})(\s*,?\s*${EVERY_DAY})?`,
  "i",
);
/** A time of day in more forms than are read: "3PM", "3 p.m.", "15:00", "1500 hrs", "noon". */
const CLOCK =
  /\d\s*[ap]\.?m\b|\b\d{1,2}:\d{2}\b|\b\d{3,4}\s*h(?:ou)?rs?\b|\b(?:noon|midday|midnight)\b/i;

/** The hours of notes that are open every day at one time, "Daily: 10am - 5pm", else null (#844). */
export function dailyHours(notes: string): { start: string; end: string } | null {
  const [, daily, opening, times = "", behind] = HOURS.exec(notes) ?? [];
  const [hours, ...others] = daily || opening || behind ? readTimes(times) : [];
  return hours?.end_time && others.length === 0
    ? { start: hours.start_time, end: hours.end_time }
    : null;
}

/**
 * One range of four hours or more within a day: an exhibition is open so long, and few shows
 * are. "8pm - 1am" is a night out.
 */
function areOpeningHours(list: string): boolean {
  const [range, ...others] = readTimes(list);
  if (!range?.end_time || others.length > 0) return false;
  const minutes = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3));
  return minutes(range.end_time) - minutes(range.start_time) >= 4 * 60;
}

/**
 * Hours of every day on the first line, beside dates alone, are written as those of "Mon - Sun".
 * Below a date they are often those of the venue. "8pm" can be the time of the dates below it.
 * Under a month the line has to say that they are of every day: "Daily: 11AM & 3PM" (#833).
 */
function nameEveryDay(lines: string[], underMonth: boolean): string[] {
  if (lines.some((line) => line.search(WEEKLY) >= 0)) return lines;
  const first = lines.findIndex((line) => SAYS_MORE.test(line));
  return lines.map((line, i) =>
    i !== first
      ? line
      : line.replace(HOURS, (written, daily?: string, opening?: string, times = "", behind = "") =>
          daily || behind || (!underMonth && (opening || areOpeningHours(times)))
            ? `Mon - Sun: ${times}`
            : written,
        ),
  );
}

/**
 * The lines of a schedule as the grammars have them, without the remarks below it (#797). Above it
 * or in it a remark stays, because it can be the heading of the lines below: "Free admission".
 */
export function scheduleLines(text: string, run: DateSpan): string[] {
  const schedule = text.split("\n").map((line) => spellMonths(line, run));
  while (schedule.length > 0 && NO_WORD.test(schedule.at(-1)!.replace(REMARKS, ""))) schedule.pop();
  const parts: string[][] = [[]];
  for (const line of schedule) {
    parts.at(-1)!.push(line);
    if (MONTHS_HEADING.test(line)) parts.push([]);
  }
  return parts.flatMap((part, i) => nameEveryDay(part, i > 0));
}

/** Whether `text` says when there are shows. A clock is enough, in whatever words (#833). */
const hasSchedule = (text: string) =>
  CLOCK.test(text) ||
  MONTH_LINE.test(text) ||
  !!tryParseRecurring(text.replace(/\n/g, " "))?.weekdays.length;

/** "Sundays (Beginner)", "Weekends", "PH", "3 & 10 Jan", "8pm" at the start of a line. */
const BEGINS_WITH_WHEN = new RegExp(
  String.raw`^[\s*•●–-]*(?:every\s+)?(?:(?:${listOf("[1-4](?:st|nd|rd|th)")}\s+)?(?:${DAYS})\b` +
    String.raw`|${EVERY_DAY}|week(?:day|end)s?\b|public\s+holidays?\b|PH\b` +
    String.raw`|${DATES}|${TIME_TOKEN}|\d{1,2}:\d{2}\b)`,
  "i",
);
/**
 * Whether a line below the shows of a month is about more of them, and not a note such as
 * "Bookings close at 5pm the day before": a month, a period, or a time that is not in a sentence.
 */
const isAboutShows = (line: string) =>
  MONTH_LINE.test(line) ||
  (RUN.test(line) && !SAYS_MORE.test(line.replace(RUN, ""))) ||
  (BEGINS_WITH_WHEN.test(line) && CLOCK.test(line));

const NO_SHOW = String.raw`(?:closed|cancell?ed|except|excluding|no\s+(?:sessions?|class(?:es)?|shows?|lessons?|workshops?|performances?))`;
/** "Mondays: Closed", with its words in the order of `DAYS_OFF`. */
const OFF_LAST = new RegExp(String.raw`^\W*(.*\w)\W+(${NO_SHOW})\W*$`, "i");
/** "Closed on Mondays", "No sessions on 25 Dec 2026", "Cancelled Fri, 25 Dec 2026, 3PM". */
const DAYS_OFF = new RegExp(
  String.raw`^\W*${NO_SHOW}\s*(?:on\b|:)?\s*(?:every\s+)?` +
    String.raw`(?:(${DAYS})|(${DATES})(?:\s*[,:]?\s*(${TIMES}))?)\W*$`,
  "i",
);
/** What a note can say of the shows above it: a time, a day, or that there is none. */
const MAY_MOVE_SHOWS = new RegExp(
  String.raw`${CLOCK.source}|\b(?:${DAY_NAME_RE}|${NO_SHOW}|public\s+holidays?|PH)\b|\d\s*${WHOLE_MONTH}`,
  "i",
);

interface DaysOff {
  isOff: (show: OccurrenceInsert) => boolean;
  /** A show with a date of its own is on all the same. */
  ofWeek: boolean;
  /** It names a time of day, so it is of one show: "Closed on 26 Dec, 5pm". */
  ofShow: boolean;
}

/**
 * The days that a line of `DAYS_OFF` takes out: its weekdays in the month above it, or its dates.
 * A date without a year is that day of every year, because a run can be longer than one.
 */
function readDaysOff(
  line: string,
  month: DateSpan,
  yearOf: (month: number, day: number) => number,
): DaysOff | null {
  const match = DAYS_OFF.exec(shortMonths(line).replace(OFF_LAST, "$2 $1"));
  if (!match) return null;
  const [, days, dates, times] = match;
  if (days) {
    const weekdays = extractWeekdaysFromDaysPart(days);
    const { startDate = "", endDate = "9999" } = month;
    const isOff = ({ date }: OccurrenceInsert) =>
      date >= startDate && date <= endDate && weekdays.includes(weekdayOf(date));
    return { isOff, ofWeek: true, ofShow: false };
  }
  const { sessions } = readPureDates(`${dates}: ${times ?? "12am"}`, yearOf);
  const from = /\d{4}/.test(dates) ? 0 : "YYYY-".length;
  const isOff = ({ date, start_time }: OccurrenceInsert) =>
    sessions.some(
      (s) => date.endsWith(s.date.slice(from)) && (!times || s.start_time === start_time),
    );
  return { isOff, ofWeek: false, ofShow: !!times };
}

/** `text` without its lines of days off, for the older patterns: they take one for a show. */
function withoutDaysOff(
  text: string,
  run: DateSpan,
  yearOf: (month: number, day: number) => number,
): string {
  if (!isUnderMonths(scheduleLines(text, run))) return text;
  const lines = text.split("\n").filter((line) => !readDaysOff(line, {}, yearOf));
  return lines.join("\n");
}

/** The days of a span that are in `run`. The start is after the end when none is. */
function within({ startDate, endDate }: Required<DateSpan>, run: DateSpan): Required<DateSpan> {
  return {
    startDate: run.startDate && run.startDate > startDate ? run.startDate : startDate,
    endDate: run.endDate && run.endDate < endDate ? run.endDate : endDate,
  };
}

/** The days of `run` in the months of a heading. */
function daysUnder([, from, to = from, year]: RegExpExecArray, run: DateSpan): DateSpan {
  const [first, last] = [from, to].map((month) => MONTH_MAP[month.toLowerCase()]);
  const firstYear = yearOfFirstDay({ month: first, day: 1 }, { year: +year, month: last, day: 1 });
  const startDate = ymd(firstYear, first, 1);
  const endDate = new Date(Date.UTC(+year, last + 1, 0)).toISOString().slice(0, 10);
  return within({ startDate, endDate }, run);
}

/** The run of `eventDate`. An end that it does not say is that of the listing: "Daily" (#787). */
export function runOf(eventDate: string, listed?: DateSpan, source?: string): DateSpan {
  const written = parseDateRangeFromEventDate(eventDate, source, listed?.startDate);
  return {
    startDate: written.startDate ?? listed?.startDate,
    endDate: written.endDate ?? listed?.endDate,
  };
}

export const byTime = (a: OccurrenceInsert, b: OccurrenceInsert) =>
  `${a.date} ${a.start_time}`.localeCompare(`${b.date} ${b.start_time}`);

/**
 * The sessions of a schedule of weekdays and dates (#667), earliest first. Under
 * months ("January 2027 Schedule", then "Saturdays & Sundays : 9AM - 12PM") the weekdays
 * hold for these months, and else for `run`. A date has the times of its own line alone.
 *
 * A text with months begins with one. Below the shows of a month a line can take days out
 * ("Closed on Mondays") or be a note, which the digest has when it names a day or a time.
 * Without months the text is dates and weekdays, and below them only `REMARKS`. Any other
 * text gives null, so that no show of it is lost here.
 *
 * `ranged` are the sessions of lines that are not in `text`, each with a date.
 */
export function readWeekdaysAndDates(
  text: string,
  run: DateSpan,
  yearOf: (month: number, day: number) => number,
  ranged: OccurrenceInsert[] = [],
  source?: string,
): OccurrenceInsert[] | null {
  const lines = scheduleLines(text, run)
    .filter((line) => SAYS_MORE.test(line))
    .map((line) => line.replace(PREVIEW, "$1"));
  const inMonths = isUnderMonths(lines);
  let span = run;
  let isMonthRead = false;
  const dated = [...ranged];
  const weekly: OccurrenceInsert[] = [];
  const notes: string[] = [];
  const daysOff: (DaysOff & { line: string })[] = [];
  for (const [i, line] of lines.entries()) {
    const off = inMonths && readDaysOff(line, span, yearOf);
    const heading = MONTHS_HEADING.exec(line);
    const dates = readPureLines(line, DATED, DATED_REMARK);
    const week = readPureLines(line, WEEKLY, WEEKLY_REMARK);
    const { startDate, endDate } = span;
    if (heading) {
      if (!inMonths) return null; // the weekdays above it hold for the other months only
      span = daysUnder(heading, run);
      isMonthRead = false;
    } else if (dates.whole && dates.found.length > 0) {
      dated.push(...readPureDates(line, yearOf).sessions);
      isMonthRead = true;
    } else if (week.whole && !RUN.test(line) && startDate && endDate) {
      const slots = week.found.flatMap(slotsOf);
      weekly.push(...generateOccurrences({ startDate, endDate, slots }));
      isMonthRead = true;
    } else if (off) {
      daysOff.push({ ...off, line });
    } else if (inMonths && !(isMonthRead ? isAboutShows(line) : hasSchedule(ofMonth(lines, i)))) {
      notes.push(line);
    } else {
      return null;
    }
  }
  if (weekly.length === 0 || !(inMonths || dated.length > 0)) return null;
  for (const { line, isOff, ofShow } of daysOff) {
    if (ofShow && ![...dated, ...weekly].some(isOff)) notes.push(line);
  }
  reportNotes(notes, source);
  const days = new Set(dated.map((o) => o.date));
  return [
    ...dated.filter((o) => !daysOff.some(({ isOff, ofWeek }) => !ofWeek && isOff(o))),
    ...weekly.filter((o) => !days.has(o.date) && !daysOff.some(({ isOff }) => isOff(o))),
  ].sort(byTime);
}

/** The lines from `i` on, up to the next month. */
function ofMonth(lines: string[], i: number): string {
  const next = lines.findIndex((line, at) => at > i && MONTHS_HEADING.test(line));
  return lines.slice(i, next < 0 ? undefined : next).join("\n");
}

/** The digest line for the notes that can be about the shows. */
function reportNotes(notes: string[], source?: string): void {
  const unsure = notes.filter((note) => MAY_MOVE_SHOWS.test(note));
  if (!source || unsure.length === 0) return;
  recordStructureWarning({
    source,
    selector: "note below the shows of a month",
    detail:
      `${unsure.map((note) => `"${note.trim()}"`).join(" and ")} is not read, ` +
      "and the shows of the month above it are",
    kind: "unwritten",
  });
}

/** "Thursdays and Fridays", and on the next line that is not empty "12PM - 1.30PM & 2PM - 3.30PM". */
const DAYS_ABOVE_TIMES = new RegExp(
  String.raw`^([^\S\n]*(?:every\s+)?(?:${DAYS})[^\S\n]*:?)((?:[^\S\n]*\n)+)([^\S\n]*(?:${TIMES})[^\S\n]*)$`,
  "gim",
);

/** A heading over the shows of one price: "Off-peak pricing", "Super Peak pricing" (#849). */
const PRICE_HEADING = /^\W*(?:(?:off|non)[\s-]*|super\s+)?peak\s+pricing\W*$/im;
/** Which price a show has on a holiday, "(excluding eve of PH & PH)". It is on all the same. */
const HOLIDAY_PRICE = /\((?:in|ex)cluding\s+(?:eve\s+of\s+)?PH(?:\s*&\s*PH)?\)/gi;

/** `text` without the headings of its prices, each an empty line, and without what they say. */
function withoutPrices(text: string): string {
  if (!PRICE_HEADING.test(text)) return text;
  const lines = text.split("\n").map((line) => (PRICE_HEADING.test(line) ? "" : line));
  return lines.join("\n").replace(HOLIDAY_PRICE, "");
}

/**
 * The lines as the grammars have them (#845). Weekdays and the times below them are one line, and
 * empty ones are left, so that each other line keeps its place. "*Wed, 16 Dec 2026 : 2.30PM - 8PM"
 * loses its star when the rest is schedule alone.
 */
export function spellLines(text: string): string {
  return withoutPrices(text)
    .replace(DAYS_ABOVE_TIMES, "$1 $3$2")
    .replace(/^[^\S\n]*\*+[^\S\n]*(.*)$/gm, (written, line: string) =>
      has(line, DATED, DATED_REMARK) || has(line, WEEKLY, WEEKLY_REMARK) ? line : written,
    );
}

/** The text without its HTML, a line for each of its own. */
function plainLines(notes: string): string {
  const isHtml = /<[a-z]/i.test(notes);
  return (isHtml ? notes.replace(/\s+/g, " ") : notes) // in HTML a line ends at a tag
    .replace(/<br\s*\/?>|<\/(?:p|li|div)>/gi, "\n")
    .replace(/<[^>]+>/g, " ") // strip remaining HTML tags
    .replace(/&amp;amp;/g, "&") // double-encoded &
    .replace(/&amp;/g, "&") // single-encoded &
    .replace(/&nbsp;/g, " ") // non-breaking space
    .replace(/[^\S\n]+/g, " ");
}

/**
 * Whether `lines` are a week under its prices that is not read in full. A part of it has a show too
 * few, or one at the wrong time, so none of it is read.
 */
function isHalfWeek(lines: string, source?: string): boolean {
  if (!PRICE_HEADING.test(lines)) return false;
  const unread = spellLines(lines)
    .split("\n")
    .find((line) => !readPureLines(line, WEEKLY, WEEKLY_REMARK).whole);
  if (unread === undefined) return false;
  if (source) {
    recordStructureWarning({
      source,
      selector: "week under its prices",
      detail: `"${unread.trim()}" cannot be read, so no show of its week is`,
      kind: "unwritten",
    });
  }
  return true;
}

/** A text of that form as a weekly rule with the hours of the period, and the period. */
function readHoursOfAPeriod(text: string, source?: string) {
  const m = HOURS_OF_A_PERIOD.exec(text);
  if (!m) return null;
  const [whole, every, day, month, year, lastDay, lastMonth, lastYear] = m;
  const monthOf = (name: string) => MONTH_MAP[name.toLowerCase()];
  const run = readRange(
    { year: year ? Number(year) : null, month: monthOf(month), day: Number(day) },
    { year: Number(lastYear), month: monthOf(lastMonth), day: Number(lastDay) },
    whole,
    source,
  );
  const lines = `${every} ${text.slice(whole.length)}`;
  return run && { lines, startDate: run.start, endDate: run.end };
}

/** The sessions that `tryParseGrouped` and the patterns before it read. */
function readDatedPatterns(
  text: string,
  eventDate: string,
  yearOf: (month: number, day: number) => number,
  dropped: string[],
  source?: string,
): OccurrenceInsert[] | null {
  const plain = text.replace(/\s+/g, " ").trim();
  return (
    // Try EXPLICIT-WITH-TIME-LIST (date followed by ":" and a list of times)
    // before EXPLICIT so the colon + time-list pattern is captured intact.
    tryParseExplicitWithTimeList(plain, dropped, source) ??
    // Try EXPLICIT (individual date+time per session)
    tryParseExplicit(plain, source, END_OF_RUN.exec(eventDate)?.slice(1).join(" ")) ??
    // Try GROUPED (specific dates grouped with shared times)
    tryParseGrouped(plain, yearOf, dropped, source)
  );
}

const endOfRange = (month: string) =>
  String.raw`(?:(?:${DAYS}),?\s+)?(\d{1,2})${month}(?:\s+(\d{4}))?`;
/** "Thu & Fri (16 Apr - 17 Apr 2026): 8pm", "Every Sat (2 - 30 Jan 2027) : 2PM - 3PM". */
const DAYS_IN_RANGE = new RegExp(
  String.raw`\b(?:every\s+)?(${DAYS})\s*\(\s*` +
    endOfRange(String.raw`(?:\s+(${MONTH}))?`) +
    DASH +
    endOfRange(String.raw`\s+(${MONTH})`) +
    String.raw`\s*\)\s*:\s*(${TIMES})`,
  "gi",
);
/** "Sun (19 Apr 2026): 3pm", which `DATED` reads as "19 Apr 2026: 3pm". */
const DATES_IN_BRACKETS = new RegExp(
  String.raw`^\s*(?:preview|${DAYS})\s*\(\s*(${listOf(EARLIER_DATE)})\s*\)`,
  "gim",
);

/**
 * The sessions of one match of `DAYS_IN_RANGE`, none when it does not say on which days:
 * the end is before the start, or no such weekday is in the range and the run.
 */
function sessionsInRange(
  [written, days, day1, month1, year1, day2, month2, year2, times]: RegExpMatchArray,
  run: DateSpan,
  yearOf: (month: number, day: number) => number,
  source?: string,
): OccurrenceInsert[] {
  const monthOf = (name: string) => MONTH_MAP[name.toLowerCase()];
  const first = { month: monthOf(month1 ?? month2), day: Number(day1) };
  const last = { month: monthOf(month2), day: Number(day2) };
  const year = Number(year2 ?? yearOf(last.month, last.day));
  const firstYear = year1 ? Number(year1) : yearOfFirstDay(first, { year, ...last });
  // A first day that does not exist is left to `tryParseGrouped`, which reports it.
  const startDate = ymdIfReal(firstYear, first.month, first.day);
  const endDate = startDate && rangeEndOrReport(year, last.month, last.day, written, source);
  if (!startDate || !endDate) return [];
  // "24 Apr - 21 Apr 2026" is a slip, and no year from April to April. A course can go from
  // September to March, and then its run does too.
  const isSlip = !year1 && firstYear < year && dayDiff(endDate, startDate) > 183;
  if (isSlip && !(run.startDate && run.startDate <= startDate)) return [];
  const weekdays = extractWeekdaysFromDaysPart(days);
  const daysAfterStart = weekdays.map((day) => (day - weekdayOf(startDate) + 7) % 7);
  const isInRange = (after: number) => after <= dayDiff(endDate, startDate);
  // "Wed & Fri (15 Apr - 16 Apr 2027)" from a Thursday has a slip in it, and a show is missing.
  // "Tue - Sun" often goes on after the dates, so only weekdays named one by one count.
  const isList = !/\bto\b|[-–—]/i.test(days);
  if (source && isList && !daysAfterStart.includes(0) && !daysAfterStart.every(isInRange)) {
    recordStructureWarning({
      source,
      selector: "weekdays with a range of dates",
      detail: `"${written}" names a weekday that its dates do not have, so no show was read for it`,
      kind: "unwritten",
    });
  }
  const slots = weekdays.flatMap((weekday) =>
    readTimes(times).map((time) => ({ weekday, ...time })),
  );
  return generateOccurrences({ ...within({ startDate, endDate }, run), slots });
}

/**
 * The sessions of notes with dates in brackets, earliest first, and null for other notes. A
 * range says when its weekdays hold (#751): "Tue - Fri (21 Apr - 24 Apr 2026): 8pm". It is read
 * when only schedule stands above it: "Box office" can be its heading.
 *
 * Without a range all lines have to be schedule (#764): "Sun (19 Apr 2026): 3pm & 8pm". Below
 * them can be `REMARKS`. Then, and beside a range, a line of weekdays alone holds for the run, as
 * in `readWeekdaysAndDates`.
 * In a text with other lines too, the older patterns read what is no range.
 *
 * A date of another line can be outside the run, such as a preview or the hours of the box
 * office. `ofRun` is the sessions without those, or all when the run has none of them.
 *
 * `isWhole` says that every line of the schedule was read. When it is false the event can have
 * other shows, so the last of these sessions must not end it.
 */
export function readDatesInBrackets(
  notes: string,
  eventDate: string,
  source?: string,
  listed?: DateSpan,
): {
  sessions: OccurrenceInsert[];
  ofRun: OccurrenceInsert[];
  run: DateSpan;
  isWhole: boolean;
} | null {
  const plain = spellLines(plainLines(notes));
  // A source can write its run and its hours in one text. A range of the hours is not the run.
  const dates = eventDate || plain;
  const yearOf = groupedSessionYear(dates, sgtDate(new Date().toISOString()));
  const runText = shortMonths(dates).replace(DAYS_IN_RANGE, " ");
  const written = parseDateRangeFromEventDate(runText, undefined, listed?.startDate);
  const run = runOf(runText, listed);
  const text = scheduleLines(plain, run).join("\n");
  const { startDate = "", endDate = "9999" } = run;
  // Each day comes more than once in a run of years, and `yearOf` gives the first.
  const isOfYears =
    !!written.startDate && !!written.endDate && dayDiff(written.endDate, written.startDate) > 365;
  const isOfAnyYear = (line: string) => isOfYears && !/\b20\d{2}\b/.test(line);
  const ranged: OccurrenceInsert[] = [];
  // For `tryParseGrouped`: ranges without a session, and dates that can be of any year.
  const slips: string[] = [];
  const others: string[] = [];
  let isSchedule = true;
  let hasWeekdays = false;
  for (const asWritten of text.split("\n")) {
    const line = shortMonths(asWritten);
    const { found, whole } = readPureLines(line, DAYS_IN_RANGE, WEEKLY_REMARK);
    const week = readPureLines(line, WEEKLY, WEEKLY_REMARK);
    hasWeekdays ||= week.whole && week.found.length > 0;
    let unread = found.length > 0 ? line : asWritten;
    for (const match of isSchedule ? found : []) {
      const sessions = isOfAnyYear(match[0]) ? [] : sessionsInRange(match, run, yearOf, source);
      ranged.push(...sessions);
      if (sessions.length === 0) slips.push(match[0]);
      unread = unread.replace(match[0], " ");
    }
    const bare = line.replace(DATES_IN_BRACKETS, "$1");
    const isDated = readPureLines(bare, DATED, DATED_REMARK).whole;
    if (isDated && bare !== line && isOfAnyYear(line)) {
      slips.push(line);
      unread = " ";
    }
    others.push(unread);
    isSchedule &&= whole || MONTHS_HEADING.test(line) || week.whole || isDated;
  }
  // Another spelling counts only when the whole text is schedule, as in `readPureDates`.
  const rest = isSchedule ? shortMonths(others.join("\n")) : others.join("\n");
  const opened = rest.replace(DATES_IN_BRACKETS, "$1");
  // `readPureDates` stops at a line of weekdays, which can stand above the dates.
  const dated = isSchedule
    ? opened.split("\n").filter((line) => readPureLines(line, DATED, DATED_REMARK).whole)
    : [opened];
  const readDated = (from?: string) =>
    readPureDates(dated.join("\n"), yearOf, from, isSchedule).sessions;
  const hasDates = isSchedule && opened !== rest && readDated().length > 0;
  if (ranged.length === 0 && !hasDates) return null;

  const older = (lines: string) =>
    readDatedPatterns(withoutDaysOff(lines, run, yearOf), runText, yearOf, [], source) ?? [];
  const both = readWeekdaysAndDates(opened, run, yearOf, ranged, source);
  const read = [
    ...(both ?? ranged),
    ...readDated(source),
    ...older(slips.join("\n")),
    // `tryParseGrouped` does not see the year in brackets, so it reads only what is left (#764).
    ...(isSchedule ? [] : older(rest)),
  ].sort(byTime);
  const sessions = read.filter((o, i) => i === 0 || byTime(read[i - 1], o) !== 0);
  const ofRun = sessions.filter(({ date }) => date >= startDate && date <= endDate);
  const isWhole = both !== null || (isSchedule && !hasWeekdays);
  return { sessions, ofRun: ofRun.length > 0 ? ofRun : sessions, run, isWhole };
}

/** Weekdays or hours with a time and without a date: "Sundays (Beginner) : 1PM - 4PM". */
const NAMES_WEEKDAYS = new RegExp(
  String.raw`^\s*(?:(?:every\s+)?${DAYS}\b|${EVERY_DAY}|${OPENING_HOURS})` +
    String.raw`(?!.*\d\s*${WHOLE_MONTH}).*?${TIME_TOKEN}` +
    String.raw`|^\s*(?:${TIMES})\s*,?\s*${EVERY_DAY}`,
  "i",
);

/** The lines of `text` as the grammars have them, each at its own index. */
const spelledLines = (text: string, run: DateSpan) =>
  scheduleLines(text, run).map((line) => shortMonths(line).replace(DATES_IN_BRACKETS, "$1"));

const has = (line: string, grammar: RegExp, remark: RegExp) =>
  readPureLines(line, grammar, remark).found.length > 0;

/** Whether no show is read of `line`, which is no heading of months. */
const isUnread = (line: string) =>
  SAYS_MORE.test(line) &&
  !MONTHS_HEADING.test(line) &&
  !has(line, WEEKLY, WEEKLY_REMARK) &&
  !has(line, DATED, DATED_REMARK) &&
  !has(line, DAYS_IN_RANGE, WEEKLY_REMARK);

/**
 * The digest line for weekdays beside dates that were left out (#797): the site lists the event
 * on its dates alone. Most often a line is there that can be neither read nor passed over.
 */
function reportWeekdaysNotRead(text: string, run: DateSpan, source?: string): void {
  const written = text.split("\n");
  const lines = spelledLines(text, run);
  const first = lines.findIndex((line) => SAYS_MORE.test(line));
  const inMonths = isUnderMonths(lines);
  // Times alone below a date are most often its own.
  const weekly = lines.findIndex(
    (line, i) =>
      has(line, WEEKLY, WEEKLY_REMARK) ||
      NAMES_WEEKDAYS.test(line) ||
      (i === first && HOURS.test(line)) ||
      (inMonths && CLOCK.test(line) && isUnread(line)),
  );
  if (!source || weekly < 0) return;
  const unread = lines.findIndex(isUnread);
  const [week, other] = [weekly, unread].map((i) => `"${written[i]?.trim()}"`);
  const cause =
    unread < 0
      ? " beside a date"
      : `${unread === weekly ? "" : ` beside ${other}`}, which cannot be read`;
  recordStructureWarning({
    source,
    selector: "weekdays beside dates",
    detail: `no show was read for ${week}${cause}`,
    kind: "unwritten",
  });
}

/**
 * The digest line for weekdays under months that `readWeekdaysAndDates` gives up (#833), or beside
 * a heading of months that it cannot place (#845). The older patterns then have them in every
 * month of the run.
 */
function reportMonthsNotRead(text: string, run: DateSpan, source?: string): void {
  const lines = spelledLines(text, run);
  const inMonths = isUnderMonths(lines);
  const unread = lines.findIndex(
    (line) => isUnread(line) || (!inMonths && MONTHS_HEADING.test(line)),
  );
  if (!source || unread < 0) return;
  const isBesideWeeks =
    MONTH_LINE.test(lines[unread]) && lines.some((line) => has(line, WEEKLY, WEEKLY_REMARK));
  if (!inMonths && !isBesideWeeks) return;
  if (!hasSchedule(lines.slice(unread).join("\n"))) return;
  recordStructureWarning({
    source,
    selector: "weekdays under months",
    detail:
      `"${text.split("\n")[unread].trim()}" cannot be read, ` +
      "so the other lines hold for the whole run",
    kind: "unwritten",
  });
}

/**
 * The sessions of a text that is dated sessions and nothing else, for a field that can
 * also hold a run. `parseOccurrenceText` reads other texts too, and takes the two ends
 * of "Wed, 8 Apr 2026, 7.30pm - Tue, 28 Apr 2026, 7.30pm" for the only two shows.
 */
export function parseDatedSchedule(
  text: string,
  eventDate: string,
  source?: string,
): OccurrenceTextResult | null {
  const yearOf = groupedSessionYear(eventDate, sgtDate(new Date().toISOString()));
  const { sessions, isSchedule } = readPureDates(spellLines(plainLines(text)), yearOf, source);
  return isSchedule ? { occurrences: sessions } : null;
}

/**
 * `source` names the scraper whose digest line a day not on the calendar goes on.
 * `listed` is the run as the source's own fields have it.
 */
export function parseOccurrenceText(
  notes: string,
  eventDate: string,
  source?: string,
  listed?: DateSpan,
): OccurrenceTextResult | null {
  if (!notes || notes.trim().length === 0) return null;

  const written = plainLines(notes);
  if (isHalfWeek(written, source)) return null;
  const text = spellLines(written);
  // The last day of the period is no show, though it stands beside a time (#662). A longer
  // run in `eventDate` has weeks with the first hours too, which one weekly rule cannot say.
  const period = notes === eventDate ? readHoursOfAPeriod(text, source) : null;
  const lines = period?.lines ?? text;
  const plain = lines.replace(/\s+/g, " ").trim();

  if (plain.length === 0) return null;

  const inBrackets = readDatesInBrackets(notes, eventDate, source, listed);
  if (inBrackets) {
    if (!inBrackets.isWhole) reportWeekdaysNotRead(text, inBrackets.run, source);
    return { occurrences: inBrackets.sessions };
  }

  const dropped: string[] = [];
  const yearOf = groupedSessionYear(eventDate, sgtDate(new Date().toISOString()));
  const run = runOf(eventDate, listed);
  const shows = withoutDaysOff(lines, run, yearOf);
  const dated = readDatedPatterns(shows, eventDate, yearOf, dropped, source);
  const pure = readPureDates(lines, yearOf, source);
  const both = readWeekdaysAndDates(lines, run, yearOf, [], source);
  if (dated || pure.isSchedule || both) {
    if (!both) reportWeekdaysNotRead(text, run, source);
    const read = both ?? pure.sessions;
    const rest = (dated ?? []).filter(
      (o) => !read.some((p) => p.date === o.date && p.start_time === o.start_time),
    );
    return { occurrences: [...read, ...rest] };
  }
  reportMonthsNotRead(text, run, source);

  // Try RECURRING (weekday patterns) on what is left. A line whose only day does
  // not exist gave no session, and its weekday is no weekly rule either:
  // "Saturday (31 Apr) : 11AM" is not every Saturday. A rule beside it stands.
  const recurring = tryParseRecurring(dropped.reduce((t, line) => t.replace(line, " "), plain));
  if (recurring) {
    const { startDate, endDate } = period ?? runOf(eventDate, listed, source);
    const { slots, ...week } = readPureWeek(lines, recurring);
    let { weekdays } = week;

    // If no weekdays found in notes, try extracting from eventDate
    // e.g., "Opens on all Tuesdays to Sundays" or "Daily".
    // Weekday names that merely PREFIX a concrete date ("Mon, 8 Jun") name
    // that date, not a weekly cadence — strip them first so a plain range
    // like "Mon, 8 Jun 2026 - Sun, 14 Mar 2027" doesn't fabricate an
    // "Every Sun & Mon" pattern (gbtb/Disney Garden of Wonder).
    if (weekdays.length === 0 && eventDate) {
      const cadenceText = eventDate.replace(
        new RegExp(String.raw`\b(?:${DAY_NAME_RE})\b,?\s*(?=\d{1,2}\s+[A-Za-z]{3})`, "gi"),
        "",
      );
      weekdays = extractWeekdaysFromDaysPart(cadenceText);
      weekdays.sort((a, b) => a - b);
    }

    const [start, end] = slots ? [null, null] : [recurring.startTime, recurring.endTime];
    const schedulePattern =
      slots && weekdays.length === 7
        ? undefined
        : buildSchedulePattern(`${plain} ${eventDate}`, weekdays, start, end);

    return {
      weekdays: weekdays.length > 0 ? weekdays : undefined,
      startTime: recurring.startTime ?? undefined,
      endTime: recurring.endTime ?? undefined,
      ...(slots ? { slots } : {}),
      startDate,
      endDate,
      ...(schedulePattern ? { schedulePattern } : {}),
    };
  }

  // Daily-only cadence (no weekdays, no time pattern) — `tryParseRecurring`
  // returns null when there are no weekday names AND no time-range. Fall
  // back to a P1D pattern when prose explicitly says "daily" so the
  // canonical schema.org modeling still applies (e.g. exhibitions open
  // every day during gallery hours).
  if (/\b(?:daily|every day)\b/i.test(plain) || /^\s*daily\s*$/i.test(eventDate)) {
    return {
      schedulePattern: {
        repeatFrequency: "P1D",
        scheduleTimezone: "Asia/Singapore",
      },
    };
  }

  return null;
}
