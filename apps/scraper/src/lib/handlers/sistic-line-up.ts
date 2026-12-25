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
 * | has a single one of the shows of a month, or at most half of all | these are special nights too |
 * | has a dated line that is not read, or a day of a missing show in another line | that show can be on |
 *
 * The weeks after the last date of a line-up can be not announced yet, so they stay.
 */
import type { OccurrenceInsert, ScraperEvent } from "@sg-today/types";
import { MONTH_MAP, ymd } from "../dates/date-utils.js";
import { MONTH, WEEKDAY } from "../dates/schedule-parser.js";
import { dayDiff, sgtDate } from "../dates/sgt-time.js";
import { recordStructureWarning } from "../health/structure-warnings.js";
import {
  DATED,
  DATED_REMARK,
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
/** Any line that begins with a day: "15 & 16 Jan (TBC)", "Fri, 15 Jan onwards", "Jan 15 – Flynn". */
const BEGINS_WITH_DAY = new RegExp(
  String.raw`^[^\p{L}\d]*(?:${WEEKDAY}\b[^\p{L}\d]*)*(?:${DAYS}\s+${MONTH}\b|${MONTH}\s+${DAY}(?!\d))`,
  "iu",
);
const DAYS_OF_MONTH = new RegExp(String.raw`(?<!\d)(${DAYS})\s+(${MONTH})\b`, "gi");

const NO_SHOW = String.raw`\b(?:closed|cancell?ed|postpon\w+|no\s+(?:shows?|performances?))\b`;
const HAS_NO_SHOW = new RegExp(NO_SHOW, "i");
/** It is of the whole night at the beginning or the end: not in "Nesia Ardi (bar closed at 1am)". */
const IS_NO_SHOW = new RegExp(String.raw`^\W*${NO_SHOW}|${NO_SHOW}\W*$`, "i");

interface Night {
  /** The dates as `DATED` has them, with an hour: "18 & 19 Dec: 12am". */
  dated: string;
  month: string;
  isOff: boolean;
}

/** The night of a line, or null when the line is no part of a line-up or is not read. */
function readNight(line: string): Night | null {
  const [, days, month, who] = LINE.exec(line) ?? [];
  if (!days) return null;
  const list = shortMonths(days)
    .replace(/(\d)(?:st|nd|rd|th)\b/gi, "$1")
    .replace(/\b(\d{1,2})\s*[-–—]\s*(\d{1,2})(?=\s)/g, (range, first, last) =>
      Number(last) === Number(first) + 1 ? `${first} & ${last}` : range,
    );
  const dated = `${list}: 12am`;
  const isOff = IS_NO_SHOW.test(who);
  const isRead =
    readPureLines(dated, DATED, DATED_REMARK).whole && (isOff || !HAS_NO_SHOW.test(who));
  return isRead ? { dated, month: month.slice(0, 3).toLowerCase(), isOff } : null;
}

/** The dates of these nights. One without a year is that of these weeks: a run can have it twice. */
function datesOf(nights: Night[], today: string): Set<string> {
  const yearNear = (month: number, day: number) => {
    const away = (year: number) => Math.abs(dayDiff(ymd(year, month, day), today));
    const year = Number(today.slice(0, 4));
    return [year, year - 1, year + 1].reduce((best, its) => (away(its) < away(best) ? its : best));
  };
  const { sessions } = readPureDates(nights.map(({ dated }) => dated).join("\n"), yearNear);
  return new Set(sessions.map(({ date }) => date));
}

/**
 * The days from today on with a weekly show and none in the line-up, or none when that is not the
 * whole programme. What is over is no longer in it, so only the days since today or its first date
 * count.
 */
function missingShows(days: string[], lineUp: Set<string>, today: string): string[] {
  const isIn = (day: string) => lineUp.has(day);
  const inMonths = days.filter(
    (day) => days.filter((its) => isIn(its) && its.slice(0, 7) === day.slice(0, 7)).length > 1,
  );
  const listed = inMonths.filter(isIn);
  const last = listed.at(-1);
  if (!last) return [];
  const from = listed[0] < today ? listed[0] : today;
  const programme = inMonths.filter((day) => day >= from && day <= last);
  const isWhole = listed.length * 2 > programme.length;
  return isWhole ? programme.filter((day) => day >= today && !isIn(day)) : [];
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

/**
 * The weekly shows without those that the line-up leaves out. The digest names these, and the line
 * that keeps a line-up from being used.
 *
 * @param page its weekdays and its notes, and the lines of its description
 */
export function byLineUp(
  weekly: OccurrenceInsert[],
  event: ScraperEvent,
  page: { weekdays: readonly number[]; notes: string; lines: readonly string[] },
): OccurrenceInsert[] {
  const read = page.lines.map(readNight);
  const nights = read.flatMap((night) => (night && !night.isOff ? [night] : []));
  const isLineUp = new Set(nights.map(({ month }) => month)).size < nights.length;
  if (!isLineUp || page.weekdays.length > MOST_WEEKDAYS) return weekly;

  const report = (selector: string, detail: string, days?: string[]) =>
    recordStructureWarning({
      source: "sistic",
      selector,
      detail: `${event.source_id}: ${detail}`,
      sample: days?.join(", "),
      subject: event.source_id,
      url: event.source_url ?? undefined,
      kind: "unwritten",
    });
  const today = sgtDate(new Date().toISOString());
  const lineUp = datesOf(nights, today);
  const days = [...new Set(weekly.map(({ date }) => date))].sort();
  const unknown = [...lineUp].filter((day) => day >= today && !days.includes(day));
  if (unknown.length > 0) {
    report(
      "line-up of a weekly show",
      `its line-up has ${unknown.join(", ")}, and "${page.notes}" has no show on that day, ` +
        "so the site has none either",
    );
  }

  const missing = missingShows(days, lineUp, today);
  if (missing.length === 0) return weekly;
  const unread = page.lines.find((line, i) =>
    read[i]
      ? !read[i].isOff && namesOneOf(missing, line) // in another year
      : BEGINS_WITH_DAY.test(line) || (!HAS_NO_SHOW.test(line) && namesOneOf(missing, line)),
  );
  if (unread) {
    report(
      "unread line of a line-up",
      `its line-up is not used, because "${unread.slice(0, 100)}" is not read, ` +
        "and the site has shows on days that the rest of it does not have",
      missing,
    );
    return weekly;
  }
  report(
    "shows outside a line-up",
    "its line-up has no show on some days of its weeks, so the site has none either",
    missing,
  );
  return weekly.filter(({ date }) => !missing.includes(date));
}
