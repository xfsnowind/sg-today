/**
 * Date parser for Singapore HeritageFest (`heritage-fest`) programmes.
 *
 * Why a dedicated handler: festival detail pages carry schema.org JSON-LD but
 * the `startDate`/`endDate` are GARBAGE PLACEHOLDERS (`"0001-01-01"`). The real
 * schedule lives only in visible prose, e.g.:
 *
 *   "9, 16, 23 May • 03:30pm"   (comma-list of days sharing one month + time)
 *   "23 May • 09:30am"          (single date)
 *
 * The prose has NO year (the festival is annual), so we infer the nearest
 * sensible edition relative to "now". Multi-date prose becomes occurrences
 * (is_recurring=true). All output is capped at one year forward (issue #12 §5,
 * the NatGallery 2026-04-28 placeholder-end-date incident).
 *
 * Occurrence `start_time` is SGT-local "HH:MM" (downstream renders it as
 * `${date}T${start_time}+08:00`). The event-level `start_time` is a UTC ISO
 * timestamp for the earliest occurrence.
 */
import type { OccurrenceInsert } from "@sg-today/types";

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

export interface HeritageFestDateResult {
  start_time: string; // UTC ISO of the earliest occurrence
  end_time: string | null;
  is_recurring: boolean;
  raw_date_text: string;
  occurrences?: OccurrenceInsert[];
}

/**
 * True when an ISO date string is a placeholder/sentinel rather than a real
 * date — the literal `0001-01-01`, far-future years (>= 2099), or anything
 * unparseable/empty.
 */
export function looksLikeHeritagePlaceholder(iso: string | null | undefined): boolean {
  if (!iso) return true;
  const m = iso.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return true;
  const year = Number.parseInt(m[1], 10);
  return year <= 1 || year >= 2099;
}

/** "03:30pm" / "9:30am" → SGT-local "HH:MM", or null. */
function parseTimeToHHMM(t: string): string | null {
  const m = t.trim().match(/^(\d{1,2})(?:[.:](\d{2}))?\s*(am|pm)$/i);
  if (!m) return null;
  let hours = Number.parseInt(m[1], 10);
  const mins = m[2] ? Number.parseInt(m[2], 10) : 0;
  const ampm = m[3].toLowerCase();
  if (ampm === "pm" && hours < 12) hours += 12;
  if (ampm === "am" && hours === 12) hours = 0;
  if (hours > 23 || mins > 59) return null;
  return `${String(hours).padStart(2, "0")}:${String(mins).padStart(2, "0")}`;
}

/** Build a UTC ISO from a SGT calendar date + SGT-local "HH:MM". */
function sgtToUtcIso(dateYmd: string, hhmm: string): string {
  // `${date}T${hhmm}:00+08:00` is an absolute instant; normalise to UTC Z.
  return new Date(`${dateYmd}T${hhmm}:00+08:00`).toISOString();
}

/**
 * Infer the calendar year for a (month, day) with no year in the prose.
 * Pick the nearest edition: this year if the date is still upcoming (or only
 * recently past, within grace so a running festival stays put);
 * otherwise roll to next year.
 *
 * Grace widened from 31 → 120 days (P2a audit 2026-06-21): the festival
 * runs ~April-July annually; once a programme is listed on the site, the
 * current edition's year is correct until the next year's programme page
 * appears. The old 31-day grace mis-rolled "2 May" prose to year+1 when
 * scraping in late June.
 */
const HERITAGE_FEST_GRACE_MS = 120 * 24 * 3600 * 1000;

function inferYear(month: number, day: number, now: Date): number {
  const y = now.getUTCFullYear();
  const candidate = Date.UTC(y, month, day);
  if (candidate >= now.getTime() - HERITAGE_FEST_GRACE_MS) return y;
  return y + 1;
}

/**
 * Parse HeritageFest date prose into a structured result. Returns null when no
 * date can be recovered.
 *
 * Supported shapes:
 *   "DD Mon • TIME"                 → single date
 *   "D, D, D Mon • TIME"            → multi-date (occurrences)
 * The "• TIME" segment is optional; a bare "DD Mon" yields a date with no time.
 */
export function parseHeritageFestDate(prose: string, now: Date): HeritageFestDateResult | null {
  const raw = (prose ?? "").trim();
  if (!raw) return null;

  // Date RANGES ("24 Apr - 24 May", "15 - 16 May") are ambiguous to expand
  // into discrete occurrences — bail and let raw_date_text + the DeepSeek
  // backstop handle them rather than mis-dating to a single endpoint.
  // Match a hyphen/en-dash/em-dash flanked by digits (a day range) anywhere
  // before the optional "• TIME" tail.
  const beforeTime = raw.split(/[•·|]/)[0];
  // A dash flanked by date tokens (digit or month word) on both sides signals
  // a range: "15 - 16 May", "24 Apr - 24 May".
  if (/[\dA-Za-z]\s*[-–—]\s*\d/.test(beforeTime)) return null;

  // Split off an optional "• TIME" tail (bullet is U+2022 or a plain dot/pipe).
  const timeMatch = raw.match(/[•·|]\s*(\d{1,2}(?:[.:]\d{2})?\s*[ap]m)/i);
  const hhmm = timeMatch ? parseTimeToHHMM(timeMatch[1]) : null;

  // Days-and-month: one or more comma-separated day numbers, then a month.
  const dm = raw.match(/((?:\d{1,2}\s*,\s*)*\d{1,2})\s+([A-Za-z]{3,9})/);
  if (!dm) return null;
  const month = MONTHS[dm[2].toLowerCase().slice(0, 3)];
  if (month === undefined) return null;
  const days = dm[1]
    .split(",")
    .map((d) => Number.parseInt(d.trim(), 10))
    .filter((d) => Number.isFinite(d) && d >= 1 && d <= 31);
  if (days.length === 0) return null;

  const oneYearOut = now.getTime() + 365 * 24 * 3600 * 1000;

  // P2a (audit 2026-06-21): apply year as a CLUSTER, not per-day. If ANY day
  // in the prose falls inside the current year's grace window, all days share
  // the current year. Without this, "21 May, 28 May, 4, 11 Jun • 10:00am"
  // scraped on 2026-06-21 produced [2026-05-21, 2027-05-28, 2026-06-04,
  // 2026-06-11] — the per-day inferYear rolled 28 May to 2027 while the
  // other three stayed at 2026, leaving a phantom 2027 occurrence.
  const currentYear = now.getUTCFullYear();
  const anyDayInCurrentYear = days.some((day) => inferYear(month, day, now) === currentYear);
  const yearForCluster = anyDayInCurrentYear ? currentYear : currentYear + 1;

  // Build a calendar date per day with the cluster year, capping at +1yr.
  const dated = days
    .map((day) => {
      const ymd = `${yearForCluster}-${String(month + 1).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
      return { ymd, ms: Date.UTC(yearForCluster, month, day) };
    })
    .filter((d) => d.ms <= oneYearOut)
    .sort((a, b) => a.ms - b.ms);

  if (dated.length === 0) return null;

  // P2a: pick FIRST-UPCOMING session as start_time, not the earliest in the
  // sorted list (which may already be past). One-day grace below covers
  // "today" so a same-day event survives the filter.
  const oneDayGraceMs = 24 * 3600 * 1000;
  const upcoming = dated.filter((d) => d.ms >= now.getTime() - oneDayGraceMs);
  const head = upcoming[0] ?? dated[0];
  const firstStart = sgtToUtcIso(head.ymd, hhmm ?? "00:00");

  if (dated.length === 1) {
    return {
      start_time: firstStart,
      end_time: null,
      is_recurring: false,
      raw_date_text: raw,
    };
  }

  const occurrences: OccurrenceInsert[] = dated.map((d) => ({
    date: d.ymd,
    start_time: hhmm ?? null,
    end_time: null,
  }));

  return {
    start_time: firstStart,
    end_time: null,
    is_recurring: true,
    raw_date_text: raw,
    occurrences,
  };
}
