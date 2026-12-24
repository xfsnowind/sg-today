/**
 * Schedule parsing utilities — reusable across all sources.
 * Handles recurring schedules, multi-session dates, grouped dates.
 * Extracted from sistic.ts to be shared by any source scraper.
 */

import type { OccurrenceInsert } from "@sg-today/types";
import { DateTime } from "luxon";
import {
  MONTH_MAP,
  MONTH_RE,
  parseTimeToHHMM,
  parseTimeRange,
  rangeEndOrReport,
  ymd,
  ymdIfReal,
  ymdOrReport,
} from "./date-utils.js";
import { runEndDay, sessionEndDay } from "../occurrences/occurrence-generator.js";
// That file imports this one too, so nothing here may use these while it loads.
import {
  type DateSpan,
  DATED,
  DATED_REMARK,
  RUN,
  WEEKLY,
  WEEKLY_REMARK,
  byTime,
  extractWeekdaysFromDaysPart,
  isUnderMonths,
  nameEachDay,
  readPureDates,
  readPureLines,
  readDatesInBrackets,
  readWeekdaysAndDates,
  runOf,
  scheduleLines,
  shortMonths,
  spellLines,
} from "../occurrences/occurrence-text-parser.js";
import { SGT, dayDiff, sgtDate, weekdayOf } from "./sgt-time.js";

export interface ScheduleResult {
  start: string | null;
  end: string | null;
  date: string | null;
  /** The last day written for the run. */
  endDate: string | null;
  /**
   * The day `end` falls on, when `end` is in the small hours and the source knows
   * it. "10pm - 2am" ends a day after its night, and `endDate` alone does not say
   * which of the two it is (#399). Readers work it out when this is not set.
   */
  endDay?: string;
}

/**
 * What a source's handler gives for a text whose day is not on the calendar.
 * After a null, `extractDateTime` asks the shared parser, and that takes the
 * weekday of such a day for a weekly event, or the end of a range for its start.
 */
export const NO_DATE: ScheduleResult = { start: null, end: null, date: null, endDate: null };

/** `ScheduleResult.endDay` for an end on `day`. */
export const endDayFor = (end: string | null, day: string | null): string | undefined =>
  end && day && end < "08:00" ? day : undefined;

export const DAY_MAP: Record<string, number> = {
  sun: 0,
  sunday: 0,
  sundays: 0,
  mon: 1,
  monday: 1,
  mondays: 1,
  tue: 2,
  tuesday: 2,
  tuesdays: 2,
  wed: 3,
  wednesday: 3,
  wednesdays: 3,
  thu: 4,
  thur: 4,
  thurs: 4,
  thursday: 4,
  thursdays: 4,
  fri: 5,
  friday: 5,
  fridays: 5,
  sat: 6,
  saturday: 6,
  saturdays: 6,
};

function extractDaysFromText(text: string): number[] {
  const lower = text.toLowerCase();
  const days: number[] = [];
  const rangeMatch = lower.match(
    /((?:mon|tue|wed|thu|fri|sat|sun)\w*)\s+(?:to|-|–)\s+((?:mon|tue|wed|thu|fri|sat|sun)\w*)/i,
  );
  if (rangeMatch) {
    const s = DAY_MAP[rangeMatch[1]],
      e = DAY_MAP[rangeMatch[2]];
    if (s !== undefined && e !== undefined) {
      for (let d = s; d !== (e + 1) % 7; d = (d + 1) % 7) days.push(d);
      return days;
    }
  }
  for (const [name, dow] of Object.entries(DAY_MAP)) {
    if (name.length >= 3 && lower.includes(name) && !days.includes(dow)) days.push(dow);
  }
  return days;
}

const WEEKDAY_STEM = "(?:mon|tues?|wed(?:nes)?|thu(?:rs?)?|fri|sat(?:ur)?|sun)";
export const WEEKDAY = `${WEEKDAY_STEM}(?:days?)?`;
export const MONTH =
  "(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)";

/**
 * What stands right before an hour in the sources' texts: a weekday, a date, a
 * word and a comma, an opening sign, a word such as "from", or the other end of
 * a time range. Anything else ("Session #", "Level 1 & ", "January ") may be
 * numbering what comes before the colon.
 */
const BEFORE_AN_HOUR = new RegExp(
  "(?:" +
    [
      "^",
      `\\b(?:${WEEKDAY}|\\d{1,2}(?:st|nd|rd|th)?\\s+${MONTH}|20\\d{2})\\s*[,–-]?`,
      "[a-z)]\\s*,",
      "[(|@]",
      "\\b(?:at|from|daily|weekdays?|weekends?)",
      "\\d\\s*(?:am|pm)\\s*(?:to|and|[-–&,])",
    ].join("|") +
    ")\\s*$",
  "i",
);

/**
 * A start time with no colon and the word that joins it to its end: "10am - "
 * before "12:30pm". A comma joins nothing: "registration 11am, 12:00pm start".
 */
const RANGE_START = /(?<!\d)\d{1,2}(?:\.\d{2})?\s*(?:am|pm)\s*(?:to|and|[-–&])\s*$/i;

/**
 * Cut a line at its first colon into what comes before the time and the time.
 * When that colon is inside the time ("Saturdays, 4:15PM"), the time starts at
 * its own first digit: cut at the colon it read "15PM" as 27:00 (#332).
 *
 * "4:15" can only be a time. "1:10am" can also be a number and a time of its own
 * ("Session 1:10am"), because 01 to 12 are hours too: it is one time only when
 * what stands before it can precede an hour. "19:10am" never is.
 *
 * Null for a line with no colon.
 */
function splitAtTime(line: string): { before: string; time: string } | null {
  const colon = line.indexOf(":");
  if (colon === -1) return null;
  const hour = /(?<!\d)\d{1,2}$/.exec(line.slice(0, colon));
  const minute = /^:(\d{2})(?!\d)(?:\s*(am|pm))?/i.exec(line.slice(colon));
  if (hour && minute && Number(hour[0]) < 24 && Number(minute[1]) < 60) {
    const before = line.slice(0, hour.index);
    const couldBeAnHour = Number(minute[1]) >= 1 && Number(minute[1]) <= 12;
    const morningPast12 = Number(hour[0]) > 12 && minute[2]?.toLowerCase() === "am";
    if (!couldBeAnHour || (BEFORE_AN_HOUR.test(before) && !morningPast12)) {
      // "10am - 12:00 noon": without its own am or pm the end cannot be read as
      // the end of a range, so the start keeps reading from the end as before.
      const start = (minute[2] ? RANGE_START.exec(before)?.index : undefined) ?? hour.index;
      return { before: line.slice(0, start), time: line.slice(start) };
    }
  }
  return { before: line.slice(0, colon), time: line.slice(colon + 1) };
}

/**
 * The text of HTML, trimmed. `parseMultiSessionNotes` has two chains of its own: one
 * decodes `&nbsp;` before `&amp;`, the other leaves `&amp;` as it is.
 */
function toPlainText(html: string): string {
  return html
    .replace(/<[^>]+>/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&nbsp;/g, " ")
    .trim();
}

/** The lines of a text or of HTML, without tags. */
function toLines(html: string): string[] {
  return html
    .split(/\n|<br\s*\/?>|<\/?(?:p|li|div)\b[^>]*>/i)
    .map(toPlainText)
    .filter((s) => s.length > 0);
}

const TIME = String.raw`\d{1,2}(?:[.:]\d{2})?\s*(?:am|pm)`;
const TIME_RANGE = new RegExp(String.raw`${TIME}\s*(?:to|-|–)\s*${TIME}`, "gi");
const TWELVE_HOUR_CLOCK = /^(?:0?[1-9]|1[0-2])(?:[.:][0-5]\d)?\s*(?:am|pm)$/i;

/** False for "19:10am" (a label and "10am"), "13.30PM" and "9:75pm". */
function hasPlainTimes(text: string): boolean {
  return (text.match(new RegExp(TIME, "gi")) ?? []).every((t) => TWELVE_HOUR_CLOCK.test(t));
}

/** The first session of "3pm & 8pm" or "10am - 1pm & 2pm - 5pm". */
function firstHours(times: string): { start: string; end: string | null } {
  return parseTimeRange(times) ?? { start: parseTimeToHHMM(times)!, end: null };
}

/**
 * The matches of `grammar`, when they and `remark` are the whole text. One word more
 * can turn it round ("closed", "box office", "from", "weekends only"), and no list of
 * such words is ever complete. So any other text gives null, and with it the reading
 * it had before #265, #420 and #426. So does one that opens with the dates of its run.
 */
function matchWholeText(text: string, grammar: RegExp, remark: RegExp): RegExpMatchArray[] | null {
  const { found, whole } = readPureLines(text, grammar, remark);
  return whole && !RUN.test(text) && hasPlainTimes(text) ? found : null;
}

/** An eventbrite text is a description, and only `parseListedSessions` reads one anew. */
const isDescription = (source?: string) => source === "eventbrite";

interface WeeklyEntry {
  days: number[];
  start: string;
  end: string | null;
}

/** Every line of a text that is weekdays and times and nothing else (#426). */
function parseWholeWeek(html: string): WeeklyEntry[] {
  const text = spellLines(toLines(html).join("\n"));
  const found = matchWholeText(text, WEEKLY, WEEKLY_REMARK) ?? [];
  // "Every 1st & 3rd Sat" is not every Saturday.
  if (found.some(([, ordinals]) => ordinals)) return [];
  const entries = found.map(([, , days, times]) => ({
    days: extractWeekdaysFromDaysPart(days),
    ...firstHours(times),
  }));
  return entries.sort((a, b) => a.start.localeCompare(b.start));
}

export function parseRecurringSchedule(text: string, source?: string): ScheduleResult | null {
  const fullText = toPlainText(text).replace(/\s+/g, " ");
  const today = DateTime.now().setZone(SGT);
  const todayDow = today.weekday % 7; // Luxon's Sunday is 7
  // Ahead of what the lines below give: the first entry of a day is the one taken.
  const entries = isDescription(source) ? [] : parseWholeWeek(text);

  const lines = text
    .split(/\n|<br\s*\/?>|<\/?p[^>]*>/i)
    .map(toPlainText)
    .filter((s) => s.length > 3);

  for (const line of lines) {
    const split = splitAtTime(line);
    if (split) {
      const timePart = split.time.trim();
      const days = extractDaysFromText(split.before);
      if (days.length > 0) {
        const range = parseTimeRange(timePart);
        if (range) {
          entries.push({ days, start: range.start, end: range.end });
          continue;
        }
        const single = parseTimeToHHMM(timePart);
        if (single) {
          entries.push({ days, start: single, end: null });
          continue;
        }
      }
    }
    const dtP =
      /(?:every\s+)?((?:mon|tue|wed|thu|fri|sat|sun)\w*(?:\s+(?:and|&)\s+(?:mon|tue|wed|thu|fri|sat|sun)\w*)*)[,\s]+(\d{1,2}(?:[.:]\d{2})?\s*(?:am|pm)(?:\s*(?:to|-|–)\s*\d{1,2}(?:[.:]\d{2})?\s*(?:am|pm))?)/gi;
    let dtMatch;
    while ((dtMatch = dtP.exec(line)) !== null) {
      const days = extractDaysFromText(dtMatch[1]);
      if (days.length > 0) {
        const range = parseTimeRange(dtMatch[2]);
        if (range) entries.push({ days, start: range.start, end: range.end });
        else {
          const s = parseTimeToHHMM(dtMatch[2]);
          if (s) entries.push({ days, start: s, end: null });
        }
      }
    }

    // Handles "Every Wed to Sun, 2PM" — day range joined by to/dash without a colon,
    // followed by comma + time (the dtP above misses this because "to Sun" is not
    // whitespace or comma between the day name and the time value).
    const dayRangeCommaP =
      /\b((?:every\s+)?(?:mon|tue|wed|thu|fri|sat|sun)\w*(?:\s+(?:to|and|&|–|-)\s+(?:mon|tue|wed|thu|fri|sat|sun)\w*)+)\s*,\s*(\d{1,2}(?:[.:]\d{2})?\s*(?:am|pm)(?:\s*(?:to|-|–)\s*\d{1,2}(?:[.:]\d{2})?\s*(?:am|pm))?)/gi;
    let drcMatch;
    while ((drcMatch = dayRangeCommaP.exec(line)) !== null) {
      const days = extractDaysFromText(drcMatch[1]);
      if (days.length > 0) {
        const range = parseTimeRange(drcMatch[2]);
        if (range) entries.push({ days, start: range.start, end: range.end });
        else {
          const s = parseTimeToHHMM(drcMatch[2]);
          if (s) entries.push({ days, start: s, end: null });
        }
      }
    }
  }

  const closedMatch = fullText.match(
    /closed\s+(?:on\s+)?((?:mon|tue|wed|thu|fri|sat|sun)\w*(?:\s*(?:,|&|and)\s*(?:mon|tue|wed|thu|fri|sat|sun)\w*)*)/i,
  );
  if (closedMatch && entries.length === 0) {
    const closedDays = extractDaysFromText(closedMatch[1]);
    const openDays = [0, 1, 2, 3, 4, 5, 6].filter((d) => !closedDays.includes(d));
    const range = parseTimeRange(fullText);
    const time =
      range ??
      (parseTimeToHHMM(fullText) ? { start: parseTimeToHHMM(fullText)!, end: null } : null);
    if (openDays.length > 0 && time) {
      entries.push({
        days: openDays,
        start: time.start,
        end: "end" in time ? (time as { start: string; end: string }).end : null,
      });
    }
  }

  if (entries.length === 0) return null;

  let match = entries.find((e) => e.days.includes(todayDow));
  let daysOffset = 0;
  if (!match) {
    for (let offset = 1; offset <= 7; offset++) {
      const checkDow = (todayDow + offset) % 7;
      match = entries.find((e) => e.days.includes(checkDow));
      if (match) {
        daysOffset = offset;
        break;
      }
    }
  }
  if (!match) match = entries[0];

  const date = today.plus({ days: daysOffset }).toFormat("yyyy-MM-dd");
  return { start: match.start, end: match.end, date, endDate: null };
}

const DATED_SESSION_LINE =
  /^(?:mon|tue|wed|thu|fri|sat|sun)[a-z]*,?\s+(\d{1,2})\s+([a-z]{3,9})\s+(\d{4})\s*:\s*(\d{1,2}(?:[.:]\d{2})?\s*(?:am|pm).*)$/i;
const TICKETING_WORDS =
  /\b(?:tickets?|(?:pre-?)?sales?|on[\s-]sale|book(?:ing)?s?|deadline|regist\w*|clos(?:e|es|ed|ing)|early[\s-]?bird|until)\b/i;
const DAY_MONTH = new RegExp(String.raw`\b\d{1,2}\s+(?:${MONTH_RE})`, "i");

interface DatedSession {
  dateStr: string;
  start: string;
  end: string | null;
}

/**
 * The next of `sessions`, which are earliest first, or the first of the last day when all are over.
 * Callers write `end` on `endDate`, so it is the last session's end. `runEnd` is the last
 * day of a run that can go on after them. Without an hour that day would be over at midnight.
 */
function nextSession(sessions: DatedSession[], todayYmd: string, runEnd?: string): ScheduleResult {
  const last = sessions[sessions.length - 1];
  const lastDay = runEnd && runEnd > last.dateStr ? runEnd : last.dateStr;
  const end = last.end ?? (lastDay > last.dateStr ? last.start : null);
  const from = todayYmd < last.dateStr ? todayYmd : last.dateStr;
  const chosen = sessions.find((s) => s.dateStr >= from)!;
  return {
    start: chosen.start,
    end,
    date: chosen.dateStr,
    endDate: lastDay,
    endDay: end ? endDayFor(end, sessionEndDay(lastDay, last.start, end)) : undefined,
  };
}

/**
 * Notes written one dated line per show day, earliest first:
 * "Sat, 01 Aug 2026: 9.30AM, 11.30AM & 2.30PM" is 1 Aug at 09:30. A session
 * starts at the line's first time and has an end only when that time opens
 * a range ("2PM - 4PM"). A later range on the line is a session too: the day
 * ends with it (#845).
 *
 * Empty unless every line with a time is such a line, for a real date, with
 * no second date and no ticketing words ("Ticket sales open", "booking
 * closes"). Notes with any other shape keep the readings that follow.
 */
function parseDatedSessionLines(html: string): DatedSession[] {
  const sessions: DatedSession[] = [];
  for (const line of toLines(html)) {
    if (!parseTimeToHHMM(line)) continue;
    const m = DATED_SESSION_LINE.exec(line);
    if (!m || TICKETING_WORDS.test(line) || DAY_MONTH.test(m[4])) return [];
    const mi = MONTH_MAP[m[2].slice(0, 3).toLowerCase()];
    if (mi === undefined) return [];
    const date = DateTime.fromObject(
      { year: Number(m[3]), month: mi + 1, day: Number(m[1]) },
      { zone: SGT },
    );
    if (!date.isValid) return [];
    const dateStr = date.toFormat("yyyy-MM-dd");
    const start = parseTimeToHHMM(m[4])!;
    const ranges = (m[4].match(TIME_RANGE) ?? []).flatMap((times) => parseTimeRange(times) ?? []);
    const [range, last] = [ranges[0], ranges.at(-1)];
    sessions.push({ dateStr, start, end: range?.start === start ? range.end : null });
    if (last && last.start > start) sessions.push({ dateStr, ...last });
  }
  return sessions.sort((a, b) => a.dateStr.localeCompare(b.dateStr));
}

/**
 * `source` names the scraper whose digest line a dropped day goes on. `listed` is the run
 * as the source's own fields have it.
 */
export function parseMultiSessionNotes(
  html: string,
  eventDate?: string,
  source?: string,
  listed?: DateSpan,
): ScheduleResult | null {
  const stripped = html
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .trim();

  const sgtToday = DateTime.now().setZone(SGT);
  const todayYmd = sgtToday.toFormat("yyyy-MM-dd");

  // Ahead of the weekly reading below, which takes the "Sat," of a dated
  // line for "every Saturday" and drops the date (#133).
  const dated = parseDatedSessionLines(html);
  if (dated.length > 0) return nextSession(dated, todayYmd);

  // Ahead of it too: to it "Thu & Fri (16 Apr - 17 Apr 2026)" is every week (#751).
  const inBrackets = isDescription(source)
    ? null
    : readDatesInBrackets(html, eventDate ?? "", source, listed);
  if (inBrackets?.isWhole) {
    return nextListed(inBrackets.ofRun, todayYmd, inBrackets.run.endDate);
  }

  // The readings below take the weekday of a date for "every Sunday", and the last date
  // of a run or a list for the only one. Where they read a text that is dates and
  // nothing else, these dates take the place of what they read. So do the sessions of
  // weekdays with dates or months beside them, which hold for some weeks only (#667).
  const text = isDescription(source) ? "" : spellLines(toLines(html).join("\n"));
  const run = runOf(eventDate ?? "", listed);
  const shows =
    parseDateList(text, todayYmd, eventDate) ??
    readWeekdaysAndDates(text, run, groupedSessionYear(eventDate, todayYmd));
  // A preview is before the run of the listing, and its hour is not that of the first day.
  const ofRun = shows?.filter(({ date }) => date >= (listed?.startDate ?? ""));
  const dates = shows ? nextListed(ofRun?.length ? ofRun : shows, todayYmd) : parseDailyRun(text);
  // None of the readings below knows "Daily: 11AM" (#833).
  if (dates && isUnderMonths(scheduleLines(text, run))) return dates;

  const hasDayNames =
    /(?:every\s+)?(?:mon|tue|wed|thu|fri|sat|sun)\w*\s*(?:[,:&]|to\s|and\s|-\s|–\s)/i.test(
      stripped,
    );
  const hasClosedPattern = /closed\s+(?:on\s+)?(?:mon|tue|wed|thu|fri|sat|sun)/i.test(stripped);
  if (hasDayNames || hasClosedPattern) {
    const recurring = parseRecurringSchedule(html, source);
    if (recurring) return dates ?? recurring;
  }

  if (/\d{1,2}\s+[A-Za-z]{3}\s*&\s*\d{1,2}\s+[A-Za-z]{3}\s*:/.test(stripped)) {
    const grouped = parseGroupedDates(html, groupedSessionYear(eventDate, todayYmd), source);
    if (grouped.length > 0 && dates) return dates;
    if (grouped.length > 0) {
      const upcoming = grouped.filter((s) => s.dateStr >= todayYmd);
      const chosen = upcoming.length > 0 ? upcoming[0] : grouped[grouped.length - 1];
      return {
        start: chosen.start,
        end: null,
        date: chosen.dateStr,
        endDate: grouped[grouped.length - 1].dateStr,
      };
    }
  }

  // Split on <p>, </p>, and <br> tags so that sessions separated by any HTML
  // line break are processed individually (prevents mixed range/single loss)
  const sessions = html
    .split(/<\/?p[^>]*>|<br\s*\/?>/i)
    .map((s) =>
      s
        .replace(/<[^>]+>/g, " ")
        .replace(/&nbsp;/g, " ")
        .trim(),
    )
    .filter((s) => s.length > 5);
  if (sessions.length === 0) return null;

  // Month name: 3-9 chars to cover both abbreviated ("Jul") and full ("July",
  // "September"). MONTH_MAP only stores 3-letter keys, so callers slice(0,3)
  // before lookup. Without this widening, "Sun, 5 July 2026 2PM-4PM" (from
  // SISTIC's `event_date_notes` for single-session workshops like Chinese
  // Calligraphy Workshop) would fall through both patterns and the scraper
  // would default to the listing-API start_date which may be wrong.
  const rangePatternG =
    /(\d{1,2})\s+([A-Za-z]{3,9})\s+(\d{4})[,\s]+(\d{1,2}(?:[.:]\d{2})?\s*(?:am|pm))\s*(?:to|-|–)\s*(\d{1,2}(?:[.:]\d{2})?\s*(?:am|pm))/gi;
  const singlePatternG =
    /(\d{1,2})\s+([A-Za-z]{3,9})\s+(\d{4})[,\s]+(\d{1,2}(?:[.:]\d{2})?\s*(?:am|pm))/gi;
  const parsed: { dateStr: string; start: string; end: string | null }[] = [];

  for (const session of sessions) {
    // Track dates matched by range patterns to avoid duplicates with single pattern
    const rangeMatchDates = new Set<string>();
    for (const rm of session.matchAll(rangePatternG)) {
      // .slice(0,3) makes the lookup tolerant of "July"/"September"/etc.
      const mi = MONTH_MAP[rm[2].slice(0, 3).toLowerCase()];
      if (mi === undefined) continue;
      const st = parseTimeToHHMM(rm[4]);
      if (!st) continue;
      const dateStr = ymdIfReal(+rm[3], mi, +rm[1]);
      if (!dateStr) continue; // the pattern below matches this day again and reports it
      rangeMatchDates.add(dateStr);
      parsed.push({
        dateStr,
        start: st,
        end: parseTimeToHHMM(rm[5]),
      });
    }
    // Also try single-time pattern for dates not already matched by range
    for (const sm of session.matchAll(singlePatternG)) {
      const mi = MONTH_MAP[sm[2].slice(0, 3).toLowerCase()];
      if (mi === undefined) continue;
      const st = parseTimeToHHMM(sm[4]);
      if (!st) continue;
      const dateStr = ymdOrReport(+sm[3], mi, +sm[1], stripped, source);
      if (!dateStr || rangeMatchDates.has(dateStr)) continue;
      parsed.push({
        dateStr,
        start: st,
        end: null,
      });
    }
  }

  if (parsed.length === 0) return null;
  if (dates) return dates;
  const upcoming = parsed.filter((s) => s.dateStr >= todayYmd);
  const chosen = upcoming.length > 0 ? upcoming[0] : parsed[parsed.length - 1];
  const lastDay = parsed[parsed.length - 1].dateStr;
  return {
    start: chosen.start,
    end: chosen.end,
    date: chosen.dateStr,
    endDate: lastDay,
    endDay: chosen.end
      ? endDayFor(chosen.end, sessionEndDay(lastDay, chosen.start, chosen.end))
      : undefined,
  };
}

/** A day as a text writes it. `month` is 0-11, `weekday` 0-6 from Sunday. */
export interface WrittenDay {
  month: number;
  day: number;
  weekday: number | null;
}

/**
 * One weekday right before a day ("Thu, " of "Thu, 04 Dec"). Not a plural, nor
 * one after "every" or after another weekday: "Every Sat, 15 May - 27 Jun" and
 * "Fri & Sat, 24 & 25 July" do not say which weekday the first day is.
 */
const OWN_WEEKDAY = new RegExp(
  String.raw`(?<!\b(?:every|each|${WEEKDAY}\s*(?:[,&/–—-]|and|or|to))\s*)` +
    String.raw`\b(${WEEKDAY_STEM})(?:day)?[.,]?\s*$`,
  "i",
);

const DAY_WITH_ITS_WEEKDAY = new RegExp(
  String.raw`\b(${WEEKDAY_STEM})(?:day)?[.,]?\s+(\d{1,2})\b(?:\s+(${MONTH}))?`,
  "gi",
);

/**
 * Every weekday of the text stands right before one of `dates` (YYYY-MM-DD) that falls
 * on it. "Saturdays, 5 Dec" and "Sat & Sun, 5 Dec" name more than the day.
 */
export function weekdaysFit(text: string, dates: string[]): boolean {
  const rest = text.replace(DAY_WITH_ITS_WEEKDAY, (written, weekday, day, month) => {
    const isIt = (date: string) =>
      weekdayOf(date) === DAY_MAP[weekday.slice(0, 3).toLowerCase()] &&
      Number(date.slice(8)) === Number(day) &&
      (!month || Number(date.slice(5, 7)) === MONTH_MAP[month.slice(0, 3).toLowerCase()] + 1);
    return dates.some(isIt) ? " " : written;
  });
  return !new RegExp(String.raw`\b${WEEKDAY_STEM}`, "i").test(rest);
}

const DATE_WITHOUT_YEAR = new RegExp(String.raw`\b\d{1,2}\s+${MONTH}\b(?!\s+\d{4})`, "i");

/**
 * The sessions of a text that is dates and times and nothing else, earliest first. Null
 * for any other text, and when a weekday is not that of its date.
 *
 * Null too when a year is left out ("27 Dec 8pm, 10 Jan 2027 8pm") and not certain. It is
 * when all dates are in the run `eventDate` names, or within half a year of each other and
 * in the one year that is written.
 */
function parseDateList(
  asWritten: string,
  todayYmd: string,
  eventDate?: string,
): OccurrenceInsert[] | null {
  // Without `shortMonths` "02 April" is no list, and `parseMultiSessionNotes` puts the end of the
  // first show on the last day (#834).
  const text = shortMonths(nameEachDay(asWritten));
  if (!matchWholeText(text, DATED, DATED_REMARK)) return null;
  const { sessions } = readPureDates(text, groupedSessionYear(eventDate, todayYmd));
  sessions.sort(byTime);
  const dates = sessions.map((s) => s.date);
  if (dates.length === 0 || !weekdaysFit(text, dates)) return null;
  if (DATE_WITHOUT_YEAR.test(text)) {
    const [first, last] = [dates[0], dates[dates.length - 1]];
    const run = parseEventDateExplicit(eventDate);
    const inRun =
      run?.lastDate &&
      dayDiff(run.lastDate, run.firstDate) < 365 &&
      run.firstDate <= first &&
      last <= run.lastDate;
    const oneYear = first.slice(0, 4) === last.slice(0, 4) || !/\b\d{4}\b/.test(text);
    if (!inRun && !(oneYear && dayDiff(last, first) < 183)) return null;
  }
  return sessions;
}

/** The next day of a list by its first session, and the last day by its last one. */
export function nextListed(
  sessions: OccurrenceInsert[],
  todayYmd: string,
  runEnd?: string,
): ScheduleResult {
  return nextSession(
    [...sessions].sort(byTime).map(({ date, start_time, end_time }) => ({
      dateStr: date,
      start: start_time!,
      end: end_time && end_time !== start_time ? end_time : null,
    })),
    todayYmd,
    runEnd,
  );
}

const RUN_WEEKDAY = String.raw`(?:(${WEEKDAY_STEM})(?:day)?[.,]?\s+)?`;
const DAILY_RUN = new RegExp(
  String.raw`^${RUN_WEEKDAY}\d{1,2}(?:\s+${MONTH}(?:\s+\d{4})?)?` +
    String.raw`\s*(?:to|[-–—])\s*${RUN_WEEKDAY}\d{1,2}\s+${MONTH}(?:\s+\d{4})?` +
    String.raw`\s*[,:]?\s*(${TIME}(?:\s*(?:to|[-–—])\s*${TIME})?)[\s.]*$`,
  "i",
);

/**
 * "Sat, 19 Dec 2026 - Sun, 31 Jan 2027 10AM - 6PM": the first day, the last day and the
 * hours of each (#420). Null when it can be a weekly course: both ends on one weekday, or
 * a weekday at one end only.
 */
function parseDailyRun(text: string): ScheduleResult | null {
  const m = DAILY_RUN.exec(text);
  if (!m || !m[1] !== !m[2] || !hasPlainTimes(text)) return null;
  const { firstDate, lastDate } = parseEventDateExplicit(text) ?? {};
  if (!firstDate || !lastDate || firstDate > lastDate) return null;
  if (weekdayOf(firstDate) === weekdayOf(lastDate)) return null;
  // A misspelled weekday finds its year far in the past.
  if (DATE_WITHOUT_YEAR.test(text) && dayDiff(lastDate, firstDate) > 365) return null;
  if (!weekdaysFit(text, [firstDate, lastDate])) return null;
  const { start, end } = firstHours(m[3]);
  const endDay = end ? endDayFor(end, runEndDay(firstDate, lastDate, start, end)) : undefined;
  return { start, end, date: firstDate, endDate: lastDate, endDay };
}

/** "Every Sunday", "weekly", "Saturdays", "daily". */
const SAYS_WEEKLY = /\b(?:every|each|daily)\b|week|days\b/i;
const ANY_WEEKDAY = new RegExp(String.raw`\b${WEEKDAY}s?\b`, "i");

/**
 * The sessions that open a description (#266), and the next of them. The list has to begin
 * and end on `first` and `last`, the run its source gives. A heading before it can turn it
 * round ("Registration closes", "First and last lesson"), so there is none. And neither
 * the lines after it nor `about`, the title and summary, may say that the event is weekly:
 * two dates can be the ends of a course.
 */
export function parseListedSessions(
  description: string,
  about: string,
  first: string,
  last: string,
): { next: ScheduleResult; sessions: OccurrenceInsert[] } | null {
  const lines = toLines(description);
  let end = lines.length;
  while (end > 0 && !parseTimeToHHMM(lines[end - 1])) end--;
  const rest = lines.slice(end).join("\n");
  if (SAYS_WEEKLY.test(`${about}\n${rest}`) || ANY_WEEKDAY.test(rest)) return null;
  const today = sgtDate(new Date().toISOString());
  const sessions = parseDateList(lines.slice(0, end).join("\n"), today);
  if (sessions?.[0].date !== first || sessions.at(-1)!.date !== last) return null;
  return { next: nextListed(sessions, today), sessions };
}

/** The weekday the text gives the day whose digits start at `at`, 0-6 from Sunday. */
export function weekdayBefore(text: string, at: number): number | null {
  const m = OWN_WEEKDAY.exec(text.slice(Math.max(0, at - 40), at));
  return m ? DAY_MAP[m[1].slice(0, 3).toLowerCase()] : null;
}

/**
 * A range's hyphen or "to", right before its other end and that day's weekday.
 * Not the one of "2 - 5 Nov", which joins the 5 to the 2.
 */
const RANGE_JOIN = new RegExp(
  String.raw`(?<!(?<![\d.:])\d{1,2}\s*)(?:[-–—]|\b(?:to|till|until)\b)\s*(?:${WEEKDAY}[.,]?\s*)?$`,
  "i",
);

/**
 * How many years past the nearest one a range's weekday is followed. SISTIC
 * lists runs of five years ("Wed, 30 Nov - Fri, 31 Dec 2027" is SkyPark, from
 * 2022). A day has the same weekday again after five, six or eleven years, so
 * past six it could fit more than one.
 */
const LONGEST_RUN_YEARS = 6;

/**
 * The year of a day written without one, from the day beside it that has one.
 * `side` is where it stands from that day, `join` the text between the two.
 *
 * A range may be longer than a year: "Thu, 04 Dec - Sat, 30 Jan 2027" starts in
 * 2025, when 4 Dec is a Thursday. The days of a list lie within a year of each
 * other, in any order: "Sat, 20 Jun & Sat, 9 May 2026" is all 2026. The weekday
 * chooses among those years; it was right for each of the 1,119 year-less
 * starts sistic had stored on 2026-12-23.
 *
 * With no weekday, or none that fits, it is the first of them: the nearest year
 * that keeps a range in order ("30 Dec - 14 Feb 2027" starts in 2026), and in a
 * list the known day's own year unless the other one is nearer. So it is when
 * the known day's weekday contradicts its year: that text got a year wrong.
 *
 * A misspelled weekday leads to another year: in "Thu, 5 Jun - Sun, 14 Jun 2026"
 * to 2025. `listed` is the second witness: the run's first day (YYYY-MM-DD) as
 * the source's own field has it. The first year that either of them names is taken.
 */
export function yearBesideDay(
  day: WrittenDay,
  known: WrittenDay & { year: number },
  side: "before" | "after",
  join: string,
  listed?: string,
): number {
  const knownAt = Date.UTC(known.year, known.month, known.day);
  const gap = (year: number) => Date.UTC(year, day.month, day.day) - knownAt;
  const back = gap(known.year) <= 0 ? known.year : known.year - 1;
  const ahead = gap(known.year) >= 0 ? known.year : known.year + 1;
  const [inOrder, other, step] = side === "before" ? [back, ahead, -1] : [ahead, back, 1];

  let years: number[];
  if (RANGE_JOIN.test(join)) {
    const longer = Array.from({ length: LONGEST_RUN_YEARS }, (_, i) => inOrder + (i + 1) * step);
    // The other way round only within the year that is written.
    years = [inOrder, ...(other === known.year ? [other] : []), ...longer];
  } else {
    // "6 Sep 2028 & 29 Feb": the nearer year has no 29 Feb, the written one has.
    const nearer =
      Math.abs(gap(inOrder)) <= Math.abs(gap(other)) &&
      ymdIfReal(inOrder, day.month, day.day) !== null;
    const keepsOrder = inOrder === known.year || nearer;
    years = keepsOrder ? [inOrder, other] : [other, inOrder];
  }
  const fits = (d: WrittenDay, year: number) =>
    ymdIfReal(year, d.month, d.day) !== null &&
    new Date(Date.UTC(year, d.month, d.day)).getUTCDay() === d.weekday;
  const trusted = known.weekday === null || fits(known, known.year);
  const named = (year: number) =>
    (trusted && fits(day, year)) || ymdIfReal(year, day.month, day.day) === listed;
  return years.find(named) ?? years[0];
}

/**
 * The year of a range's first day that is written without one: the last day's,
 * or the year before when it would lie after that day ("28 Dec - 3 Jan 2027").
 *
 * They are compared as written: `Date` would put "31 Apr" on 1 May. Unlike
 * `yearBesideDay` this does not follow a weekday to a run of more than a year,
 * and so a misspelled one leads nowhere.
 */
export function yearOfFirstDay(
  first: { month: number; day: number },
  last: { year: number; month: number; day: number },
): number {
  const liesAfter = first.month - last.month || first.day - last.day;
  return liesAfter > 0 ? last.year - 1 : last.year;
}

/**
 * A range as YYYY-MM-DD, or null when its first day does not exist, or no month
 * has its last. `year` is null for a first day written without one. `text` and
 * `source` are for the digest, as for `ymdOrReport`.
 */
export function readRange(
  first: { year: number | null; month: number; day: number },
  last: { year: number; month: number; day: number },
  text: string,
  source?: string,
): { start: string; end: string } | null {
  const year = first.year ?? yearOfFirstDay(first, last);
  const start = ymdOrReport(year, first.month, first.day, text, source);
  const end = start && rangeEndOrReport(last.year, last.month, last.day, text, source);
  return start && end ? { start, end } : null;
}

/** After four digits: not a longer number, and not a time ("2030hrs"). */
const NOT_A_CLOCK = String.raw`(?!\d|h(?:rs?)?\b|\s+(?:hrs|hours)\b)`;
const NAMED_DAY = new RegExp(
  String.raw`\b(\d{1,2})(?:\s*&\s*(\d{1,2}))?\s+([A-Za-z]{3,9})(?:\s+(\d{4})${NOT_A_CLOCK})?`,
  "gi",
);
const YEAR_ALONE = new RegExp(String.raw`\b(20\d{2})${NOT_A_CLOCK}`, "gi");
const COMPACT_RANGE = new RegExp(
  String.raw`(?<!\d)(\d{1,2})\s*[-–—&]+\s*(?:[A-Za-z]+,\s*)?(\d{1,2})\s+([A-Za-z]{3,9})\s+(\d{4})` +
    NOT_A_CLOCK,
  "i",
);

/**
 * Every "DD Mon" a text names, with its year, in the text's order. DD may have a
 * weekday in front, and the year is OPTIONAL: many strings put it only at the
 * end ("Fri, 15 May & Sat, 16 May 2026").
 *
 * "DD & DD Month YYYY" is two days of one month. Audit 2026-06-21 P1a-Fix-5
 * (Young Moon "24 & 25 July 2026, 8pm"): without group 2, the leading "24" did
 * not match (no whitespace+month directly after it) and the string fell through
 * to COMPACT_RANGE, which can't extract time.
 */
function namedDays(
  text: string,
  inYearWindow: (year: number) => boolean,
  listed?: string,
): { year: number; month: number; days: number[] }[] {
  // Past the window, a number off the quarter hour is still a year and not a
  // time: a run can have begun long ago ("01 Dec 2023 - 31 Dec 2026", #270).
  const isYear = (n: number) => inYearWindow(n) || (n > 2000 && n < 2100 && (n % 100) % 15 !== 0);

  const isDay = (n: number) => n >= 1 && n <= 31;
  const found = [...text.matchAll(NAMED_DAY)].flatMap((m) => {
    const month = MONTH_MAP[m[3].slice(0, 3).toLowerCase()];
    const [day, day2, year] = [m[1], m[2], m[4]].map(Number);
    if (month === undefined || !isDay(day)) return [];
    return {
      month,
      day,
      days: isDay(day2) ? [day, day2] : [day],
      // Of a pair ("Sat, 24 & 25 July") the weekday can name either day.
      weekday: m[2] ? null : weekdayBefore(text, m.index),
      year: isYear(year) ? year : null,
      at: m.index,
      end: m.index + m[0].length,
    };
  });

  // No day has a year of its own. One on its own is the year of the day it
  // follows ("Sun, 14 Feb, 2027"), or of the first ("2026 season: 15 & 16 May").
  if (found.length > 0 && found.every((d) => d.year === null)) {
    for (const m of text.matchAll(YEAR_ALONE)) {
      const owner = found.filter((d) => d.at < m.index).pop() ?? found[0];
      if (inYearWindow(Number(m[1]))) owner.year ??= Number(m[1]);
    }
  }
  // The others take theirs from the next day that has one, else the one before.
  const settle = (i: number, from: number) => {
    const [d, known] = [found[i], found[from]];
    if (!d || d.year !== null || !known || known.year === null) return;
    const join = i < from ? text.slice(d.end, known.at) : text.slice(known.end, d.at);
    const side = i < from ? "before" : "after";
    d.year = yearBesideDay(d, { ...known, year: known.year }, side, join, listed);
  };
  for (let i = found.length - 1; i >= 0; i--) settle(i, i + 1);
  for (let i = 0; i < found.length; i++) settle(i, i - 1);

  return found.flatMap(({ year, month, days }) => (year === null ? [] : [{ year, month, days }]));
}

/**
 * Parse the FIRST and LAST explicit session dates from a SISTIC `event_date`
 * string when it disagrees with `start_date` / `end_date`.
 *
 * SISTIC's listing API often has `start_date` set to the ticket-release day
 * (or rehearsal/preview), not the actual first show. The detail API's
 * `event_date` carries the canonical performance dates as visible on the
 * event page. Examples that need this parser:
 *
 *   "From Wed, 29 Jul 2026"                  → first = 29 Jul, last = null
 *   "Fri, 15 May & Sat, 16 May 2026"         → first = 15 May, last = 16 May
 *   "Thu, 26 Nov - Sun, 29 Nov 2026"         → first = 26 Nov, last = 29 Nov
 *   "Sat, 24 Oct & Sun, 25 Oct 2026"         → first = 24 Oct, last = 25 Oct
 *   "8 May 2026 - 24 May 2026"               → first = 8 May, last = 24 May
 *   "Tue & Wed, 23 - 24 Jun 2026"            → first = 23 Jun, last = 24 Jun
 *   "Sat, 30 May 2026 - Sun, 31 May 2026, 7.30pm" → first = 30 May, last = 31 May, time = 19:30
 *
 * Returns { firstDate: ISO YYYY-MM-DD, lastDate: ISO YYYY-MM-DD | null,
 *          time: HH:MM | null } when at least one explicit date is present;
 * null otherwise. Time is captured opportunistically if the string ends with
 * "X.YYpm" / "Xpm". `source` names the scraper whose digest line a day the
 * calendar does not have goes on. `listed` is for `yearBesideDay`.
 */
export function parseEventDateExplicit(
  eventDate: string | null | undefined,
  source?: string,
  listed?: string,
): { firstDate: string; lastDate: string | null; time: string | null } | null {
  if (!eventDate) return null;
  const text = toPlainText(eventDate)
    // A time with its line break lost: "22 November 202610:30am".
    .replace(/\b20\d{2}(?=\d{1,2}(?:[.:]\d{2})?\s*(?:am|pm))/gi, "$& ")
    .replace(/\s+/g, " ");
  if (!text) return null;

  // A four-digit number after a month is a year only inside this window; it
  // keeps a 24-hour time ("16 May 1930hrs") from being read as one. The SGT
  // year -2..+4 was the fixed 2024..2030 when this was written (#135).
  const sgtYear = DateTime.now().setZone(SGT).year;
  const inYearWindow = (y: number) => y >= sgtYear - 2 && y <= sgtYear + 4;
  const named = namedDays(text, inYearWindow, listed);

  // Each day once, by its date as written. One the calendar does not have maps
  // to null and keeps its place, so that the day after it is not taken for it.
  const uniqueDates = new Map<string, string | null>();
  if (named.some(({ year }) => inYearWindow(year))) {
    for (const { year, month, days } of named) {
      for (const day of days) {
        uniqueDates.set(ymd(year, month, day), ymdOrReport(year, month, day, text, source));
      }
    }
  }

  // Trigger: fire whenever event_date contains explicit dates the listing
  // API might disagree with. Two accepted shapes:
  //   (a) "From <date>"           — explicit preview-vs-show split
  //   (b) Multiple explicit dates — discrete list ("X & Y") or range ("X - Y")
  // The CALLER is responsible for skipping this function when
  // event_date_notes contains a complex schedule (recurring / multi-show /
  // matinee etc.) — in those cases DeepSeek picks a safer date than the
  // start of the prose range, which is often a preview week.
  const hasFromPrefix = /\bFrom\s+(?:[A-Za-z]+,\s*)?\d{1,2}\s+[A-Za-z]+(?:\s+\d{4})?/i.test(text);

  if ((uniqueDates.size === 1 && hasFromPrefix) || uniqueDates.size >= 2) {
    const sorted = [...uniqueDates].sort(([a], [b]) => a.localeCompare(b));
    const firstDate = sorted[0][1];
    // The run's first day does not exist: the listing's date stands, and not
    // the run's second day, or its last ("From Sun, 29 Feb - Sun, 14 Mar 2027").
    if (firstDate === null) return null;
    const lastDate = sorted.length > 1 ? sorted[sorted.length - 1][1] : null;
    const timeMatch = /(\d{1,2})(?:[.:](\d{2}))?\s*(am|pm)/i.exec(text);
    let time: string | null = null;
    if (timeMatch) {
      let h = parseInt(timeMatch[1], 10) % 12;
      if (timeMatch[3].toLowerCase() === "pm") h += 12;
      const mm = timeMatch[2] ? parseInt(timeMatch[2], 10) : 0;
      time = `${String(h).padStart(2, "0")}:${String(mm).padStart(2, "0")}`;
    }
    return { firstDate, lastDate, time };
  }

  // "Compact range" with shared month — only one year+month combo, two days.
  // e.g. "Tue & Wed, 23 - 24 Jun 2026"  /  "Sat, 23 - Sun, 24 May 2026"
  //
  // The first day does not start inside a number: the match began in the
  // previous year and read its last two digits as the first day, so "Fri, 01
  // Dec 2023 - Thu, 31 Dec 2026" ran 23 to 31 Dec 2026 (#270).
  const cm = COMPACT_RANGE.exec(text);
  if (cm) {
    const mi = MONTH_MAP[cm[3].slice(0, 3).toLowerCase()];
    const y = parseInt(cm[4], 10);
    const first = mi == null ? null : ymdIfReal(y, mi, parseInt(cm[1], 10));
    const last = mi == null ? null : ymdIfReal(y, mi, parseInt(cm[2], 10));
    if (first && inYearWindow(y)) return { firstDate: first, lastDate: last, time: null };
  }

  return null;
}

/**
 * The days `event_date` names, as UTC-midnight milliseconds, earliest first.
 * A day without its own year takes the year of the next day that has one,
 * one less when its month comes later ("30 Dec - 14 Feb 2027" starts on
 * 30 Dec 2026).
 */
function eventDateDays(eventDate: string): number[] {
  const tokens = [...eventDate.matchAll(/\b(\d{1,2})\s+([A-Za-z]{3,9})(?:\s+(\d{4}))?/g)]
    .map((m) => ({
      day: parseInt(m[1], 10),
      mi: MONTH_MAP[m[2].slice(0, 3).toLowerCase()],
      year: m[3] ? parseInt(m[3], 10) : null,
    }))
    .filter((t) => t.mi !== undefined);
  const days: number[] = [];
  let later: { mi: number; year: number } | null = null;
  for (const t of tokens.reverse()) {
    const year: number | null = t.year ?? (later ? later.year - (t.mi > later.mi ? 1 : 0) : null);
    if (year === null) continue;
    days.push(Date.UTC(year, t.mi, t.day));
    later = { mi: t.mi, year };
  }
  return days.sort((a, b) => a - b);
}

/**
 * The year of a grouped session date, which the notes write without one.
 *
 * When `event_date` names a run of two or more days, the date takes the year
 * that puts it inside the run: in "Fri, 15 May - Sat, 27 Feb 2027", 15 May
 * is 2026 and 26 Feb is 2027. A date that no year puts inside the run keeps
 * the earliest year `event_date` names. A year is a word 20xx, so "2000hrs"
 * and a postcode are not years.
 *
 * Otherwise the year comes from one day: the one `event_date` names, 1 Jan
 * of the earliest year it names, or today. The date takes that day's year,
 * or the year after when that would put it more than six months before the
 * day: "2 Jan" seen on 20 Dec is the coming January.
 */
export function groupedSessionYear(
  eventDate: string | undefined,
  todayYmd: string,
): (month: number, day: number) => number {
  const days = eventDate ? eventDateDays(eventDate) : [];
  const years = eventDate
    ? [...eventDate.matchAll(/\b20\d{2}\b/g)].map((m) => parseInt(m[0], 10))
    : [];
  if (days.length > 0 && days[days.length - 1] > days[0]) {
    const startMs = days[0];
    const endMs = days[days.length - 1];
    const firstYear = new Date(startMs).getUTCFullYear();
    const lastYear = new Date(endMs).getUTCFullYear();
    const earliestYear = Math.min(...years);
    return (month, day) => {
      for (let y = firstYear; y <= lastYear; y++) {
        const ms = Date.UTC(y, month, day);
        if (ms >= startMs && ms <= endMs) return y;
      }
      return earliestYear;
    };
  }
  const anchor = new Date(
    days[0] ??
      (years.length > 0 ? Date.UTC(Math.min(...years), 0, 1) : Date.parse(`${todayYmd}T00:00:00Z`)),
  );
  const year = anchor.getUTCFullYear();
  const earliestMs = Date.UTC(year, anchor.getUTCMonth() - 6, anchor.getUTCDate());
  return (month, day) => (Date.UTC(year, month, day) < earliestMs ? year + 1 : year);
}

/**
 * Expand grouped sessions ("30 Dec & 31 Dec: 8pm") into dated sessions,
 * each date in the year `yearOf` gives its month (0-11) and day.
 */
function parseGroupedDates(
  html: string,
  yearOf: (month: number, day: number) => number,
  source?: string,
): { dateStr: string; dateMs: number; start: string }[] {
  const lines = html
    .split(/\n|<br\s*\/?>|<\/?p[^>]*>/i)
    .map(toPlainText)
    .filter((s) => s.length > 3);
  const results: { dateStr: string; dateMs: number; start: string }[] = [];
  for (const line of lines) {
    const split = splitAtTime(line);
    if (!split) continue;
    const dateMatches = [...split.before.matchAll(/(\d{1,2})\s+([A-Za-z]{3})/g)];
    if (!dateMatches.length) continue;
    const t = parseTimeToHHMM(split.time);
    if (!t) continue;
    for (const dm of dateMatches) {
      const mi = MONTH_MAP[dm[2].toLowerCase()];
      if (mi === undefined) continue;
      const day = parseInt(dm[1], 10);
      const year = yearOf(mi, day);
      // A day the calendar does not have is dropped, not rolled over into the
      // next month: "29 Feb" put in a common year was a session on 1 Mar (#269).
      const dateStr = ymdOrReport(year, mi, day, line, source);
      if (dateStr === null) continue;
      results.push({ dateStr, dateMs: Date.UTC(year, mi, day), start: t });
    }
  }
  return results.sort((a, b) => a.dateMs - b.dateMs);
}
