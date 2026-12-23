/**
 * Mandai-specific date handling.
 * Parses dateLabels (string or string[]) using a deterministic, TZ-stable parser.
 */

import type { OccurrenceInsert } from "@sg-today/types";
import { DateTime } from "luxon";
import { ymdIfReal, ymdOrReport } from "../dates/date-utils.js";
import type { ScheduleResult } from "../dates/schedule-parser.js";
import { SGT, toUtcIso } from "../dates/sgt-time.js";
import { recordStructureWarning } from "../health/structure-warnings.js";

const MONTHS: Record<string, number> = {
  jan: 0,
  january: 0,
  feb: 1,
  february: 1,
  mar: 2,
  march: 2,
  apr: 3,
  april: 3,
  may: 4,
  jun: 5,
  june: 5,
  jul: 6,
  july: 6,
  aug: 7,
  august: 7,
  sep: 8,
  sept: 8,
  september: 8,
  oct: 9,
  october: 9,
  nov: 10,
  november: 10,
  dec: 11,
  december: 11,
};

export interface MandaiDateResult {
  start_time: string;
  end_time: string | null;
  is_recurring: boolean;
  raw_date_text: string;
  occurrences?: OccurrenceInsert[];
}

/** Build an ISO timestamp at the given SGT (UTC+8) wall-clock, for a day that `isReal`. */
function sgtIso(year: number, month: number, day: number, hour = 0, minute = 0): string {
  const at = DateTime.fromObject({ year, month: month + 1, day, hour, minute }, { zone: SGT });
  return toUtcIso(at);
}

function normaliseDashes(s: string): string {
  return s.replace(/[–—]/g, "-");
}

function parseRange(label: string): {
  start: { y: number; m: number; d: number };
  end: { y: number; m: number; d: number };
} | null {
  const norm = normaliseDashes(label.trim());
  // Same-month: "<day> - <day> <Mon> <Year>"
  const sameMonth = norm.match(/^(\d{1,2})\s*-\s*(\d{1,2})\s+([A-Za-z]+)\s+(\d{4})$/);
  if (sameMonth) {
    const m = MONTHS[sameMonth[3].toLowerCase()];
    const y = Number(sameMonth[4]);
    if (m !== undefined) {
      return {
        start: { y, m, d: Number(sameMonth[1]) },
        end: { y, m, d: Number(sameMonth[2]) },
      };
    }
  }
  const match = norm.match(
    /^(\d{1,2})\s+([A-Za-z]+)(?:\s+(\d{4}))?\s*-\s*(\d{1,2})\s+([A-Za-z]+)\s+(\d{4})$/,
  );
  if (!match) return null;
  const sd = Number(match[1]);
  const sm = MONTHS[match[2].toLowerCase()];
  const ed = Number(match[4]);
  const em = MONTHS[match[5].toLowerCase()];
  const ey = Number(match[6]);
  const sy = match[3] ? Number(match[3]) : ey;
  if (sm === undefined || em === undefined) return null;
  return { start: { y: sy, m: sm, d: sd }, end: { y: ey, m: em, d: ed } };
}

type DateAtom = { y: number; m: number; d: number };

/** Whether the calendar has this day of the label (#594). */
function isReal({ y, m, d }: DateAtom): boolean {
  return ymdIfReal(y, m, d) !== null;
}

/**
 * The last day of a range. One its month does not have, "31 Apr", is that
 * month's last day, as on a visitsg card (#269): with no end, a range of months
 * is listed on its first day only. Null for one that no month has, "45 Apr".
 */
function rangeEnd(end: DateAtom, label: string): DateAtom | null {
  if (isReal(end)) return end;
  if (end.d < 1 || end.d > 31) return null;
  const month = DateTime.utc(end.y, end.m + 1);
  const last = { ...end, d: month.daysInMonth! };
  recordStructureWarning({
    source: "mandai",
    selector: "a day on the calendar",
    detail: `"${end.d} ${month.toFormat("LLL yyyy")}" is not on the calendar, so the event ends on ${isoDate(last)}`,
    sample: label,
    kind: "unwritten",
  });
  return last;
}

/** Expand "<segments separated by '&'> <Year>" into a flat list of dates.
 *  Each segment may be a single day, a "<d>-<d>" same-month range, or a full
 *  "<d> <Mon>" with the trailing year inherited from the rightmost segment. */
function expandAmpersand(label: string): DateAtom[] | null {
  const norm = normaliseDashes(label.trim());
  if (!norm.includes("&")) return null;
  const segments = norm.split(/\s*&\s*/);
  if (segments.length < 2) return null;

  const lastMatch = segments[segments.length - 1].match(/(\d{4})\s*$/);
  if (!lastMatch) return null;
  const year = Number(lastMatch[1]);

  // Determine canonical month from the rightmost segment that names one.
  let canonicalMonth: number | null = null;
  for (let i = segments.length - 1; i >= 0; i--) {
    const seg = segments[i].replace(/\s*\d{4}\s*$/, "").trim();
    const monthMatch = seg.match(/[A-Za-z]+/);
    if (monthMatch) {
      const m = MONTHS[monthMatch[0].toLowerCase()];
      if (m !== undefined) {
        canonicalMonth = m;
        break;
      }
    }
  }

  const atoms: DateAtom[] = [];
  for (const segment of segments) {
    const seg = segment.replace(/\s*\d{4}\s*$/, "").trim();
    const rangeMatch = seg.match(/^(\d{1,2})\s*-\s*(\d{1,2})(?:\s+([A-Za-z]+))?$/);
    if (rangeMatch) {
      const month = rangeMatch[3] ? MONTHS[rangeMatch[3].toLowerCase()] : canonicalMonth;
      if (month === undefined || month === null) return null;
      const from = Number(rangeMatch[1]);
      const to = Number(rangeMatch[2]);
      for (let d = from; d <= to; d++) atoms.push({ y: year, m: month, d });
      continue;
    }
    const singleMatch = seg.match(/^(\d{1,2})(?:\s+([A-Za-z]+))?$/);
    if (singleMatch) {
      const month = singleMatch[2] ? MONTHS[singleMatch[2].toLowerCase()] : canonicalMonth;
      if (month === undefined || month === null) return null;
      atoms.push({ y: year, m: month, d: Number(singleMatch[1]) });
      continue;
    }
    return null;
  }
  return atoms.length > 0 ? atoms : null;
}

function pad2(n: number): string {
  return n < 10 ? `0${n}` : String(n);
}

function isoDate(a: DateAtom): string {
  return `${a.y}-${pad2(a.m + 1)}-${pad2(a.d)}`;
}

function parseClockTime(label: string): { h: number; m: number } | null {
  const m = label.trim().match(/^(\d{1,2})(?::(\d{2}))?\s*([ap]m)$/i);
  if (!m) return null;
  let hour = Number(m[1]);
  const minute = m[2] ? Number(m[2]) : 0;
  const meridiem = m[3].toLowerCase();
  if (hour === 12) hour = 0;
  if (meridiem === "pm") hour += 12;
  if (hour < 0 || hour > 23 || minute < 0 || minute > 59) return null;
  return { h: hour, m: minute };
}

function parseSingleDate(label: string): { y: number; m: number; d: number } | null {
  const match = label.trim().match(/^(\d{1,2})\s+([A-Za-z]+)\s+(\d{4})$/);
  if (!match) return null;
  const day = Number(match[1]);
  const month = MONTHS[match[2].toLowerCase()];
  const year = Number(match[3]);
  if (month === undefined) return null;
  return { y: year, m: month, d: day };
}

/**
 * Normalise the label forms Mandai's 2026-08 AEM `directorylisting` template
 * introduced, so the existing branches below can match them unchanged.
 *
 * ADDITIVE by design (CLAUDE.md "ADD-only by default"): this runs BEFORE the
 * `daily` / single / range / ampersand branches and only ever REMOVES a
 * recognised decoration or rewrites `,` into the `&` separator the existing
 * `expandAmpersand` already understands. Any label it does not recognise is
 * returned untouched, so every previously-parsing form keeps its exact path
 * and every previously-null form stays null.
 *
 * Two new forms:
 *   "6 Jun – 28 Aug 2026 (Daily)"                       → drop the suffix
 *   "6 Jun – 30 Aug 2026 (Every Sat & Sun, Public …)"   → drop the suffix
 *       (critically, the '&' inside the parentheses must never reach
 *        expandAmpersand, which would read "Sun, Public Holidays" as a date)
 *   "31 Jul, 1, 14 & 15 Aug 2026"                       → ", " becomes " & "
 */
function normaliseMandaiLabel(label: string): string {
  let out = label;

  // Trailing parenthetical cadence note. Only stripped when what remains
  // still contains a 4-digit year, so "(Daily)" alone does not become "".
  const withoutParens = out.replace(/\s*\([^()]*\)\s*$/, "").trim();
  if (withoutParens && /\d{4}/.test(withoutParens)) out = withoutParens;

  // Comma-separated discrete days. Rewritten to '&' so the existing
  // expandAmpersand handles them; guarded on the label looking like a day
  // list (digit before the comma) so prose commas are left alone.
  if (/\d\s*,/.test(out)) out = out.replace(/\s*,\s*/g, " & ");

  return out.replace(/\s+/g, " ").trim();
}

export function parseMandaiDateLabels(
  dateLabels: string | string[] | undefined,
  timeLabels?: string[],
): MandaiDateResult | null {
  const label = Array.isArray(dateLabels) ? dateLabels[0] : dateLabels;
  if (!label || typeof label !== "string") return null;
  const trimmed = normaliseMandaiLabel(label);
  if (!trimmed) return null;

  if (/^(daily|ongoing)$/i.test(trimmed)) {
    const today = DateTime.now().setZone(SGT).startOf("day");
    // Daily events need occurrence rows so the web's dual-path query (Q2 reads
    // event_occurrences for is_recurring events) can surface them on every
    // date filter. Generate 30 days forward; cron refreshes on each run.
    const occurrences: OccurrenceInsert[] = [];
    for (let i = 0; i < 30; i++) {
      occurrences.push({ date: today.plus({ days: i }).toFormat("yyyy-MM-dd") });
    }
    return {
      start_time: toUtcIso(today),
      end_time: null,
      is_recurring: true,
      raw_date_text: label,
      occurrences,
    };
  }

  const single = parseSingleDate(trimmed);
  if (single) {
    if (!isReal(single)) return null;
    const time = timeLabels && timeLabels.length > 0 ? parseClockTime(timeLabels[0]) : null;
    return {
      start_time: sgtIso(single.y, single.m, single.d, time?.h ?? 0, time?.m ?? 0),
      end_time: null,
      is_recurring: false,
      raw_date_text: label,
    };
  }

  const range = parseRange(trimmed);
  if (range) {
    const end = isReal(range.start) && rangeEnd(range.end, label);
    if (!end) return null;
    // Date ranges represent continuous campaigns (a single event spanning many
    // days), not periodic events. is_recurring=false lets the web's Q1 overlap
    // logic surface them via [start_time, end_time]; is_recurring=true would
    // require occurrence rows we don't generate for ranges.
    return {
      start_time: sgtIso(range.start.y, range.start.m, range.start.d),
      end_time: sgtIso(end.y, end.m, end.d),
      is_recurring: false,
      raw_date_text: label,
    };
  }

  // A day the calendar does not have costs only itself: the label names the
  // others in full, and one session on it fails the insert of them all.
  const listed = expandAmpersand(trimmed) ?? [];
  const atoms = listed.filter(isReal);
  if (atoms.length > 0) {
    for (const { y, m, d } of listed) ymdOrReport(y, m, d, label, "mandai"); // names the others
    const sorted = [...atoms].sort((a, b) => Date.UTC(a.y, a.m, a.d) - Date.UTC(b.y, b.m, b.d));
    return {
      start_time: sgtIso(sorted[0].y, sorted[0].m, sorted[0].d),
      end_time: sgtIso(
        sorted[sorted.length - 1].y,
        sorted[sorted.length - 1].m,
        sorted[sorted.length - 1].d,
      ),
      is_recurring: true,
      raw_date_text: label,
      occurrences: sorted.map((a) => ({ date: isoDate(a) })),
    };
  }

  return null;
}

export function handle(
  _rawText: string,
  _context?: Record<string, unknown>,
): ScheduleResult | null {
  return null;
}
