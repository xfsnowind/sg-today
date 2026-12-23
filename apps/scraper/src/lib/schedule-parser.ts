/**
 * Schedule parsing utilities — reusable across all sources.
 * Handles recurring schedules, multi-session dates, grouped dates.
 * Extracted from sistic.ts to be shared by any source scraper.
 */

import { DateTime } from "luxon";
import { MONTH_MAP, parseTimeToHHMM, parseTimeRange } from "./date-utils.js";
import { sessionEndDay } from "./occurrence-generator.js";
import { SGT } from "./sgt-time.js";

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
  thursday: 4,
  thursdays: 4,
  fri: 5,
  friday: 5,
  fridays: 5,
  sat: 6,
  saturday: 6,
  saturdays: 6,
};

function getSGTNow(): { dow: number; date: Date } {
  const now = new Date();
  const sgtNow = new Date(now.toLocaleString("en-US", { timeZone: "Asia/Singapore" }));
  return { dow: sgtNow.getDay(), date: sgtNow };
}

export function extractDaysFromText(text: string): number[] {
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

const WEEKDAY = "(?:mon|tues?|wed(?:nes)?|thu(?:rs?)?|fri|sat(?:ur)?|sun)(?:days?)?";
const MONTH =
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

export function parseRecurringSchedule(text: string): ScheduleResult | null {
  const fullText = text
    .replace(/<[^>]+>/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&nbsp;/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  const { dow: todayDow, date: sgtNow } = getSGTNow();
  const entries: { days: number[]; start: string; end: string | null }[] = [];

  const lines = text
    .split(/\n|<br\s*\/?>|<\/?p[^>]*>/i)
    .map((s) =>
      s
        .replace(/<[^>]+>/g, " ")
        .replace(/&amp;/g, "&")
        .replace(/&nbsp;/g, " ")
        .trim(),
    )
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

  const nextDate = new Date(sgtNow);
  nextDate.setDate(nextDate.getDate() + daysOffset);
  const yyyy = nextDate.getFullYear();
  const mm = String(nextDate.getMonth() + 1).padStart(2, "0");
  const dd = String(nextDate.getDate()).padStart(2, "0");

  return { start: match.start, end: match.end, date: `${yyyy}-${mm}-${dd}`, endDate: null };
}

const DATED_SESSION_LINE =
  /^(?:mon|tue|wed|thu|fri|sat|sun)[a-z]*,?\s+(\d{1,2})\s+([a-z]{3,9})\s+(\d{4})\s*:\s*(\d{1,2}(?:[.:]\d{2})?\s*(?:am|pm).*)$/i;
const TICKETING_WORDS =
  /\b(?:tickets?|(?:pre-?)?sales?|on[\s-]sale|book(?:ing)?s?|deadline|regist\w*|clos(?:e|es|ed|ing)|early[\s-]?bird|until)\b/i;
const DAY_MONTH = /\b\d{1,2}\s+(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)/i;

/**
 * Notes written one dated line per show day, earliest first:
 * "Sat, 01 Aug 2026: 9.30AM, 11.30AM & 2.30PM" is 1 Aug at 09:30. A session
 * starts at the line's first time and has an end only when that time opens
 * a range ("2PM - 4PM").
 *
 * Empty unless every line with a time is such a line, for a real date, with
 * no second date and no ticketing words ("Ticket sales open", "booking
 * closes"). Notes with any other shape keep the readings that follow.
 */
function parseDatedSessionLines(
  html: string,
): { dateStr: string; start: string; end: string | null }[] {
  const sessions: { dateStr: string; start: string; end: string | null }[] = [];
  for (const raw of html.split(/\n|<br\s*\/?>|<\/?(?:p|li|div)\b[^>]*>/i)) {
    const line = raw
      .replace(/<[^>]+>/g, " ")
      .replace(/&amp;/g, "&")
      .replace(/&nbsp;/g, " ")
      .trim();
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
    const start = parseTimeToHHMM(m[4])!;
    const range = parseTimeRange(m[4]);
    sessions.push({
      dateStr: date.toFormat("yyyy-MM-dd"),
      start,
      end: range?.start === start ? range.end : null,
    });
  }
  return sessions.sort((a, b) => a.dateStr.localeCompare(b.dateStr));
}

export function parseMultiSessionNotes(html: string, eventDate?: string): ScheduleResult | null {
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
  if (dated.length > 0) {
    const last = dated[dated.length - 1];
    const chosen = dated.find((s) => s.dateStr >= todayYmd) ?? last;
    // Callers write `end` on `endDate`, so it is the last session's end.
    return {
      start: chosen.start,
      end: last.end,
      date: chosen.dateStr,
      endDate: last.dateStr,
      endDay: last.end
        ? endDayFor(last.end, sessionEndDay(last.dateStr, last.start, last.end))
        : undefined,
    };
  }

  const hasDayNames =
    /(?:every\s+)?(?:mon|tue|wed|thu|fri|sat|sun)\w*\s*(?:[,:&]|to\s|and\s|-\s|–\s)/i.test(
      stripped,
    );
  const hasClosedPattern = /closed\s+(?:on\s+)?(?:mon|tue|wed|thu|fri|sat|sun)/i.test(stripped);
  if (hasDayNames || hasClosedPattern) {
    const recurring = parseRecurringSchedule(html);
    if (recurring) return recurring;
  }

  if (/\d{1,2}\s+[A-Za-z]{3}\s*&\s*\d{1,2}\s+[A-Za-z]{3}\s*:/.test(stripped)) {
    const grouped = parseGroupedDates(html, groupedSessionYear(eventDate, todayYmd));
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
      const d = new Date(Date.UTC(parseInt(rm[3], 10), mi, parseInt(rm[1], 10)));
      if (isNaN(d.getTime())) continue;
      const st = parseTimeToHHMM(rm[4]);
      if (!st) continue;
      const dateStr = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}-${String(d.getUTCDate()).padStart(2, "0")}`;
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
      const d = new Date(Date.UTC(parseInt(sm[3], 10), mi, parseInt(sm[1], 10)));
      if (isNaN(d.getTime())) continue;
      const dateStr = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}-${String(d.getUTCDate()).padStart(2, "0")}`;
      if (rangeMatchDates.has(dateStr)) continue;
      const st = parseTimeToHHMM(sm[4]);
      if (!st) continue;
      parsed.push({
        dateStr,
        start: st,
        end: null,
      });
    }
  }

  if (parsed.length === 0) return null;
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
 * "X.YYpm" / "Xpm".
 */
export function parseEventDateExplicit(
  eventDate: string | null | undefined,
): { firstDate: string; lastDate: string | null; time: string | null } | null {
  if (!eventDate) return null;
  const text = eventDate
    .replace(/<[^>]+>/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&nbsp;/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!text) return null;

  // A four-digit number after a month is a year only inside this window; it
  // keeps a 24-hour time ("16 May 1930hrs") from being read as one. The SGT
  // year -2..+4 was the fixed 2024..2030 when this was written (#135).
  const sgtYear = DateTime.now().setZone(SGT).year;
  const inYearWindow = (y: number) => y >= sgtYear - 2 && y <= sgtYear + 4;

  // Collect every "DD Mon" occurrence (DD with optional weekday prefix and
  // 3-9 char month). Year is OPTIONAL — many strings put the year only at
  // the end ("Fri, 15 May & Sat, 16 May 2026"). Year-less dates inherit
  // the latest year that appears in the string.
  const inferredYear = (() => {
    const yMatches = [...text.matchAll(/\b(20\d{2})\b/g)].map((m) => parseInt(m[1], 10));
    return yMatches.length > 0 ? yMatches[yMatches.length - 1] : null;
  })();
  // Widened to capture compact "DD & DD Month YYYY" — a leading day that
  // shares its month with the next day. Audit 2026-06-21 P1a-Fix-5
  // (Young Moon "24 & 25 July 2026, 8pm"). Without group 2, the leading
  // "24" wouldn't match (no whitespace+month directly after it) and the
  // string fell through to compactRe which can't extract time.
  const dateRe = /\b(\d{1,2})(?:\s*&\s*(\d{1,2}))?\s+([A-Za-z]{3,9})(?:\s+(\d{4}))?/gi;
  const fullDates: { dateStr: string; offset: number }[] = [];
  for (const m of text.matchAll(dateRe)) {
    const day = parseInt(m[1], 10);
    const monStr = m[3].slice(0, 3).toLowerCase();
    const mi = MONTH_MAP[monStr];
    if (mi == null || day < 1 || day > 31) continue;
    const year = m[4] ? parseInt(m[4], 10) : inferredYear;
    if (year == null || !inYearWindow(year)) continue;
    const dateStr = `${year}-${String(mi + 1).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
    fullDates.push({ dateStr, offset: m.index ?? 0 });
    // Second day in a "DD & DD Month YYYY" compact list — inherits the
    // same month + year as the first.
    if (m[2]) {
      const day2 = parseInt(m[2], 10);
      if (day2 >= 1 && day2 <= 31) {
        const dateStr2 = `${year}-${String(mi + 1).padStart(2, "0")}-${String(day2).padStart(2, "0")}`;
        fullDates.push({ dateStr: dateStr2, offset: m.index ?? 0 });
      }
    }
  }
  // Dedup dates (a single literal "DD Mon YYYY" matches the regex twice if
  // the year sits at the end of a longer phrase).
  const uniqueDates = [...new Map(fullDates.map((d) => [d.dateStr, d])).values()];

  // Trigger: fire whenever event_date contains explicit dates the listing
  // API might disagree with. Two accepted shapes:
  //   (a) "From <date>"           — explicit preview-vs-show split
  //   (b) Multiple explicit dates — discrete list ("X & Y") or range ("X - Y")
  // The CALLER is responsible for skipping this function when
  // event_date_notes contains a complex schedule (recurring / multi-show /
  // matinee etc.) — in those cases DeepSeek picks a safer date than the
  // start of the prose range, which is often a preview week.
  const hasFromPrefix = /\bFrom\s+(?:[A-Za-z]+,\s*)?\d{1,2}\s+[A-Za-z]+(?:\s+\d{4})?/i.test(text);

  if ((uniqueDates.length === 1 && hasFromPrefix) || uniqueDates.length >= 2) {
    const sorted = [...uniqueDates].sort((a, b) => a.dateStr.localeCompare(b.dateStr));
    const firstDate = sorted[0].dateStr;
    const lastDate = sorted.length > 1 ? sorted[sorted.length - 1].dateStr : null;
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
  const compactRe =
    /(\d{1,2})\s*[-–—&]+\s*(?:[A-Za-z]+,\s*)?(\d{1,2})\s+([A-Za-z]{3,9})\s+(\d{4})/i;
  const cm = compactRe.exec(text);
  if (cm) {
    const d1 = parseInt(cm[1], 10);
    const d2 = parseInt(cm[2], 10);
    const mi = MONTH_MAP[cm[3].slice(0, 3).toLowerCase()];
    const y = parseInt(cm[4], 10);
    if (mi != null && d1 >= 1 && d1 <= 31 && d2 >= 1 && d2 <= 31 && inYearWindow(y)) {
      const first = `${y}-${String(mi + 1).padStart(2, "0")}-${String(d1).padStart(2, "0")}`;
      const last = `${y}-${String(mi + 1).padStart(2, "0")}-${String(d2).padStart(2, "0")}`;
      return { firstDate: first, lastDate: last, time: null };
    }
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
export function parseGroupedDates(
  html: string,
  yearOf: (month: number, day: number) => number,
): { dateStr: string; dateMs: number; start: string }[] {
  const lines = html
    .split(/\n|<br\s*\/?>|<\/?p[^>]*>/i)
    .map((s) =>
      s
        .replace(/<[^>]+>/g, " ")
        .replace(/&amp;/g, "&")
        .replace(/&nbsp;/g, " ")
        .trim(),
    )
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
      const d = new Date(Date.UTC(yearOf(mi, day), mi, day));
      results.push({
        dateStr: `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}-${String(d.getUTCDate()).padStart(2, "0")}`,
        dateMs: d.getTime(),
        start: t,
      });
    }
  }
  return results.sort((a, b) => a.dateMs - b.dateMs);
}
