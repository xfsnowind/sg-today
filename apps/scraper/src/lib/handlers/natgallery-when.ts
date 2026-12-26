/**
 * Extract the visible "When:" prose block from a NatGallery detail HTML page.
 *
 * NatGallery's CMS puts placeholder timestamps in the schema.org JSON-LD when
 * an event has no single concrete start/end (long-running exhibitions,
 * recurring guided tours). The real schedule is rendered as plain text inside
 * the page body, in shapes like:
 *
 *   <span><b>When:</b> <br />English: Thu–Sun 3.30pm<br />Mandarin: Sat–Sun 2.30pm</span>
 *   <span><b>When:</b> Ongoing</span>
 *   <span><b>When:</b> 13 Sep 2025 – 23 Aug 2026</span>
 *
 * `extractWhenBlock` returns the inner text after "When:" with `<br>` tags
 * normalised to " | " so that downstream parsers can treat each line as a
 * separate session. Returns null if no When block is present.
 */

import type { OccurrenceInsert } from "@sg-today/types";
import { MONTH_MAP, ymdIfReal } from "../dates/date-utils.js";
import { MONTH, WEEKDAY } from "../dates/schedule-parser.js";
import { addDays, dayDiff, fromISO, SGT, weekdayOf } from "../dates/sgt-time.js";
import { htmlToText } from "../fetch/html-utils.js";
import { extractWeekdaysFromDaysPart } from "../occurrences/occurrence-text-parser.js";

const WHEN_BLOCK_RE = /<span[^>]*>\s*<b>\s*When\s*:\s*<\/b>([\s\S]*?)<\/span>/i;

export function extractWhenBlock(html: string): string | null {
  if (!html) return null;
  const m = WHEN_BLOCK_RE.exec(html);
  if (!m) return null;

  const raw = m[1];
  const text = raw
    .replace(/<br\s*\/?>/gi, " | ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/[\u2013\u2014]/g, "-") // en-dash, em-dash → hyphen
    .replace(/\s+/g, " ")
    .trim();

  if (!text) return null;
  if (/^ongoing$/i.test(text)) return null; // unparseable — let P1 fallback handle it
  return text;
}

/**
 * True when `when` (as `extractWhenBlock` returns it) closes a date range on
 * the SGT day of `end`: "9 Jan - 14 Mar 2027", "Now till 14 Mar 2027". The
 * line must write the year. A date that closes no range does not count: it may
 * be the one day of an event whose JSON-LD range is filler, also when a dash
 * parts it from its weekday ("Sunday - 14 Mar 2027").
 */
export function whenLineEndsOn(when: string, end: string): boolean {
  const day = fromISO(end).setZone(SGT);
  if (!day.isValid) return false;
  const closingDate = String.raw`0?${day.day}\s+${day.toFormat("MMM")}[a-z]*\s+${day.year}\b`;
  // The weekday must open its line: "9 Jan 2027, Sat - 14 Mar 2027" is a range.
  const dash = String.raw`(?<!(?:^|\|)\s*(?:mon|tue|wed|thu|fri|sat|sun)[a-z]*\s*)-`;
  return new RegExp(String.raw`(?:${dash}|\b(?:to|till|until)\b)\s*${closingDate}`, "i").test(when);
}

/** What a festival page says of a programme's times, each text under a label of its own. */
export interface ProgrammeTimes {
  /** "16, 23, 30 Jan 2027" */
  when: string;
  /** "Mon–Thu, 10am – 7pm | Fri–Sun, 10am – 11pm" */
  time: string;
}

/**
 * The two texts of the festival layout, which has a label in one block and its value in
 * the next (#864): `<div><span><b>Time:</b></span></div> <div class="w-full"> 8–9pm </div>`.
 */
export function extractProgrammeTimes(html: string): ProgrammeTimes | null {
  const valueOf = (label: string) => {
    const block = new RegExp(
      String.raw`<b>\s*${label}\s*:\s*</b>\s*</span>\s*</div>\s*<div[^>]*>([\s\S]*?)</div>`,
      "i",
    ).exec(html);
    return htmlToText((block?.[1] ?? "").replace(/<br\s*\/?>/gi, " | "));
  };
  const [when, time] = [valueOf("When"), valueOf("Time")];
  return when && time ? { when, time } : null;
}

const DASH = String.raw`\s*[-–—]\s*`;
const AND = /\s*(?:,|&|\band\b)\s*/;
const DATE = String.raw`(\d{1,2})(?:\s+(${MONTH}))?(?:\s+(\d{4}))?`;
const DAY_OR_RUN = new RegExp(`^${DATE}(?:${DASH}${DATE})?$`, "i");

/** No programme is longer, and a year with a slip in it is not read as one. */
const MAX_RUN_DAYS = 366;

/**
 * The days that "15–17 Jan, 22–24 Jan 2027" names, or null when one of them does not
 * read or comes before the one in front of it. A month or a year that is not written is
 * that of the day behind. `year` is for a text without any.
 */
export function readDays(text: string, year?: number): string[] | null {
  const parts = text.split(AND).map((part) => DAY_OR_RUN.exec(part));
  if (!parts.every((part) => part !== null)) return null;
  const ends = parts.flatMap((m) => (m[4] ? [m.slice(1, 4), m.slice(4)] : [m.slice(1, 4)]));

  const dates: string[] = [];
  let month: number | undefined;
  let itsYear = year;
  for (const [day, monthName, ownYear] of ends.reverse()) {
    const monthBehind = month;
    if (monthName) month = MONTH_MAP[monthName.slice(0, 3).toLowerCase()];
    if (ownYear) itsYear = Number(ownYear);
    if (month === undefined || itsYear === undefined) return null;
    // "31 Dec – 2 Jan 2027" begins in 2026.
    if (!ownYear && monthBehind !== undefined && month > monthBehind) itsYear--;
    const date = ymdIfReal(itsYear, month, Number(day));
    if (!date || date >= (dates[0] ?? "9999")) return null;
    dates.unshift(date);
  }
  if (dayDiff(dates.at(-1)!, dates[0]) >= MAX_RUN_DAYS) return null;

  return parts.flatMap((m) => {
    const first = dates.shift()!;
    const last = m[4] ? dates.shift()! : first;
    return Array.from({ length: dayDiff(last, first) + 1 }, (_, i) => addDays(first, i));
  });
}

const CLOCK = String.raw`(?:\d{1,2}(?:[.:]\d{2})?(?:\s*[ap]m)?|noon|midnight)`;
const HOURS = new RegExp(`^(${CLOCK})(?:${DASH}(${CLOCK}))?$`, "i");

type Hours = Pick<OccurrenceInsert, "end_time"> & { start_time: string };

/** The sessions of a day in "2–3.30pm & 5–6.30pm", or null when one of them does not read. */
function readHours(text: string): Hours[] | null {
  const sessions = text.split(AND).map((part): Hours | null => {
    const [, from, to] = HOURS.exec(part) ?? [];
    if (!from) return null;
    const end = to ? clockOf(to) : null;
    const start = to ? startBefore(from, to, end) : clockOf(from);
    return start && (end || !to) ? { start_time: start, end_time: end } : null;
  });
  return sessions.every((session) => session !== null) ? sessions : null;
}

/** "8–9pm" is all in the evening, "11.30–12.30pm" is not, and "10pm – 2am" ends the next day. */
function startBefore(from: string, to: string, end: string | null): string | null {
  if (!end) return null;
  const own = clockOf(from);
  if (own) return own < end || end < "08:00" ? own : null;
  const meridiem = to.slice(-2).toLowerCase();
  const readings = [clockOf(from, meridiem), meridiem === "pm" && clockOf(from, "am")];
  return readings.find((clock) => clock && clock < end) || null;
}

/** "8.30pm" as "20:30". `meridiem` is for a clock that has none of its own. */
function clockOf(text: string, meridiem?: string): string | null {
  const word = text.toLowerCase();
  if (word === "noon") return "12:00";
  if (word === "midnight") return "00:00";
  const [, hour, minute = "00", own = meridiem] =
    /^(\d+)(?:[.:](\d+))?\s*([ap]m)?$/.exec(word) ?? [];
  if (!/^[ap]m$/.test(own ?? "") || +hour < 1 || +hour > 12 || +minute > 59) return null;
  return `${String((+hour % 12) + (own === "pm" ? 12 : 0)).padStart(2, "0")}:${minute}`;
}

const DATED = String.raw`\d{1,2}(?:${DASH}\d{1,2})?\s+${MONTH}\b`;
/** "Patricia Mok: 29 Jan, 8pm": a name says nothing of when. It stands only before a day. */
const NAME = new RegExp(String.raw`^[^\d:]+:\s*(?=${DATED})`, "i");
const DATES_OF_LINE = new RegExp(String.raw`^(\d[^:]*\b${MONTH})\s*[,:]\s*(?=\d)`, "i");
const WEEKDAYS_OF_LINE = new RegExp(
  String.raw`^(${WEEKDAY}(?:\s*(?:[-–—,&]|to\b|and\b)\s*${WEEKDAY})*)\s*[,:]?\s+(?=\d)`,
  "i",
);

/** One entry of `Time:`: its hours, on the dates or the weekdays that it names, else on every day. */
interface Entry {
  on: "dates" | "weekdays" | "every day";
  holdsOn: (day: string) => boolean;
  hours: Hours[];
}

function readEntry(text: string, run: string[]): Entry | null {
  const line = text.replace(NAME, "").replace(/\s*\(outdoors?\)$/i, "");
  const dates = DATES_OF_LINE.exec(line);
  const weekdays = dates ? null : WEEKDAYS_OF_LINE.exec(line);
  const hours = readHours(line.slice((dates ?? weekdays)?.[0].length ?? 0));
  if (!hours) return null;
  if (dates) {
    const days = daysOfRun(dates[1], run);
    return days && { on: "dates", holdsOn: (day) => days.includes(day), hours };
  }
  if (weekdays) {
    const open = extractWeekdaysFromDaysPart(weekdays[1]);
    return { on: "weekdays", holdsOn: (day) => open.includes(weekdayOf(day)), hours };
  }
  return { on: "every day", holdsOn: () => true, hours };
}

/** The days of `run` that a text without a year names, or null when one is not in it. */
function daysOfRun(text: string, run: string[]): string[] | null {
  const years = new Set(run.map((day) => Number(day.slice(0, 4))));
  const readings = [...years].map((year) => readDays(text, year));
  return readings.find((days) => days?.every((day) => run.includes(day))) ?? null;
}

const FROM_DAY = new RegExp(
  String.raw`^(?:from\s+(\d{1,2}\s+${MONTH})|(\d{1,2}\s+${MONTH})\s+onwards)\s*:\s*`,
  "i",
);

/**
 * Every session of a programme, or null when its two texts do not read to the end or
 * contradict each other: nothing is guessed. An entry of `Time:` can hold for all days,
 * for weekdays ("Mon–Thu, 10am – 7pm") or for dates ("15 Jan, 7.30–8pm"), and "From 1
 * Feb:" gives the hours of the rest of the run.
 */
export function readProgrammeSessions({ when, time }: ProgrammeTimes): OccurrenceInsert[] | null {
  const [days, ...elsewhere] = when.split(/\s*;\s*/);
  const run = readDays(days);
  if (!run) return null;
  // "; Funan: 15 Jan – 28 Feb 2027" is a second place. The programme is on for longer than that.
  const isInRun = (place: string) =>
    readDays(place.replace(/^[^\d:]+:\s*/, ""))?.every((day) => run.includes(day));
  if (!elsewhere.every(isInRun)) return null;

  // The hours that hold from a day on, the last such day first.
  const periods: { from: string; entries: Entry[] }[] = [{ from: run[0], entries: [] }];
  for (const text of time.split(/\s*\|\s*/)) {
    const change = FROM_DAY.exec(text);
    if (change) {
      const from = daysOfRun(change[1] ?? change[2], run)?.[0];
      if (!from || from <= periods[0].from) return null;
      periods.unshift({ from, entries: [] });
    } else if (periods.length > 1) {
      return null; // It can be for the days before or after that day.
    }
    const entry = readEntry(text.slice(change?.[0].length ?? 0), run);
    if (!entry) return null;
    periods[0].entries.push(entry);
  }

  const sessions: OccurrenceInsert[] = [];
  for (const day of run) {
    const { entries } = periods.find(({ from }) => from <= day)!;
    const [on, ...others] = new Set(entries.map((entry) => entry.on));
    const its = entries.filter((entry) => entry.holdsOn(day));
    if (!on || others.length > 0) return null;
    if (on === "dates" && its.length === 0) return null; // It has a show, and no hour.
    if (on === "weekdays" && its.length > 1) return null; // Which of the two hours?
    const hours = its.flatMap((entry) => entry.hours);
    hours.sort((a, b) => a.start_time.localeCompare(b.start_time));
    sessions.push(...hours.map((session) => ({ date: day, ...session })));
  }
  return sessions.length > 0 ? sessions : null;
}
