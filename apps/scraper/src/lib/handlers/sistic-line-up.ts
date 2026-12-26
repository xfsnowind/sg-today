/**
 * The line-up in the description of a weekly SISTIC show, and the shows that it leaves out (#899):
 * "8 & 9 Jan – Nesia Ardi", "• 05 December - Nesia".
 *
 * A show is left out only when the line-up is sure to be the whole programme. With any doubt the show
 * is on every week, as the notes of the page say (#903):
 *
 * | The page | Why its dates are no programme |
 * | --- | --- |
 * | is open on more than three weekdays | they are talks and specials, and the doors are open without them |
 * | has no month with two dated lines | one line is a special night |
 * | has for a weekday less than three dates, or at most half of its shows from the first to the last | these are special nights too |
 * | has such dates for at most half of its weekdays | "Every Friday: resident trio" is not in the dates of the Saturdays |
 * | has a dated line that is not read, or a day of a missing show in another line | that show can be on |
 * | has a date that does not exist or is on another weekday | it can be the day of that show |
 * | names all other nights, or a house band for these weekdays | these nights are on without a guest |
 *
 * A weekday without such dates keeps its shows. So do the weeks after the last date of a line-up,
 * which can be not announced yet. All of this is read from the page, and not from what is left of it
 * today: else a show would be on the site until one day and gone from the next.
 */
import type { OccurrenceInsert, ScraperEvent } from "@sg-today/types";
import { MONTH_MAP, ymd } from "../dates/date-utils.js";
import { MONTH, WEEKDAY, weekdaysFit } from "../dates/schedule-parser.js";
import { addDays, dayDiff, sgtDate, weekdayOf } from "../dates/sgt-time.js";
import { recordStructureWarning } from "../health/structure-warnings.js";
import {
  DATED,
  DATED_REMARK,
  extractWeekdaysFromDaysPart,
  readPureDates,
  readPureLines,
  shortMonths,
} from "../occurrences/occurrence-text-parser.js";

/** Of a show that is on once a week. A page with more weekdays is open every day, or nearly. */
const MOST_WEEKDAYS = 3;

const DAY = String.raw`\d{1,2}(?:st|nd|rd|th)?`;
const DAYS = String.raw`${DAY}(?:\s*(?:,|&|/|[-–—]|and|to)\s*${DAY})*`;
/** "18 & 19 Dec – James Flynn", "• 05 December - Nesia", "8 & 9 January | 2 Tone Collective". */
const LINE = new RegExp(
  String.raw`^[^\p{L}\d]*(.*?\b(${MONTH})\b(?:\s+\d{4})?)\s*[-–—|:]` +
    // "8 & 9 Jan: 8pm" are hours, and "5 Jan - 30 Jan" is a run.
    String.raw`(?!\s*\d{1,2}(?:[.:]\d|\s*[ap]m\b)|\s*${DAYS}\s+${MONTH}\b)(.*\p{L}.*)$`,
  "iu",
);
/** "15 & 16 Jan", "15&16Jan", "15th & 16th of January". */
const DAYS_AND_MONTH = String.raw`(${DAYS})\s*(?:of\s+)?(${MONTH})\b`;
/**
 * Any line that begins with a day: "15 & 16 Jan (TBC)", "Fri, 15 Jan onwards", "Jan 15 – Flynn",
 * "15/1 – Flynn", "1月15日 – Flynn".
 */
const BEGINS_WITH_DAY = new RegExp(
  String.raw`^[^\p{L}\d]*(?:${WEEKDAY}\b[^\p{L}\d]*)*` +
    String.raw`(?:${DAYS_AND_MONTH}|${MONTH}\s+${DAY}(?!\d)|\d{1,2}/\d{1,2}(?!\d)|\d{1,2}月\d)`,
  "iu",
);
const DAYS_OF_MONTH = new RegExp(String.raw`(?<!\d)${DAYS_AND_MONTH}`, "gi");

const NO_SHOW = String.raw`\b(?:closed|cancell?ed|postpon\w+|no\s+(?:shows?|performances?))\b`;
const HAS_NO_SHOW = new RegExp(NO_SHOW, "i");
/** It is of the whole night at the beginning or the end: not in "Nesia Ardi (bar closed at 1am)". */
const IS_NO_SHOW = new RegExp(String.raw`^\W*${NO_SHOW}|${NO_SHOW}\W*$`, "i");

/** "2 Jan – Sold out" says that there is a show, and not who plays. */
const IS_SOLD_OUT = /^\W*(?:sold[\s-]?out|fully[\s-]?booked)\W*$/i;

/** "All other Fridays: The House Band", "Other nights: …", "on every other weekend". */
const OTHER_NIGHTS =
  /\b(?:all|any|every)\s+(?:the\s+)?other\b|\bother\s+(?:nights?|evenings?|days?|dates?|weekends?|weeks?)\b/i;
/** Who plays when there is no guest. */
const HOUSE_BAND =
  /\bhouse\s+band\b|\bresident\s+(?:\w+\s+){0,2}(?:artists?|band|dj|duo|group|musicians?|pianist|quartet|quintet|singer|trio)\b/i;

interface Night {
  dates: string[];
  month: string;
  isOff: boolean;
  isSoldOut: boolean;
}

/** The dates of "18 & 19 Dec". Without a year it is that of these weeks: a run can have it twice. */
function datesOf(list: string, today: string): string[] {
  const yearNear = (month: number, day: number) => {
    const away = (year: number) => Math.abs(dayDiff(ymd(year, month, day), today));
    const year = Number(today.slice(0, 4));
    return [year, year - 1, year + 1].reduce((best, its) => (away(its) < away(best) ? its : best));
  };
  // The grammar of a dated line has an hour.
  const dated = `${list}: 12am`;
  if (!readPureLines(dated, DATED, DATED_REMARK).whole) return [];
  return readPureDates(dated, yearNear).sessions.map(({ date }) => date);
}

/** The night of a line, or null when the line is no part of a line-up or is not read. */
function readNight(line: string, today: string): Night | null {
  const [, days, month, who] = LINE.exec(line) ?? [];
  if (!days) return null;
  const list = shortMonths(days)
    .replace(/(\d)(?:st|nd|rd|th)\b/gi, "$1")
    .replace(/\b(\d{1,2})\s*[-–—]\s*(\d{1,2})(?=\s)/g, (range, first, last) =>
      Number(last) === Number(first) + 1 ? `${first} & ${last}` : range,
    );
  const dates = datesOf(list, today);
  // "15 & 32 Jan" and "Fri, 16 Jan" of a Saturday are mistyped, and which day is meant is not known.
  const isReal = dates.length === list.match(/\b\d{1,2}\b/g)?.length && weekdaysFit(list, dates);
  const isOff = IS_NO_SHOW.test(who);
  if (!isReal || (!isOff && HAS_NO_SHOW.test(who))) return null;
  return { dates, month: month.slice(0, 3).toLowerCase(), isOff, isSoldOut: IS_SOLD_OUT.test(who) };
}

const monthOf = (day: string) => day.slice(0, 7);

/**
 * Every show of the run from the first of the month of `first` on, also those that are over: the
 * weekly shows of a run that goes on for more than a year begin with today.
 */
function showsSince(
  first: string,
  days: string[],
  run: { opens?: string; weekdays: readonly number[] },
): string[] {
  const over: string[] = [];
  const opens = run.opens ?? days[0];
  for (let day = `${monthOf(first)}-01`; day < days[0]; day = addDays(day, 1)) {
    if (day >= opens && run.weekdays.includes(weekdayOf(day))) over.push(day);
  }
  return [...over, ...days];
}

/** How many dates of one weekday are a programme. Two are a special night and one more. */
const FEWEST_DATES = 3;

/**
 * The shows that the line-up leaves out, or none when it is not the whole programme.
 *
 * @param shows of the whole run, also those that are over
 * @param lineUp the dates that say who plays, and all dates that say that there is a show
 */
function missingShows(
  shows: string[],
  lineUp: { played: Set<string>; on: Set<string> },
  weekdays: readonly number[],
): string[] {
  const dates = shows.filter((day) => lineUp.played.has(day));
  const inMonths = shows.filter(
    (day) => dates.filter((date) => monthOf(date) === monthOf(day)).length > 1,
  );
  const listed = inMonths.filter((day) => lineUp.played.has(day));
  const [first, last] = [listed[0], listed.at(-1)];
  if (!first || !last) return [];
  const isProgrammed = (weekday: number) => {
    const count = (days: string[]) => days.filter((day) => weekdayOf(day) === weekday).length;
    const between = inMonths.filter((day) => day >= first && day <= last);
    return count(listed) >= FEWEST_DATES && count(listed) * 2 > count(between);
  };
  const programmed = weekdays.filter(isProgrammed);
  if (programmed.length * 2 <= weekdays.length) return [];
  return inMonths.filter(
    (day) => day <= last && programmed.includes(weekdayOf(day)) && !lineUp.on.has(day),
  );
}

/** Whether `line` has one of `days` in any words, whatever the year. A run has all its days. */
function namesOneOf(days: string[], line: string): boolean {
  const named = [...line.matchAll(DAYS_OF_MONTH)].flatMap(([, list, month]) => {
    const all = list.match(/\d{1,2}/g)!.map(Number);
    const isRun = /[-–—]|to/i.test(list);
    const run = Array.from({ length: all.at(-1)! - all[0] + 1 }, (_, i) => all[0] + i);
    const at = MONTH_MAP[month.slice(0, 3).toLowerCase()];
    return (isRun ? run : all).map((day) => ymd(2000, at, day).slice(5));
  });
  return days.some((day) => named.includes(day.slice(5)));
}

/** Whether a line that is no night of the line-up can say that one of the `missing` shows is on. */
function canHaveOneOf(missing: string[], line: string): boolean {
  if (OTHER_NIGHTS.test(line) || BEGINS_WITH_DAY.test(line)) return true;
  if (!HAS_NO_SHOW.test(line) && namesOneOf(missing, line)) return true;
  const its = extractWeekdaysFromDaysPart(line);
  const isOnThen = its.length === 0 || missing.some((day) => its.includes(weekdayOf(day)));
  return HOUSE_BAND.test(line) && isOnThen;
}

/**
 * The weekly shows without those that the line-up leaves out. The digest names these, and the line
 * that keeps a line-up from being used.
 *
 * @param page the first day of its run, its weekdays and its notes, and the lines of its description
 */
export function byLineUp(
  weekly: OccurrenceInsert[],
  event: ScraperEvent,
  page: {
    opens?: string;
    weekdays: readonly number[];
    notes: string;
    lines: readonly string[];
  },
): OccurrenceInsert[] {
  const today = sgtDate(new Date().toISOString());
  const read = page.lines.map((line) => readNight(line, today));
  const nights = read.flatMap((night) => (night && !night.isOff ? [night] : []));
  const named = nights.filter(({ isSoldOut }) => !isSoldOut);
  const isLineUp = new Set(named.map(({ month }) => month)).size < named.length;
  if (!isLineUp || page.weekdays.length > MOST_WEEKDAYS) return weekly;

  const about = {
    source: "sistic",
    subject: event.source_id,
    url: event.source_url ?? undefined,
  };
  const report = (selector: string, detail: string, days?: string[]) =>
    recordStructureWarning({
      ...about,
      selector,
      detail: `${event.source_id}: ${detail}`,
      sample: days?.join(", "),
      kind: "unwritten",
    });
  const allDatesOf = (its: Night[]) => new Set(its.flatMap(({ dates }) => dates));
  const lineUp = allDatesOf(nights);
  const days = [...new Set(weekly.map(({ date }) => date))].sort();
  const unknown = [...lineUp].filter((day) => day >= today && !days.includes(day));
  if (unknown.length > 0) {
    report(
      "line-up of a weekly show",
      `its line-up has ${unknown.join(", ")}, and "${page.notes}" has no show on that day, ` +
        "so the site has none either",
    );
  }

  const missing = missingShows(
    showsSince([...lineUp].sort()[0], days, page),
    { played: allDatesOf(named), on: lineUp },
    page.weekdays,
  );
  const coming = missing.filter((day) => day >= today);
  if (coming.length === 0) return weekly;
  const unread = page.lines.find((line, i) =>
    read[i]
      ? !read[i].isOff && namesOneOf(missing, line) // in another year
      : canHaveOneOf(missing, line),
  );
  if (unread) {
    report(
      "unread line of a line-up",
      `its line-up is not used, because "${unread.slice(0, 100)}" is not read, ` +
        "and the site has shows on days that the rest of it does not have",
      coming,
    );
    return weekly;
  }
  recordStructureWarning({
    ...about,
    selector: "shows outside a line-up",
    detail: `${event.source_id} is not on the site on the days that its line-up leaves out`,
    sample: `${event.title} (${coming.join(", ")})`,
    kind: "line-up",
  });
  return weekly.filter(({ date }) => !coming.includes(date));
}
