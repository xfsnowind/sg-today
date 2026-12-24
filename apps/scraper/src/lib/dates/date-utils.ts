import { fromDate } from "./sgt-time.js";
import { recordStructureWarning } from "../health/structure-warnings.js";

/**
 * Parse ISO-like datetime strings directly from raw_date_text.
 * Handles: "YYYY-MM-DDTHH:MM:SS[+HH:MM]", "YYYY-MM-DD HH:MM[:SS]", "YYYY-MM-DD"
 * Returns ScheduleResult or null.
 */
export function parseISODateTime(raw: string): {
  start: string | null;
  end: string | null;
  date: string | null;
  endDate: string | null;
} | null {
  const s = raw.trim();
  // Full ISO with optional timezone: 2026-04-18T13:00:00+08:00 or 2026-04-18T13:00:00
  //
  // The fractional part is REQUIRED to be optional-but-accepted: luma,
  // esplanade and natgallery all emit `.000`, and without it this Layer 0 match
  // failed and the string fell through every layer to the paid DeepSeek
  // backstop. Measured 2026-09-06 over all 11,998 rows with `raw_date_text`:
  // 548 reached DeepSeek and 453 of them (82.7%) were a complete ISO timestamp
  // this regex should already have owned. The dates DeepSeek returned were
  // correct, which is why the leak was invisible — only the bill showed it.
  // Precision is unbounded (`\d+`) because nothing guarantees exactly three
  // digits.
  const isoFull = s.match(
    /^(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2})(?::\d{2}(?:\.\d+)?)?([+-]\d{2}:\d{2}|Z)?$/,
  );
  if (isoFull) {
    const tzPart = isoFull[3];
    if (tzPart && tzPart !== "+08:00") {
      // Non-SGT timezone — convert to SGT (Asia/Singapore, UTC+8)
      const sgt = fromDate(new Date(s.replace(" ", "T")));
      if (sgt.isValid) {
        // `y`, not `yyyy`: a year that is not four digits (0001 of an unset
        // date) must stay no date for the readers of this string.
        const date = sgt.toFormat("y-MM-dd");
        return { date, start: sgt.toFormat("HH:mm"), endDate: null, end: null };
      }
    }
    return { date: isoFull[1], start: isoFull[2], endDate: null, end: null };
  }
  // Date-only: 2026-04-18
  const isoDate = s.match(/^(\d{4}-\d{2}-\d{2})$/);
  if (isoDate) {
    return { date: isoDate[1], start: null, endDate: null, end: null };
  }
  return null;
}

/** Shared month abbreviation mapping (jan=0, dec=11) */
export const MONTH_MAP: Record<string, number> = {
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

/** The short month names as a regex alternation: "jan|feb|…|dec". */
export const MONTH_RE = Object.keys(MONTH_MAP).join("|");

/** `YYYY-MM-DD`, month 0-11. For a day that a source wrote, use `ymdIfReal`. */
export function ymd(year: number, month: number, day: number): string {
  return `${year}-${String(month + 1).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

/**
 * A day as `YYYY-MM-DD`, or null when the calendar has no such day. Month is
 * 0-11, as MONTH_MAP gives it.
 *
 * Both ways of building a date are wrong for a day that does not exist, and
 * they are wrong differently (#269): a hand-built string keeps "2027-02-29",
 * which Postgres refuses on `event_occurrences.date`, while `Date.UTC` rolls
 * it over without a word — to 1 Mar, and "04-31" to 1 May. 29 Feb reaches the
 * parsers either from a source's typo or from a year-less "29 Feb" put in a
 * common year by inference.
 */
export function ymdIfReal(year: number, month: number, day: number): string | null {
  if (!Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(day)) return null;
  if (year < 1000 || month < 0 || month > 11) return null;
  const d = new Date(Date.UTC(year, month, day));
  if (d.getUTCFullYear() !== year || d.getUTCMonth() !== month || d.getUTCDate() !== day)
    return null;
  return ymd(year, month, day);
}

/**
 * `ymdIfReal` for a day the source listed something on: when there is no such
 * day the parser drops it, and the digest names it, as nothing else shows that
 * a listed session or start is missing. Without a `source` it is not named: the
 * caller re-reads a text that another parse has reported. `skipped` is the event
 * that is not written for want of this day: each such event has its own line.
 */
export function ymdOrReport(
  year: number,
  month: number,
  day: number,
  text: string,
  source: string | undefined,
  skipped?: string,
): string | null {
  const date = ymdIfReal(year, month, day);
  if (date === null) {
    const outcome = skipped ? `"${skipped}" was not written` : "no date was read from it";
    reportUnrealDay(year, month, day, outcome, text, source);
  }
  return date;
}

/**
 * `ymdOrReport` for the last day of a range. One its month does not have, "31
 * Apr", is that month's last day, as on a visitsg card (#269): with no end, a
 * range of months is listed on its first day only. "45 Apr" is no date.
 */
export function rangeEndOrReport(
  year: number,
  month: number,
  day: number,
  text: string,
  source: string | undefined,
): string | null {
  const written = ymdIfReal(year, month, day);
  if (written !== null) return written;
  const daysBefore = day > 31 ? [] : [day - 1, day - 2, day - 3];
  const last = daysBefore.map((d) => ymdIfReal(year, month, d)).find((date) => date !== null);
  if (!last) return ymdOrReport(year, month, day, text, source);
  reportUnrealDay(year, month, day, `the event ends on ${last}`, text, source);
  return last;
}

function reportUnrealDay(
  year: number,
  month: number,
  day: number,
  outcome: string,
  text: string,
  source: string | undefined,
): void {
  if (!source) return;
  const monthName = "Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec".split(" ")[month];
  const written = monthName ? `${day} ${monthName} ${year}` : ymd(year, month, day);
  recordStructureWarning({
    source,
    selector: "a day on the calendar",
    detail: `"${written}" is not on the calendar, so ${outcome}`,
    sample: text.slice(0, 160),
    kind: "unwritten",
  });
}

/**
 * The day an ISO text begins with, when its month does not have that day: `Date`
 * reads "2027-02-30" as 2 March. It refuses a day past the 31st by itself.
 */
export function unrealIsoDay(iso: string): [year: number, month: number, day: number] | null {
  const m = /^([1-9]\d{3})-(0[1-9]|1[0-2])-(29|30|31)/.exec(iso);
  if (!m) return null;
  const [year, month, day] = [Number(m[1]), Number(m[2]) - 1, Number(m[3])];
  return ymdIfReal(year, month, day) === null ? [year, month, day] : null;
}

/** An ISO end with its day as `rangeEndOrReport` gives it, and its time as written. */
export function isoEndOrReport(iso: string, text: string, source: string | undefined): string {
  const unreal = unrealIsoDay(iso);
  return unreal ? `${rangeEndOrReport(...unreal, text, source)}${iso.slice(10)}` : iso;
}

/**
 * Parse a date string like "30 Nov 2022" or "Wed, 30 Nov 2022" into ISO string.
 * Returns null on failure.
 */
export function parseDayMonthYear(raw: string): string | null {
  const stripped = raw.replace(/^[A-Za-z]+,\s*/, "").trim();
  const match = stripped.match(/^(\d{1,2})\s+([A-Za-z]+)\s+(\d{4})$/);
  if (!match) return null;
  const [, day, mon, year] = match;
  const mi = MONTH_MAP[mon.slice(0, 3).toLowerCase()];
  if (mi === undefined) return null;
  const d = new Date(Date.UTC(parseInt(year, 10), mi, parseInt(day, 10)));
  return isNaN(d.getTime()) ? null : d.toISOString();
}

/**
 * Parse a time string like "2pm", "10.30AM", "7:30pm" or "730pm" into "HH:MM".
 * Returns the first match in the text that is a time of day: an hour past 23 or
 * a minute past 59 ("30AM", "9:75pm") is skipped. An hour from 13 is on the
 * 24-hour clock: "13.30PM" is 13:30.
 */
export function parseTimeToHHMM(text: string): string | null {
  for (const m of text.matchAll(/(?<!\d)(\d{1,2})(?:[.:]?(\d{2}))?\s*(am|pm)/gi)) {
    let hours = parseInt(m[1], 10);
    const minutes = m[2] ? parseInt(m[2], 10) : 0;
    if (hours > 23 || minutes > 59) continue;
    const meridiem = m[3].toLowerCase();
    if (meridiem === "pm" && hours < 12) hours += 12;
    if (meridiem === "am" && hours === 12) hours = 0;
    return `${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}`;
  }
  return null;
}

/**
 * Parse a date range string into [startISO, endISO | null].
 * Handles:
 *   "DD Mon YYYY"                    → single date
 *   "DD Mon YYYY - DD Mon YYYY"      → date range
 *   "DD Mon - DD Mon YYYY"           → range, start borrows end's year
 *   "DD - DD Mon YYYY"               → same-month range
 *   "Month DD, YYYY"                 → US-format single date
 * Falls back to today's midnight UTC on failure.
 */
export function parseDateRangeString(raw: string): [string, string | null] {
  const today = new Date();
  today.setUTCHours(0, 0, 0, 0);
  const fallback = today.toISOString();

  const normalised = raw
    .replace(/[–—]/g, "-")
    .replace(/\s+/g, " ")
    .trim();

  // Full range: "DD Mon [YYYY] - DD Mon YYYY"
  const rangeMatch = normalised.match(
    /(\d{1,2})\s+([A-Za-z]{3,9})(?:\s+(\d{4}))?\s*-\s*(\d{1,2})\s+([A-Za-z]{3,9})\s+(\d{4})/,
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
        return [start.toISOString(), end.toISOString()];
      }
    }
  }

  // Same-month range: "DD - DD Mon YYYY"
  const sameMonthMatch = normalised.match(/(\d{1,2})\s*-\s*(\d{1,2})\s+([A-Za-z]{3,9})\s+(\d{4})/);
  if (sameMonthMatch) {
    const [, sDay, eDay, mon, year] = sameMonthMatch;
    const mi = MONTH_MAP[mon.slice(0, 3).toLowerCase()];
    if (mi !== undefined) {
      const yearNum = parseInt(year, 10);
      const start = new Date(Date.UTC(yearNum, mi, parseInt(sDay, 10)));
      const end = new Date(Date.UTC(yearNum, mi, parseInt(eDay, 10)));
      if (!isNaN(start.getTime()) && !isNaN(end.getTime())) {
        return [start.toISOString(), end.toISOString()];
      }
    }
  }

  // Single date: "DD Mon YYYY" or "Month DD, YYYY"
  const singleMatch =
    normalised.match(/(\d{1,2})\s+([A-Za-z]{3,9})\s+(\d{4})/) ||
    normalised.match(/([A-Za-z]{3,9})\s+(\d{1,2}),?\s+(\d{4})/);
  if (singleMatch) {
    let day: string, mon: string, year: string;
    if (/^\d/.test(singleMatch[1])) {
      [, day, mon, year] = singleMatch;
    } else {
      [, mon, day, year] = singleMatch;
    }
    const mi = MONTH_MAP[mon.slice(0, 3).toLowerCase()];
    if (mi !== undefined) {
      const d = new Date(Date.UTC(parseInt(year, 10), mi, parseInt(day, 10)));
      if (!isNaN(d.getTime())) return [d.toISOString(), null];
    }
  }

  return [fallback, null];
}

/**
 * Parse a time range like "8PM to 10.30PM" or "11AM - 6PM".
 * Returns { start, end } in HH:MM or null.
 */
export function parseTimeRange(text: string): { start: string; end: string } | null {
  const rangePattern =
    /(\d{1,2}(?:[.:]\d{2})?\s*(?:am|pm))\s*(?:to|-|–)\s*(\d{1,2}(?:[.:]\d{2})?\s*(?:am|pm))/i;
  const m = rangePattern.exec(text);
  if (!m) return null;
  const start = parseTimeToHHMM(m[1]);
  const end = parseTimeToHHMM(m[2]);
  if (start && end && start !== end) return { start, end };
  return null;
}
