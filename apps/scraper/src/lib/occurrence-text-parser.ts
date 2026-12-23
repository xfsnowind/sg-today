import type { OccurrenceInsert, SchedulePattern, SchedulePatternByDay } from "@sg-today/types";
import { ymdOrReport } from "./date-utils.js";
import type { WeeklySlot } from "./occurrence-generator.js";
import { groupedSessionYear, weekdayBefore, yearBesideDay } from "./schedule-parser.js";
import { sgtDate } from "./sgt-time.js";

const MONTHS: Record<string, number> = {
  jan: 0,
  feb: 1,
  mar: 2,
  apr: 3,
  may: 4,
  jun: 5,
  jul: 6,
  aug: 7,
  sep: 8,
  oct: 9,
  nov: 10,
  dec: 11,
};

const DAY_MAP: Record<string, number> = {
  sun: 0,
  sunday: 0,
  mon: 1,
  monday: 1,
  tue: 2,
  tuesday: 2,
  wed: 3,
  wednesday: 3,
  thu: 4,
  thursday: 4,
  fri: 5,
  friday: 5,
  sat: 6,
  saturday: 6,
};

export interface OccurrenceTextResult {
  occurrences?: OccurrenceInsert[];
  weekdays?: number[];
  /** The first session the text names. The whole week when `slots` is unset. */
  startTime?: string;
  endTime?: string;
  /**
   * Every weekly session, set when the text gives the week more than one time:
   * hours that differ by day, or several sessions on a day (#336).
   */
  slots?: WeeklySlot[];
  startDate?: string;
  endDate?: string;
  /**
   * I4 — structured schema.org Schedule when the parser recognises a
   * cadence ("Every Tuesday 8pm", "Daily", "Last Friday of the month").
   * EXPLICIT / GROUPED formats with concrete one-off dates leave this
   * `undefined` — the occurrence rows are the canonical source of truth.
   * A week with `slots` has a pattern of its days without a time: a pattern
   * holds one start and one end, and the site prints them on every session.
   * It has none when it is open all seven days.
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
  const ampm = m[3].toUpperCase();
  if (ampm === "PM" && hours < 12) hours += 12;
  if (ampm === "AM" && hours === 12) hours = 0;
  return `${String(hours).padStart(2, "0")}:${String(mins).padStart(2, "0")}`;
}

const MONTH_RE = String.raw`(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)\b`;

/** A month, short or in full. */
const MONTH_NAME = String.raw`\b(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\b`;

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
  const month = MONTHS[monthStr.toLowerCase().slice(0, 3)];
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
const DAY_NAME_RE = String.raw`mon(?:day)?s?|tue(?:sday)?s?|wed(?:nesday)?s?|thu(?:rsday)?s?|fri(?:day)?s?|sat(?:urday)?s?|sun(?:day)?s?`;

/** "Tue to Fri", "Mon–Thu". En/em dashes included: GBTB opening-hours prose writes them. */
const DAY_RANGE = String.raw`(${DAY_NAME_RE})\s*(?:to|[-–—])\s*(${DAY_NAME_RE})`;

/** What joins the items of a list of dates or times: "a, b & c", "a and b", "a or b". */
const JOIN = String.raw`(?:\s*(?:,|&|/|\band\b|\bor\b))+\s*`;

/** One session: "4PM", "10AM - 1PM", "2PM to 3.30PM". */
const TIME_RANGE = String.raw`${TIME_TOKEN}(?:\s*(?:to|[-–—])\s*${TIME_TOKEN})?`;

/**
 * The sessions of one day: "10AM - 1PM & 2.30PM - 5.30PM", "1PM, 3PM & 5PM".
 * A time that says what it is ("7pm, 6.30pm doors", "10am - 7pm, 6pm last
 * admission") is not a session. In "10am & 2pm Doors open 30 minutes before"
 * the word starts the next sentence.
 */
const TIME_LIST =
  String.raw`${TIME_RANGE}(?:${JOIN}${TIME_RANGE}(?![a-z])(?!\s*(?:to|[-–—])\s*\d)` +
  String.raw`(?!\s*\(?(?:doors?|gates?|registration|check-?in|last\s+(?:entry|admission))(?:\s+opens?)?` +
  String.raw`\s*(?:$|[),;.|]|(?:${DAY_NAME_RE})\b)))*`;

const DATE_WEEKDAY = String.raw`\b(?:mon|tues?|wed(?:nes)?|thu(?:rs?)?|fri|sat(?:ur)?|sun)(?:day)?,?\s+`;

/**
 * The dates that come before the last one of a list, up to its joiner:
 * "8 Apr, 22 Apr & " of "8 Apr, 22 Apr & 28 Apr", "8, 22 & " of "8, 22 & 28 Apr".
 * A bare number opens a list only at the start of a line, so that
 * "Level 5, 22 Apr" is one date.
 */
const EARLIER_DATES =
  String.raw`(?:(?<![\d.:])(?:(?:${DATE_WEEKDAY})?\d{1,2}\s+${MONTH_RE}|${DATE_WEEKDAY}\d{1,2}|(?<=^|[:;|•] |[ap]m |\bon )\d{1,2})${JOIN}` +
  String.raw`(?:(?:${DATE_WEEKDAY})?\d{1,2}(?:\s+${MONTH_RE})?${JOIN})*)?`;

/** Every session of a TIME_LIST. */
function readTimes(list: string): { start_time: string; end_time: string | null }[] {
  const times: { start_time: string; end_time: string | null }[] = [];
  for (const range of list.match(new RegExp(TIME_RANGE, "gi")) ?? []) {
    const [start, end] = range.match(new RegExp(TIME_TOKEN, "gi")) ?? [];
    const start_time = start ? parseTimeToHHMM(start) : null;
    if (start_time) times.push({ start_time, end_time: end ? parseTimeToHHMM(end) : null });
  }
  return times;
}

/** Every day of a list of dates. A day without a month has the month of the next one. */
function readDates(list: string): { day: string; month: string }[] {
  const bareDay = new RegExp(String.raw`^\s*(?:${DATE_WEEKDAY})?(\d{1,2})\s*$`, "i");
  const dates: { day: string; month: string }[] = [];
  let month: string | undefined;
  for (const item of list.split(new RegExp(JOIN, "i")).reverse()) {
    const named = item.match(/(\d{1,2})\s*([a-z]{3})/i);
    if (named) month = named[2];
    const day = named?.[1] ?? item.match(bareDay)?.[1];
    if (day && month) dates.unshift({ day, month });
  }
  return dates;
}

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
  const lines = datedLines(text, String.raw`\s*:\s*`, { source, dropped });
  const results = lines.flatMap((l) => l.sessions);
  return results.length > 0 ? results : null;
}

/**
 * EXPLICIT format: individual date+time per session.
 * Handles: separate <p>, <br>-separated, with/without comma, "to"/"-"/"–" separators,
 * &nbsp; entities, colon times (4:15PM), dot times (2.30PM), start-only times.
 */
function tryParseExplicit(text: string, source?: string): OccurrenceInsert[] | null {
  const lines = datedLines(text, String.raw`,?\s*`, { source });
  const results = lines.flatMap((l) => l.sessions);
  // Two lines make a list, counting one on a day that does not exist: the other
  // is still real ("Sun, 28 Feb 2027 8PM, Mon, 29 Feb 2027 8PM").
  return lines.length >= 2 && results.length > 0 ? results : null;
}

/**
 * The only dated line of a text, when it names several sessions: "Wed, 1 Jul
 * 2026 2pm - 2.45pm & 4pm - 4.45pm", "6 & 7 Jun 2026, 7.30pm". One line is weak
 * evidence ("PH: 1 & 2 Jan 2027 10am" beside the weekly hours), so it is read
 * after the other formats.
 */
function tryParseOneDatedLine(text: string): OccurrenceInsert[] | null {
  // No source: tryParseExplicit read the same line and reported its days.
  const [line, ...others] = datedLines(text, String.raw`,?\s*`);
  if (!line || others.length > 0 || line.partial || line.named < 2) return null;
  return line.sessions.length > 0 ? line.sessions : null;
}

interface DatedLine {
  sessions: OccurrenceInsert[];
  /** How many sessions the line names, those on days that do not exist included. */
  named: number;
  /** More dates stand right before this one, in a form that is not read: a run or an odd list. */
  partial: boolean;
}

/**
 * Every "[Day,] DD Mon YYYY<separator>TIME[, TIME & TIME ...]" of a text. In
 * "8 Apr & 22 Apr 2026" the year is written once, after the last date, and
 * `yearBesideDay` gives each earlier one its year from the date after it: from
 * the last, a list of "6 Jun, 4 Jul, ... & 2 Jan 2027" would start in 2027.
 */
function datedLines(
  text: string,
  separator: string,
  { source, dropped }: Pick<DayPlace, "source" | "dropped"> = {},
): DatedLine[] {
  const re = new RegExp(
    String.raw`(${EARLIER_DATES})(?:${DATE_WEEKDAY})?(\d{1,2})\s+(\w{3})\s+(\d{4})${separator}(${TIME_LIST})`,
    "gi",
  );
  const unread = new RegExp(
    String.raw`(?:[-–—]|\b(?:to|till|until)|\b\d{1,2}(?:\s+${MONTH_RE}(?:\s+\d{4})?)?${JOIN})\s*$`,
    "i",
  );
  const lines: DatedLine[] = [];
  // A weekday before a list can be any of its days' ("Fri & Sat, 28 & 29 Aug").
  const written = (day: string, month: string) => ({
    month: MONTHS[month.toLowerCase()],
    day: Number(day),
    weekday: null,
  });
  for (const m of text.matchAll(re)) {
    const [line, earlier, day, month, year, timesPart] = m;
    if (MONTHS[month.toLowerCase()] === undefined) continue;
    const partial = unread.test(text.slice(0, m.index));
    const days = readDates(partial ? `${day} ${month}` : `${earlier}${day} ${month}`);
    const times = readTimes(timesPart);
    const sessions: OccurrenceInsert[] = [];
    let next = { ...written(day, month), year: Number(year) };
    for (const d of [...days].reverse()) {
      const its = written(d.day, d.month);
      next = { ...its, year: yearBesideDay(its, next, "before", "&") };
      const place = { text, source, line, dropped };
      const date = parseDateStr(d.day, d.month, String(next.year), place);
      if (date) sessions.unshift(...times.map((t) => ({ date, ...t })));
    }
    lines.push({ sessions, named: days.length * times.length, partial });
  }
  return lines;
}

/**
 * Extract weekday numbers from a "days part" string.
 * Handles lists ("Mon, Thu & Fri"), ranges ("Tue - Fri", "Wed to Sun"),
 * and "and" connectors ("Friday and Saturday").
 */
function extractWeekdaysFromDaysPart(daysPart: string): number[] {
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
  const rangeRe = new RegExp(DAY_RANGE, "gi");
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
function tryParseRecurring(lines: string): {
  weekdays: number[];
  startTime: string | null;
  endTime: string | null;
  slots?: WeeklySlot[];
  /**
   * The days the text calls closed. Empty when its hours are not those of all
   * other days: they are one date's, or stand by days in a form that is not read.
   */
  closed: Set<number>;
} | null {
  const closures = readClosedDays(lines);
  const { text, closed } = closures;
  // Patterns 1-3: days followed by their times, with or without a separator.
  const bands = readWeeklyBands(closures);
  const allWeekdays = [...new Set(bands.flatMap((b) => b.weekdays))];
  let firstStart: string | null = bands[0]?.times[0].start_time ?? null;
  let firstEnd: string | null = bands[0]?.times[0].end_time ?? null;
  let found = bands.length > 0;
  let m: RegExpExecArray | null;

  // Pattern 4: Standalone time "7pm - 8pm" (no day names — may be a schedule with day context elsewhere)
  if (!found) {
    let ofOneDate = false;
    const timeOnly = new RegExp(String.raw`(${TIME_TOKEN})\s*(?:to|[-–])\s*(${TIME_TOKEN})`, "gi");
    while ((m = timeOnly.exec(text)) !== null) {
      if (!found) ofOneDate = endsInOneDate(text.slice(0, m.index));
      found = true;
      const startTime = parseTimeToHHMM(m[1]);
      const endTime = parseTimeToHHMM(m[2]);
      if (!firstStart && startTime) {
        firstStart = startTime;
        firstEnd = endTime;
      }
    }
    // If we only found times without days, return a minimal result
    if (found && allWeekdays.length === 0) {
      return {
        weekdays: [],
        startTime: firstStart,
        endTime: firstEnd,
        closed: ofOneDate || weekdaysNamed(text, closed).length > 0 ? new Set() : closed,
      };
    }
  }

  // Pattern 5: "Every 2nd Friday of the month" / "Last Friday of the month"
  // with ordinal or positional + day name, followed by time elsewhere
  if (!found) {
    const ordinal = new RegExp(
      String.raw`(?:every\s+)?(?:(?:first|second|third|fourth|last|1st|2nd|3rd|4th)\s+(?:and\s+)?)+` +
        String.raw`((?:${DAY_NAME_RE})(?:\s*(?:and|&|,)\s*(?:${DAY_NAME_RE}))*)` +
        String.raw`(?:\s+of\s+the\s+month)?`,
      "gi",
    );
    while ((m = ordinal.exec(text)) !== null) {
      const weekdays = extractWeekdaysFromDaysPart(m[1]);
      if (weekdays.length === 0) continue;
      found = true;
      for (const w of weekdays) {
        if (!allWeekdays.includes(w)) allWeekdays.push(w);
      }
    }
    // Also try to find a time somewhere in the text
    if (found) {
      const timeRe = new RegExp(String.raw`(${TIME_TOKEN})\s*(?:to|[-–])\s*(${TIME_TOKEN})`, "gi");
      const tm = timeRe.exec(text);
      if (tm) {
        firstStart = parseTimeToHHMM(tm[1]);
        firstEnd = parseTimeToHHMM(tm[2]);
      } else {
        // Single time
        const singleTimeRe = new RegExp(String.raw`(${TIME_TOKEN})`, "gi");
        const stm = singleTimeRe.exec(text);
        if (stm) {
          firstStart = parseTimeToHHMM(stm[1]);
        }
      }
    }
  }

  // Pattern 6: "DayNames, HH:MM - TIMEwithAMPM" where first time lacks AM/PM
  // e.g., "Every Tuesday and Friday, 12:30 - 1pm"
  if (!found) {
    const looseTime = new RegExp(
      String.raw`(?:every\s+)?` +
        String.raw`((?:${DAY_NAME_RE})(?:\s*(?:,|&|and|to|-)\s*(?:${DAY_NAME_RE}))*)` +
        String.raw`\s*[,:]\s*(${TIME_TOKEN_LOOSE})\s*(?:to|[-–])\s*(${TIME_TOKEN})`,
      "gi",
    );
    while ((m = looseTime.exec(text)) !== null) {
      const daysPart = m[1];
      if (/\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)\b/i.test(daysPart)) continue;
      const weekdays = openWeekdays(daysPart, closed);
      if (weekdays.length === 0) continue;

      found = true;
      const startTime = parseTimeLoose(m[2]);
      const endTime = parseTimeToHHMM(m[3]);
      if (!firstStart && startTime) {
        firstStart = startTime;
        firstEnd = endTime;
      }
      for (const w of weekdays) {
        if (!allWeekdays.includes(w)) allWeekdays.push(w);
      }
    }
  }

  if (!found || allWeekdays.length === 0) return null;
  allWeekdays.sort((a, b) => a - b);
  return {
    weekdays: allWeekdays,
    startTime: firstStart,
    endTime: firstEnd,
    slots: weeklySlots(text, bands),
    closed,
  };
}

/** "Sat, 23 Jan 2027 " before "7.30pm - 9.30pm", but not the end of a run: "5 Dec - 31 Jan 2027 ". */
function endsInOneDate(text: string): boolean {
  const date = text.match(
    new RegExp(
      String.raw`([-–—]|\b(?:to|till|until))?\s*(?:${DATE_WEEKDAY})?\b\d{1,2}(?:st|nd|rd|th)?\s+${MONTH_NAME}(?:\s+\d{4})?\W*$`,
      "i",
    ),
  );
  return date !== null && date[1] === undefined;
}

const ORDINAL = String.raw`(?:first|second|third|fourth|last|1st|2nd|3rd|4th)`;
const ORDINAL_NUMBER: Record<string, number> = {
  first: 1,
  second: 2,
  third: 3,
  fourth: 4,
  last: -1,
};

interface ClosedDays {
  closed: Set<number>;
  /** The text with blanks for every closed day, so that no hours are read for it. */
  text: string;
  /** Where hours may follow that hold for the days not named: "Closed on Mondays 10am - 6pm". */
  hoursOfOthers: number[];
}

/** A space on the same line. A closed day and the open ones mostly stand on two. */
const GAP = String.raw`[^\S\n]`;

/** "Fri, 25 Dec 2026", "25 & 26 Dec", "1 January (Fri)", "Fri, Dec 25". */
const CLOSED_DATE =
  String.raw`(?:${DATE_WEEKDAY})?(?:\b\d{1,2}\s*(?:,|&|and|[-–—])\s*)*\b(?:\d{1,2}(?:st|nd|rd|th)?\s+${MONTH_NAME}|${MONTH_NAME}\s+\d{1,2}\b)` +
  String.raw`(?:,?\s+\d{4}\b)?(?:\s*\((?:${DAY_NAME_RE})\))?`;
/**
 * What a text calls closed: a date, a weekday or the holidays. "Mon 21" is the
 * weekday of a date in a form that is not read. "Mondays, 25 Dec" is two things.
 */
const CLOSABLE =
  String.raw`(?:${CLOSED_DATE}|\bPH\b|\b(?:(?:public|school)\s+)?holidays?\b|\bweek(?:end|day)s?\b` +
  String.raw`|\b(?:${DAY_NAME_RE})\b(?:(?<=days)|(?!,?${GAP}*\d{1,2}(?:st|nd|rd|th)?\b(?![.:]\d|\s*[ap]m|\s*(?:to|[-–—])\s*${TIME_TOKEN}))))`;
const CLOSABLE_DAYS = String.raw`${CLOSABLE}(?:(?:\s*(?:,|&|/|\band\b|\bor\b|\bto\b|[-–—]))+\s*${CLOSABLE})*`;

/** After "closed": " on Mondays", ": Mon & Tue". The second group is the days. */
const DAYS_AHEAD = new RegExp(
  String.raw`^:?(${GAP}*|(?:\s+(?:on|every|all))+\s+)(${CLOSABLE_DAYS})`,
  "i",
);
/** Before "closed": "Monday: ", "Sun & PH ", "Mondays are ", "Mon (". */
const DAYS_BEHIND = new RegExp(
  String.raw`(${CLOSABLE_DAYS})(${GAP}*[:–—-]|${GAP}+(?:is|are)\b)?${GAP}*\(?$`,
  "i",
);
/** What makes the days before "closed" no days of it: "1st Mon: ", or a run's dates, "5 Dec - 31 Jan 2027 ". */
const NOT_BEHIND = new RegExp(
  String.raw`\b${ORDINAL}\s+(?:${CLOSABLE_DAYS})(?:${GAP}|[:–—(-])*$` +
    String.raw`|${MONTH_NAME}\s+(?:\d{4}\s*)?(?:[-–—]|to|till|until)\s*(?:${DATE_WEEKDAY})?\d{1,2}\s+${MONTH_NAME}\s+\d{4}${GAP}*$`,
  "i",
);
/** "Open Tue - Sun closed Mon 10am - 6pm": the days before "closed" are the open ones. */
const OPEN_BEHIND = new RegExp(
  String.raw`\bopens?(?:\s+(?:on|every|daily))?:?\s+${CLOSABLE_DAYS}${GAP}*$`,
  "i",
);
/** Something else that is closed: "Christmas Day: ", "1st Mon: ". Not "Opening hours: ". */
const LABEL_BEHIND = new RegExp(
  String.raw`(?:\b(?:${DAY_NAME_RE}|weds|thurs?|day|eve|year|christmas)|(?<!\b(?:hours?|timings?)${GAP}*):|[–—-])(?:${GAP}+(?:is|are))?${GAP}*$`,
  "i",
);
/** "The shop is closed on Sundays" says nothing about the event. */
const NOT_THE_EVENT = new RegExp(
  String.raw`\b(?:office|counter|hotline|registrations?|bookings?|sales?|roads?|shop|caf[eé]|restaurant)(?:${GAP}+(?:is|are))?${GAP}*$`,
  "i",
);
const HOURS = String.raw`\d{1,2}(?:[.:]\d{2})?\s*(?:[ap]m\b|(?:to|[-–—])\s*\d)`;
const HOURS_NEXT = new RegExp(String.raw`^(?:\s*\([^)]*\))?\s*[,:–—-]?\s*${HOURS}`, "i");
/** "Mon - Fri closed for lunch" and "Fri closed (1pm - 2pm)" are open. */
const CLOSED_ENDS = new RegExp(
  String.raw`^\s*?(?:$|[\n),.;|/•]|\((?!for\b|\s*${HOURS})|open|daily|${HOURS})`,
  "i",
);
const CLOSED_NEXT = new RegExp(String.raw`^\s*[:–—-]?\s*\(?closed\b`, "i");
const DAY_WITH_HOURS = new RegExp(String.raw`\b(?:${DAY_NAME_RE})\s*[,:]?\s*${HOURS}`, "i");

/**
 * Take the closed days out of a text. The word stands after its days ("Monday:
 * Closed", "Sun & PH closed") or before them ("Closed on Mondays", "(closed
 * Mon)"), and open days with their hours can stand on its other side: in
 * "Monday: Closed Tuesday - Sunday: 10am - 6pm" it is Monday that is closed.
 */
function readClosedDays(lines: string): ClosedDays {
  const closed = new Set<number>();
  const hoursOfOthers: number[] = [];
  let text = lines;
  const blank = (from: number, to: number) => {
    text = text.slice(0, from) + text.slice(from, to).replace(/\S/g, " ") + text.slice(to);
  };
  const close = (days: string, from: number, to: number) => {
    for (const day of closedWeekdays(days)) closed.add(day);
    blank(from, to);
  };
  for (const { index, 0: word } of lines.matchAll(/\bclosed\b/gi)) {
    const before = text.slice(0, index);
    const after = lines.slice(index + word.length);
    const ahead = after.match(DAYS_AHEAD);
    const rest = ahead ? after.slice(ahead[0].length) : "";
    const hoursNext = HOURS_NEXT.test(rest);
    if (NOT_THE_EVENT.test(before)) {
      // Its days are no days of the event, open or closed.
      if (ahead && !hoursNext) blank(index, index + word.length + ahead[0].length);
      continue;
    }

    const aloneOnItsLine = before.endsWith("\n") && /^\s*?(?:\n|$)/.test(after);
    const beside = aloneOnItsLine ? before.trimEnd() : before;
    const daysBehind = NOT_BEHIND.test(beside) ? null : beside.match(DAYS_BEHIND);
    // Six days behind and one ahead: it is the one that is closed.
    const openBehind =
      ahead !== null &&
      (OPEN_BEHIND.test(before) ||
        (daysBehind !== null && closedWeekdays(daysBehind[1]).length === 6 && !daysBehind[2]));
    const behind = openBehind ? null : daysBehind;

    // Days ahead with hours of their own are open, when "closed" has days or a
    // label behind it. "Closed on" always looks ahead.
    const aheadIsOpen = hoursNext || CLOSED_NEXT.test(rest);
    const looksAhead =
      ahead?.[1].trim() ||
      openBehind ||
      (behind ? !behind[2] && !aheadIsOpen : !(aheadIsOpen && LABEL_BEHIND.test(before)));

    if (ahead && looksAhead) {
      const days = hoursNext ? closedPart(ahead[2], before, rest) : ahead[2];
      const end = index + word.length + ahead[0].length - ahead[2].length + days.length;
      const inBrackets = before.endsWith("(") && text[end] === ")";
      const from = inBrackets ? index - 1 : index - (before.match(/,\s*$/)?.[0].length ?? 0);
      const to = inBrackets ? end + 1 : end;
      close(days, from, to);
      if (closed.size > 0) hoursOfOthers.push(to);
    } else if (behind && before.endsWith("(")) {
      // "Mon - Fri (closed for lunch)" is open.
      if (after.startsWith(")")) close(behind[1], behind.index!, index + word.length + 1);
    } else if (behind && (ahead || CLOSED_ENDS.test(after))) {
      close(behind[1], behind.index!, index + word.length);
    }
  }
  return { closed, text, hoursOfOthers };
}

/** The weekdays of a CLOSABLE_DAYS list. "Fri, 25 Dec" closes no other Friday. */
function closedWeekdays(days: string): number[] {
  const weekly = days
    .replace(new RegExp(CLOSED_DATE, "gi"), " ")
    .replace(/weekends?/gi, "Sat - Sun")
    .replace(/weekdays?/gi, "Mon - Fri");
  return extractWeekdaysFromDaysPart(weekly);
}

/**
 * The closed days of a list that has hours after it. "Closed Mon, Tue - Sun
 * 10am - 6pm": the days after the last comma are open. "Closed on Mon, Tue 10am
 * - 6pm" is closed on both.
 */
function closedPart(days: string, before: string, rest: string): string {
  const [, head, mark, tail] = days.match(/^(.*)(,|\s\/\s)(.*)$/s) ?? [];
  if (!tail) return days;
  const tailIsOpen =
    mark !== "," ||
    new RegExp(DAY_RANGE, "i").test(tail) ||
    /[&/]|\band\b/i.test(head) || // "Wed & PH, Tue": the list ended before the comma
    closedWeekdays(head).length === 0 ||
    DAY_WITH_HOURS.test(before) ||
    DAY_WITH_HOURS.test(rest);
  return tailIsOpen ? head.trimEnd() : days;
}

/**
 * The days of a list or range that are not closed. A day the list names by
 * itself is open whatever is closed on it: "Every Sat & Sun".
 */
function openWeekdays(daysPart: string, closed: Set<number>): number[] {
  const weekdays = extractWeekdaysFromDaysPart(daysPart);
  const byName = extractWeekdaysFromDaysPart(daysPart.replace(new RegExp(DAY_RANGE, "gi"), " "));
  const open = weekdays.filter((d) => !closed.has(d) || byName.includes(d));
  return open.length > 0 ? open : weekdays;
}

/**
 * The open weekdays a text names anywhere. Names that merely PREFIX a concrete
 * date ("Mon, 8 Jun") name that date, not a weekly cadence: a plain range like
 * "Mon, 8 Jun 2026 - Sun, 14 Mar 2027" is not "Every Sun & Mon"
 * (gbtb/Disney Garden of Wonder).
 */
function weekdaysNamed(text: string, closed: Set<number>): number[] {
  const cadence = text.replace(
    new RegExp(String.raw`\b(?:${DAY_NAME_RE})\b,?\s*(?=\d{1,2}\s+[A-Za-z]{3})`, "gi"),
    "",
  );
  return openWeekdays(cadence, closed).sort((a, b) => a - b);
}

const ALL_WEEK = [0, 1, 2, 3, 4, 5, 6];

/** Days that share their times: "Fri & Sat: 2pm & 8pm". */
interface WeeklyBand {
  weekdays: number[];
  times: { start_time: string; end_time: string | null }[];
  /** The ordinals before the days: [1, 3] for "Every 1st and 3rd Thu". */
  nth: number[];
  /** An ordinal inside the list of days ("1st Fri and 3rd Sat") belongs to one of them. */
  mixedNth: boolean;
  from: number;
  to: number;
}

/**
 * Every "<days> <times>" of a text. The days are a list, a range or both, and
 * a space, a colon or a comma stands before the times:
 *   "Every Thursdays : 8PM to 10.30PM", "Tue - Fri: 7.30pm",
 *   "Every Saturday, 2PM - 3PM", "Saturday and Sunday 1PM to 4PM",
 *   "Monday to Sunday 9pm - 2am", "Mon-Fri 6:30pm-9:30pm" (#335), and
 *   "Mon–Thu: 10.00am - 7.00pm", "Fri–Sun & PH: 10.00am - 8.00pm" — GBTB
 *   opening hours; without the en-dash the trailing day alone matched and
 *   "Botero" showed as "Every Thu".
 *
 * Hours right after a closed day ("Closed on Mondays 10am - 6pm") belong to the
 * days that the text does not name (#334).
 */
function readWeeklyBands({ text, closed, hoursOfOthers }: ClosedDays): WeeklyBand[] {
  const re = new RegExp(
    String.raw`(?:every\s+)?((?:${ORDINAL}(?:\s*(?:,|&|and))?\s+)*)` +
      String.raw`((?:${DAY_NAME_RE})(?:\s*(?:,|&|and|to|[-–—])\s*(?:${ORDINAL}\s+(?:and\s+)?)*(?:${DAY_NAME_RE}))*)` +
      String.raw`(?:(?:\s+of\s+the\s+month)?` +
      String.raw`(?:\s*\([^)]*\))?` + // skip parenthesized clauses like "(1 January 2026 to 30 June 2026)"
      String.raw`(?:\s*&\s*PH)?` + // "Fri–Sun & PH" — public holidays ride along with the day range
      String.raw`\s*[,:]\s*|\s+)(${TIME_LIST})`,
    "gi",
  );
  const bands: WeeklyBand[] = [...text.matchAll(re)].map((m) => {
    const [whole, ordinals, daysPart, timesPart] = m;
    return {
      weekdays: openWeekdays(daysPart, closed),
      times: readTimes(timesPart),
      nth: (ordinals.toLowerCase().match(new RegExp(ORDINAL, "g")) ?? []).map(
        (o) => ORDINAL_NUMBER[o] ?? parseInt(o, 10),
      ),
      mixedNth: new RegExp(String.raw`\b${ORDINAL}\b`, "i").test(daysPart),
      from: m.index,
      to: m.index + whole.length,
    };
  });
  const named = new Set([...closed, ...bands.flatMap((b) => b.weekdays)]);
  const others = ALL_WEEK.filter((d) => !named.has(d));
  for (const from of others.length > 0 ? hoursOfOthers : []) {
    const hours = text.slice(from).match(new RegExp(String.raw`^[\s,:]*(${TIME_LIST})`, "i"));
    if (!hours) continue;
    const to = from + hours[0].length;
    if (bands.some((b) => b.from < to && b.to > from)) continue;
    bands.push({
      weekdays: others,
      times: readTimes(hours[1]),
      nth: [],
      mixedNth: false,
      from,
      to,
    });
  }
  return bands.sort((a, b) => a.from - b.from);
}

/** A month or a school holiday between two bands: the second is for that time of the year only. */
const PERIOD_RE = new RegExp(String.raw`${MONTH_NAME}|\bschool\s+holidays?\b`, "i");

/**
 * The week as single sessions, when one start and end cannot describe it.
 * Undefined when one can, and when the text ties a band to something a slot
 * does not hold: a time of the year ("June Schedule") or an ordinal of one day
 * in a list. Those keep the first time for every day, as before #336.
 */
function weeklySlots(text: string, bands: WeeklyBand[]): WeeklySlot[] | undefined {
  const times = new Set(bands.flatMap((b) => b.times.map((t) => `${t.start_time}-${t.end_time}`)));
  if (times.size < 2) return undefined;
  if (bands.some((b) => b.mixedNth)) return undefined;
  if (bands.some((b, i) => i > 0 && PERIOD_RE.test(text.slice(bands[i - 1].to, b.from)))) {
    return undefined;
  }
  const slots = new Map<string, WeeklySlot>();
  for (const { weekdays, times: ofBand, nth } of bands) {
    for (const weekday of weekdays) {
      for (const t of ofBand) {
        const key = `${weekday} ${t.start_time} ${nth.join()}`;
        // "Every Sat 2pm ... Sat 2pm - 4pm" is one session: keep the end.
        if (slots.get(key)?.end_time) continue;
        slots.set(key, { weekday, ...(nth.length > 0 ? { nth } : {}), ...t });
      }
    }
  }
  return [...slots.values()].sort(
    (a, b) => a.weekday - b.weekday || a.start_time.localeCompare(b.start_time),
  );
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
    const month = MONTHS[monthStr.toLowerCase().slice(0, 3)];
    if (month === undefined) return null;
    const year = String(yearOf(month, parseInt(dayStr, 10)));
    return parseDateStr(dayStr, monthStr, year, { text, source, line, dropped });
  };

  const add = (dateList: string, times: string, line: string) => {
    for (const { day, month } of readDates(dateList)) {
      const date = dateOf(day, month, line);
      if (date) results.push(...readTimes(times).map((t) => ({ date, ...t })));
    }
  };

  // Pattern 1: "[Day,] DD Mon, DD Mon & DD Mon : TIME [- TIME]"
  const p1 = new RegExp(
    String.raw`(${EARLIER_DATES}(?:${DATE_WEEKDAY})?\d{1,2}\s+\w{3})\s*:\s*(${TIME_LIST})`,
    "gi",
  );
  for (const m of text.matchAll(p1)) add(m[1], m[2], m[0]);

  // Pattern 2: "DayName (DD Mon, DD Mon, ...) : TIME [- TIME]"
  // Also handles no-space: "Wednesday (22Apr)"
  const p2 = new RegExp(String.raw`\w+(?:day)?\s*\(([^)]+)\)\s*:\s*(${TIME_LIST})`, "gi");
  for (const m of text.matchAll(p2)) add(m[1], m[2], m[0]);

  // Allow single-date groups (e.g., "Saturday (28 Mar) : 11AM") when combined with others
  return results.length >= 1 ? results : null;
}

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
): { startDate?: string; endDate?: string } {
  // Standard: "Day, DD Mon [YYYY] - Day, DD Mon YYYY"
  const startDayMatch = eventDate.match(/\w{3},\s+(\d{1,2})\s+(\w{3})(?:\s+(\d{4}))?/);
  const endDayMatch = eventDate.match(/-\s*\w{3},\s+(\d{1,2})\s+(\w{3})\s+(\d{4})/);

  if (startDayMatch && endDayMatch) {
    // SISTIC writes the year only at the end. The start's weekday says how far
    // before it the run began ("Thu, 04 Dec - Sat, 30 Jan 2027": 2025); the
    // end's own year put a run across New Year backwards, with no session (#267).
    const written = (m: RegExpMatchArray) => ({
      month: MONTHS[m[2].toLowerCase()],
      day: parseInt(m[1], 10),
      weekday: weekdayBefore(eventDate, m.index! + m[0].search(/\d/)),
    });
    const end = { ...written(endDayMatch), year: parseInt(endDayMatch[3], 10) };
    const startYear =
      startDayMatch[3] ?? String(yearBesideDay(written(startDayMatch), end, "before", "-", listed));
    const from = { text: eventDate, source };
    return {
      startDate: parseDateStr(startDayMatch[1], startDayMatch[2], startYear, from) ?? undefined,
      endDate: parseDateStr(endDayMatch[1], endDayMatch[2], endDayMatch[3], from) ?? undefined,
    };
  }

  // Month-only: "Apr & May 2026"
  const monthMatch = eventDate.match(/(\w{3})\s*&\s*(\w{3})\s+(\d{4})/);
  if (monthMatch) {
    const startMonth = MONTHS[monthMatch[1].toLowerCase().slice(0, 3)];
    const endMonth = MONTHS[monthMatch[2].toLowerCase().slice(0, 3)];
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

/** Strip tags, decode entities and collapse whitespace. What was more than one line stays so. */
function toLines(html: string): string {
  return html
    .replace(/<br\s*\/?>|<\/?(?:p|div|li|ul|ol|tr|h\d)\b[^>]*>/gi, "\n")
    .replace(/<[^>]+>/g, " ") // strip remaining HTML tags
    .replace(/&amp;amp;/g, "&") // double-encoded &
    .replace(/&amp;/g, "&") // single-encoded &
    .replace(/&nbsp;/g, " ") // non-breaking space
    .replace(/\s+/g, (space) => (space.includes("\n") ? "\n" : " "))
    .trim();
}

/**
 * `source` names the scraper whose digest line a day not on the calendar goes on.
 * `listed` is the first day of the run `eventDate` writes, for `yearBesideDay`.
 */
export function parseOccurrenceText(
  notes: string,
  eventDate: string,
  source?: string,
  listed?: string,
): OccurrenceTextResult | null {
  if (!notes || notes.trim().length === 0) return null;

  const lines = toLines(notes);
  const plain = lines.replace(/\n/g, " ");

  if (plain.length === 0) return null;

  // Try EXPLICIT-WITH-TIME-LIST (date followed by ":" and a list of times)
  // before EXPLICIT so the colon + time-list pattern is captured intact.
  const dropped: string[] = [];
  const explicitTimeList = tryParseExplicitWithTimeList(plain, dropped, source);
  if (explicitTimeList) return { occurrences: explicitTimeList };

  // Try EXPLICIT (individual date+time per session)
  const explicit = tryParseExplicit(plain, source);
  if (explicit) return { occurrences: explicit };

  // Try GROUPED (specific dates grouped with shared times)
  const grouped = tryParseGrouped(
    plain,
    groupedSessionYear(eventDate, sgtDate(new Date().toISOString())),
    dropped,
    source,
  );
  if (grouped) return { occurrences: grouped };

  // Try RECURRING (weekday patterns) on what is left. A line whose only day does
  // not exist gave no session, and its weekday is no weekly rule either:
  // "Saturday (31 Apr) : 11AM" is not every Saturday. A rule beside it stands.
  const left = dropped.reduce((t, line) => {
    const at = t.replace(/\n/g, " ").indexOf(line);
    return at < 0 ? t : `${t.slice(0, at)} ${t.slice(at + line.length)}`;
  }, lines);
  const recurring = tryParseRecurring(left);
  if (!recurring?.weekdays.length) {
    const oneLine = tryParseOneDatedLine(plain);
    if (oneLine) return { occurrences: oneLine };
  }
  if (recurring) {
    const { startDate, endDate } = parseDateRangeFromEventDate(eventDate, source, listed);
    let weekdays = recurring.weekdays;

    // If no weekdays found in notes, try extracting from eventDate
    // e.g., "Opens on all Tuesdays to Sundays" or "Daily".
    if (weekdays.length === 0 && eventDate) {
      const listing = readClosedDays(toLines(eventDate));
      weekdays = weekdaysNamed(listing.text, new Set([...recurring.closed, ...listing.closed]));
    }
    // "10am - 6pm, closed on Mondays" is every other day.
    if (weekdays.length === 0 && recurring.closed.size > 0) {
      weekdays = ALL_WEEK.filter((d) => !recurring.closed.has(d));
    }

    const { slots, startTime, endTime } = recurring;
    const schedulePattern =
      slots && weekdays.length === 7
        ? undefined
        : buildSchedulePattern(
            `${plain} ${eventDate}`,
            weekdays,
            slots ? null : startTime,
            slots ? null : endTime,
          );

    return {
      weekdays: weekdays.length > 0 ? weekdays : undefined,
      startTime: startTime ?? undefined,
      endTime: endTime ?? undefined,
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
