/**
 * OnePA detail-page session + recurring-prose extractor.
 *
 * The list API rolls forward `startDate` to the next upcoming occurrence
 * (e.g. on 1 May returns "02 May 2026 - 25 Jun 2026" for an event whose
 * real series started 02 Apr). The detail page's inline JSON `sessions`
 * field carries the canonical full run, so we use that as the source of
 * truth for `start_time` / `end_time` whenever it parses.
 *
 * The detail page's `description` field sometimes carries finer-grained
 * schedule prose ("9, 16, 23 May; 6 Jun 2026", "Excluding 1 May 2026",
 * "First Friday of Every Month") that maps to discrete occurrences.
 */

import type { OccurrenceInsert } from "@sg-today/types";
import { MONTH_MAP, parseTimeRange } from "../dates/date-utils.js";
import { DAY_MAP } from "../dates/schedule-parser.js";

export interface OnepaSession {
  dateText: string;
  timeText?: string;
}

export interface OnepaSessionsBlob {
  sessions: OnepaSession[];
  description: string | null;
}

/**
 * Extract OnePA `sessions` and `description` from the inline JSON blob in
 * detail page HTML. `sessions` may be either a single object `{...}` or an
 * array `[{...}]`; both shapes appear in production.
 */
export function extractOnepaSessions(html: string): OnepaSessionsBlob {
  if (!html) return { sessions: [], description: null };

  const sessions: OnepaSession[] = [];

  const arrayMatch = html.match(/"sessions"\s*:\s*\[(.*?)\](?=\s*[,}])/s);
  if (arrayMatch) {
    const inner = arrayMatch[1];
    const re = /\{[^{}]*\}/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(inner)) !== null) {
      const dateMatch = m[0].match(/"date"\s*:\s*"([^"]+)"/);
      const timeMatch = m[0].match(/"time"\s*:\s*"([^"]*)"/);
      if (dateMatch?.[1]) {
        sessions.push({
          dateText: dateMatch[1],
          timeText: timeMatch?.[1] || undefined,
        });
      }
    }
  } else {
    const objectMatch = html.match(/"sessions"\s*:\s*\{[^{}]*\}/);
    if (objectMatch) {
      const dateMatch = objectMatch[0].match(/"date"\s*:\s*"([^"]+)"/);
      const timeMatch = objectMatch[0].match(/"time"\s*:\s*"([^"]*)"/);
      if (dateMatch?.[1]) {
        sessions.push({
          dateText: dateMatch[1],
          timeText: timeMatch?.[1] || undefined,
        });
      }
    }
  }

  let description: string | null = null;
  // The detail JSON has multiple "description" keys (Page meta + Event payload);
  // the longest match is the event description.
  const descRe = /"description"\s*:\s*"((?:\\.|[^"\\])*)"/g;
  let dm: RegExpExecArray | null;
  while ((dm = descRe.exec(html)) !== null) {
    const candidate = dm[1];
    if (!description || candidate.length > description.length) description = candidate;
  }
  if (description) {
    description = description
      .replace(/\\"/g, '"')
      .replace(/\\\//g, "/")
      .replace(/\\n/g, " ")
      .replace(/\\r/g, " ")
      .replace(/\\t/g, " ");
  }

  return { sessions, description };
}

/**
 * Parse a session date string ("17 Apr 2026", "02 Apr 2026 - 25 Jun 2026",
 * "Daily") into an ISO YYYY-MM-DD pair. Returns null for unrecognized text.
 */
export function parseSessionDate(text: string): { startDate: string; endDate: string } | null {
  const trimmed = text.trim().replace(/[–—]/g, "-");

  const range = trimmed.match(
    /^(\d{1,2})\s+([A-Za-z]{3,9})\s+(\d{4})\s*-\s*(\d{1,2})\s+([A-Za-z]{3,9})\s+(\d{4})$/,
  );
  if (range) {
    const [, d1, mo1, y1, d2, mo2, y2] = range;
    const m1 = MONTH_MAP[mo1.slice(0, 3).toLowerCase()];
    const m2 = MONTH_MAP[mo2.slice(0, 3).toLowerCase()];
    if (m1 === undefined || m2 === undefined) return null;
    return {
      startDate: `${y1}-${String(m1 + 1).padStart(2, "0")}-${String(parseInt(d1)).padStart(2, "0")}`,
      endDate: `${y2}-${String(m2 + 1).padStart(2, "0")}-${String(parseInt(d2)).padStart(2, "0")}`,
    };
  }

  const single = trimmed.match(/^(\d{1,2})\s+([A-Za-z]{3,9})\s+(\d{4})$/);
  if (single) {
    const [, d, mo, y] = single;
    const m = MONTH_MAP[mo.slice(0, 3).toLowerCase()];
    if (m === undefined) return null;
    const iso = `${y}-${String(m + 1).padStart(2, "0")}-${String(parseInt(d)).padStart(2, "0")}`;
    return { startDate: iso, endDate: iso };
  }

  return null;
}

/**
 * Parse the session `time` string ("7:30 PM - 8:30 PM", "10:00 AM") into
 * { start, end } HH:MM. Returns null if no time value can be extracted.
 */
export function parseSessionTime(
  text: string | undefined,
): { start: string; end: string | null } | null {
  if (!text) return null;
  const trimmed = text.trim();
  const range = parseTimeRange(trimmed);
  if (range) return { start: range.start, end: range.end };

  const single = trimmed.match(/^(\d{1,2})(?:[.:](\d{2}))?\s*(am|pm)$/i);
  if (single) {
    let h = parseInt(single[1], 10);
    const mins = single[2] ? parseInt(single[2], 10) : 0;
    const ampm = single[3].toUpperCase();
    if (ampm === "PM" && h !== 12) h += 12;
    if (ampm === "AM" && h === 12) h = 0;
    return { start: `${String(h).padStart(2, "0")}:${String(mins).padStart(2, "0")}`, end: null };
  }
  return null;
}

const HTML_TAG_RE = /<[^>]+>/g;
const HTML_ENTITIES: Record<string, string> = {
  "&amp;": "&",
  "&nbsp;": " ",
  "&quot;": '"',
  "&#39;": "'",
  "&lt;": "<",
  "&gt;": ">",
};

function stripHtml(text: string): string {
  return text
    .replace(/<br\s*\/?>/gi, " ")
    .replace(HTML_TAG_RE, " ")
    .replace(/&[a-z#0-9]+;/g, (e) => HTML_ENTITIES[e] ?? " ")
    .replace(/\s+/g, " ")
    .trim();
}

const DAY_NAME_TOKEN =
  "(?:mon(?:day)?s?|tue(?:sday)?s?|wed(?:nesday)?s?|thu(?:r(?:sday)?)?s?|fri(?:day)?s?|sat(?:urday)?s?|sun(?:day)?s?)";
const MONTH_TOKEN = "(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*";

function monthIndex(name: string): number | null {
  const i = MONTH_MAP[name.slice(0, 3).toLowerCase()];
  return i === undefined ? null : i;
}

function dayIndex(name: string): number | null {
  const i = DAY_MAP[name.toLowerCase()];
  return i === undefined ? null : i;
}

function fmtDate(year: number, month: number, day: number): string {
  return `${year}-${String(month + 1).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

function lastDayOfMonth(year: number, monthIdx: number): string {
  const d = new Date(Date.UTC(year, monthIdx + 1, 0));
  return fmtDate(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
}

function eachDayBetween(
  startDate: string,
  endDate: string,
  predicate: (dow: number) => boolean,
): string[] {
  const out: string[] = [];
  const start = new Date(startDate + "T00:00:00Z");
  const end = new Date(endDate + "T00:00:00Z");
  const cursor = new Date(start);
  while (cursor <= end) {
    if (predicate(cursor.getUTCDay())) {
      out.push(fmtDate(cursor.getUTCFullYear(), cursor.getUTCMonth(), cursor.getUTCDate()));
    }
    cursor.setUTCDate(cursor.getUTCDate() + 1);
  }
  return out;
}

/**
 * Discrete date list — `"9, 16, 23 May; 6 Jun 2026"` or `"9, 16, 23 May & 6 Jun 2026"`.
 * The trailing token carries the year and is propagated backwards. Each token may
 * carry its own month (taken from the next-occurring month if absent). Time is
 * lifted from a separate "TIME: ..." line elsewhere in the description.
 */
export function parseExplicitDateList(
  text: string,
): { dates: string[]; start: string | null; end: string | null } | null {
  const plain = stripHtml(text);

  // Match a chain of `<DD>` (with optional `<MON>`) tokens separated by
  // `,`/`;`/`&`/"and", terminated by a final `<DD> <MON> <YYYY>`. The leading
  // tokens may be day-only (carrying month from the next-occurring month)
  // or `<DD> <MON>` (carrying year from the trailing anchor).
  const sep = `\\s*(?:,|;|&|and)\\s*`;
  const headTokenRe = `\\d{1,2}(?:\\s+${MONTH_TOKEN})?`;
  const tailRe = `\\d{1,2}\\s+${MONTH_TOKEN}\\s+\\d{4}`;
  const re = new RegExp(`((?:${headTokenRe}${sep})+${tailRe})`, "i");
  const m = plain.match(re);
  if (!m) return null;

  const chain = m[1];
  const tokens = chain
    .split(/\s*[,;]\s*|\s*&\s*|\s+and\s+/i)
    .map((t) => t.trim())
    .filter(Boolean);
  if (tokens.length < 2) return null;

  // Parse each token and carry month/year backwards from the trailing anchor.
  let curMonth: number | null = null;
  let curYear: number | null = null;
  const collected: { day: number; month: number; year: number }[] = [];
  for (let i = tokens.length - 1; i >= 0; i--) {
    const tok = tokens[i];
    const full = tok.match(new RegExp(`^(\\d{1,2})\\s+(${MONTH_TOKEN})\\s+(\\d{4})$`, "i"));
    const monOnly = tok.match(new RegExp(`^(\\d{1,2})\\s+(${MONTH_TOKEN})$`, "i"));
    const dayOnly = tok.match(/^(\d{1,2})$/);
    if (full) {
      const mi = monthIndex(full[2]);
      if (mi === null) return null;
      curMonth = mi;
      curYear = parseInt(full[3], 10);
      collected.unshift({ day: parseInt(full[1], 10), month: mi, year: curYear });
    } else if (monOnly) {
      if (curYear === null) return null;
      const mi = monthIndex(monOnly[2]);
      if (mi === null) return null;
      curMonth = mi;
      collected.unshift({ day: parseInt(monOnly[1], 10), month: mi, year: curYear });
    } else if (dayOnly) {
      if (curMonth === null || curYear === null) return null;
      collected.unshift({ day: parseInt(dayOnly[1], 10), month: curMonth, year: curYear });
    } else {
      return null;
    }
  }

  if (collected.length < 2) return null;

  const dates = collected.map((c) => fmtDate(c.year, c.month, c.day));

  const tr = parseFlexibleTimeRange(plain);
  return { dates, start: tr.start, end: tr.end };
}

/**
 * Parse a time range that may have the AM/PM token only on the trailing time
 * ("2 - 3pm" → 14:00-15:00). Falls back to `parseTimeRange` then to a
 * single-time match.
 */
function parseFlexibleTimeRange(text: string): { start: string | null; end: string | null } {
  const normal = parseTimeRange(text);
  if (normal) return { start: normal.start, end: normal.end };

  const trailing = text.match(
    /(\d{1,2})(?:[.:](\d{2}))?\s*(?:to|-|–)\s*(\d{1,2})(?:[.:](\d{2}))?\s*(am|pm)/i,
  );
  if (trailing) {
    const ampm = trailing[5].toUpperCase();
    const apply = (h: number, m: number) => {
      let hh = h;
      if (ampm === "PM" && hh !== 12) hh += 12;
      if (ampm === "AM" && hh === 12) hh = 0;
      return `${String(hh).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
    };
    return {
      start: apply(parseInt(trailing[1], 10), trailing[2] ? parseInt(trailing[2], 10) : 0),
      end: apply(parseInt(trailing[3], 10), trailing[4] ? parseInt(trailing[4], 10) : 0),
    };
  }

  const single = text.match(/(\d{1,2})(?:[.:](\d{2}))?\s*(am|pm)\b/i);
  if (single) {
    let h = parseInt(single[1], 10);
    const mins = single[2] ? parseInt(single[2], 10) : 0;
    const ampm = single[3].toUpperCase();
    if (ampm === "PM" && h !== 12) h += 12;
    if (ampm === "AM" && h === 12) h = 0;
    return { start: `${String(h).padStart(2, "0")}:${String(mins).padStart(2, "0")}`, end: null };
  }
  return { start: null, end: null };
}

/**
 * Recurring weekday range with optional exclusions, e.g.
 *   "Every Wednesday from 1 May to 31 Aug 2026, excluding 1 May 2026"
 *   "Every Mon and Wed, May to August 2026 | 7:30 PM - 8:30 PM"
 *   "every Saturday and Sunday, January to December 2026"
 */
export function parseWeekdayRange(text: string): {
  weekdays: number[];
  startDate: string;
  endDate: string;
  start: string | null;
  end: string | null;
  excludeDates: string[];
} | null {
  const plain = stripHtml(text);

  // Pattern A: "every X[, and Y] from <DD Mon YYYY?> to <DD Mon YYYY>"
  const aRe = new RegExp(
    `every\\s+(${DAY_NAME_TOKEN}(?:\\s*(?:,|&|and|to|-)\\s*${DAY_NAME_TOKEN})*)` +
      `\\s+from\\s+(\\d{1,2})\\s+(${MONTH_TOKEN})(?:\\s+(\\d{4}))?` +
      `\\s+to\\s+(\\d{1,2})\\s+(${MONTH_TOKEN})\\s+(\\d{4})`,
    "i",
  );
  const aMatch = plain.match(aRe);

  // Pattern B: "every X[, and Y], <Month> to <Month> <Year>"
  const bRe = new RegExp(
    `every\\s+(${DAY_NAME_TOKEN}(?:\\s*(?:,|&|and|to|-)\\s*${DAY_NAME_TOKEN})*)` +
      `\\s*,\\s*(${MONTH_TOKEN})\\s+to\\s+(${MONTH_TOKEN})\\s+(\\d{4})`,
    "i",
  );
  const bMatch = !aMatch ? plain.match(bRe) : null;

  // Pattern C: "every <weekday>(s)" with month-range elsewhere
  const cRe = new RegExp(
    `every\\s+(${DAY_NAME_TOKEN}(?:\\s*(?:,|&|and)\\s*${DAY_NAME_TOKEN})*)`,
    "i",
  );

  let weekdays: number[] = [];
  let startDate: string | null = null;
  let endDate: string | null = null;

  if (aMatch) {
    weekdays = extractWeekdays(aMatch[1]);
    const m1 = monthIndex(aMatch[3]);
    const m2 = monthIndex(aMatch[6]);
    if (m1 === null || m2 === null) return null;
    const y2 = parseInt(aMatch[7], 10);
    const y1 = aMatch[4] ? parseInt(aMatch[4], 10) : y2;
    startDate = fmtDate(y1, m1, parseInt(aMatch[2], 10));
    endDate = fmtDate(y2, m2, parseInt(aMatch[5], 10));
  } else if (bMatch) {
    weekdays = extractWeekdays(bMatch[1]);
    const m1 = monthIndex(bMatch[2]);
    const m2 = monthIndex(bMatch[3]);
    if (m1 === null || m2 === null) return null;
    const year = parseInt(bMatch[4], 10);
    startDate = fmtDate(year, m1, 1);
    endDate = lastDayOfMonth(year, m2);
  } else {
    const cMatch = plain.match(cRe);
    if (!cMatch) return null;
    weekdays = extractWeekdays(cMatch[1]);
    // No range here means the caller must supply one (e.g. from sessions[].date).
    return null;
  }

  if (!weekdays.length) return null;

  const excludeDates = extractExclusions(plain);
  const range = parseTimeRange(plain) ?? null;

  return {
    weekdays,
    startDate,
    endDate,
    start: range?.start ?? null,
    end: range?.end ?? null,
    excludeDates,
  };
}

/**
 * "Daily" / "every day" within a date range.
 */
export function parseDailyRange(text: string): {
  startDate: string;
  endDate: string;
  start: string | null;
  end: string | null;
  excludeDates: string[];
} | null {
  const plain = stripHtml(text);

  // "(daily|every day) from <DD Mon YYYY?> to <DD Mon YYYY>"
  const aRe = new RegExp(
    `(?:daily|every\\s+day)\\s+from\\s+(\\d{1,2})\\s+(${MONTH_TOKEN})(?:\\s+(\\d{4}))?` +
      `\\s+to\\s+(\\d{1,2})\\s+(${MONTH_TOKEN})\\s+(\\d{4})`,
    "i",
  );
  // "(daily|every day), <Month> to <Month> <Year>"
  const bRe = new RegExp(
    `(?:daily|every\\s+day)\\s*,\\s*(${MONTH_TOKEN})\\s+to\\s+(${MONTH_TOKEN})\\s+(\\d{4})`,
    "i",
  );

  let startDate: string | null = null;
  let endDate: string | null = null;

  const a = plain.match(aRe);
  if (a) {
    const m1 = monthIndex(a[2]);
    const m2 = monthIndex(a[5]);
    if (m1 === null || m2 === null) return null;
    const y2 = parseInt(a[6], 10);
    const y1 = a[3] ? parseInt(a[3], 10) : y2;
    startDate = fmtDate(y1, m1, parseInt(a[1], 10));
    endDate = fmtDate(y2, m2, parseInt(a[4], 10));
  } else {
    const b = plain.match(bRe);
    if (!b) return null;
    const m1 = monthIndex(b[1]);
    const m2 = monthIndex(b[2]);
    if (m1 === null || m2 === null) return null;
    const year = parseInt(b[3], 10);
    startDate = fmtDate(year, m1, 1);
    endDate = lastDayOfMonth(year, m2);
  }

  const excludeDates = extractExclusions(plain);
  const range = parseTimeRange(plain) ?? null;

  return {
    startDate,
    endDate,
    start: range?.start ?? null,
    end: range?.end ?? null,
    excludeDates,
  };
}

function extractWeekdays(part: string): number[] {
  const out: number[] = [];
  const lower = part.toLowerCase();

  const rangeRe = new RegExp(`(${DAY_NAME_TOKEN})\\s*(?:to|-)\\s*(${DAY_NAME_TOKEN})`, "gi");
  let rm: RegExpExecArray | null;
  while ((rm = rangeRe.exec(lower)) !== null) {
    const from = dayIndex(canonicalDay(rm[1]));
    const to = dayIndex(canonicalDay(rm[2]));
    if (from === null || to === null) continue;
    let d = from;
    while (true) {
      if (!out.includes(d)) out.push(d);
      if (d === to) break;
      d = (d + 1) % 7;
    }
  }

  const dayRe = new RegExp(`\\b(${DAY_NAME_TOKEN})\\b`, "gi");
  let dm: RegExpExecArray | null;
  while ((dm = dayRe.exec(lower)) !== null) {
    const idx = dayIndex(canonicalDay(dm[1]));
    if (idx !== null && !out.includes(idx)) out.push(idx);
  }

  out.sort((a, b) => a - b);
  return out;
}

function canonicalDay(name: string): string {
  const lower = name.toLowerCase();
  // Match "saturdays" → "saturday", "fris" → "fri", "thurs" → "thur"
  return lower.replace(/s$/i, "");
}

function extractExclusions(text: string): string[] {
  const out: string[] = [];
  const re = /excluding\s+([^.()]+)/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) !== null) {
    const span = m[1];
    const dateRe = new RegExp(`(\\d{1,2})\\s+(${MONTH_TOKEN})(?:\\s+(\\d{4}))?`, "gi");
    let dm: RegExpExecArray | null;
    let lastYear: number | null = null;
    const buffer: { day: number; month: number; year: number | null }[] = [];
    while ((dm = dateRe.exec(span)) !== null) {
      const monIdx = monthIndex(dm[2]);
      if (monIdx === null) continue;
      const year = dm[3] ? parseInt(dm[3], 10) : null;
      if (year) lastYear = year;
      buffer.push({ day: parseInt(dm[1], 10), month: monIdx, year });
    }
    if (lastYear !== null) {
      for (const b of buffer) {
        out.push(fmtDate(b.year ?? lastYear, b.month, b.day));
      }
    }
  }
  return out;
}

/**
 * Convert a parsed weekday-range / daily-range result to OccurrenceInsert[].
 */
export function expandWeekdayOccurrences(input: {
  weekdays: number[];
  startDate: string;
  endDate: string;
  start: string | null;
  end: string | null;
  excludeDates: string[];
}): OccurrenceInsert[] {
  const set = new Set(input.weekdays);
  const excluded = new Set(input.excludeDates);
  const dates = eachDayBetween(input.startDate, input.endDate, (dow) => set.has(dow));
  return dates
    .filter((d) => !excluded.has(d))
    .map((date) => ({
      date,
      start_time: input.start,
      end_time: input.end,
    }));
}

export function expandDailyOccurrences(input: {
  startDate: string;
  endDate: string;
  start: string | null;
  end: string | null;
  excludeDates: string[];
}): OccurrenceInsert[] {
  const excluded = new Set(input.excludeDates);
  const dates = eachDayBetween(input.startDate, input.endDate, () => true);
  return dates
    .filter((d) => !excluded.has(d))
    .map((date) => ({
      date,
      start_time: input.start,
      end_time: input.end,
    }));
}
