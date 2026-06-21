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
import { fromSGTWallClock, toUtcIso } from "../sgt-time.js";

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
  // The SGT wall-clock string (date + HH:MM) is interpreted in
  // Asia/Singapore via `fromSGTWallClock`, then mapped to UTC for the
  // `Z`-suffix output shape upsertEvents expects.
  return toUtcIso(fromSGTWallClock(`${dateYmd}T${hhmm}`));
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

  // Date RANGES — "24 Apr - 24 May", "1 - 24 May", "16 - 17 May" — are
  // handled natively as (start_time, end_time) pairs.
  //
  // Audit 2026-06-22 P4e: previously this branch returned null and relied on
  // the DeepSeek inline-autofix backstop to fix the row at upsert time. That
  // worked in prod but left 3 heritage-fest rows pinned at `today` whenever
  // the audit ran with SKIP_DEEPSEEK=1, plus a daily-scrape latency penalty
  // in prod (an extra DeepSeek round-trip per range row). Parsing the range
  // here removes both costs without touching the comma-list path.
  //
  // Mixed shapes that interleave a range with a comma list (e.g.
  // "15 - 16, 23 May") still bail — DeepSeek owns those.
  const beforeTime = raw.split(/[•·|]/)[0];
  const isRange = /[\dA-Za-z]\s*[-–—]\s*\d/.test(beforeTime);
  const hasCommaInsideRangePart = /,/.test(beforeTime);
  if (isRange && !hasCommaInsideRangePart) {
    // Strip the "• TIME" tail; sgt time is shared between start/end.
    const timeMatchR = raw.match(/[•·|]\s*(\d{1,2}(?:[.:]\d{2})?\s*[ap]m)/i);
    const hhmmR = timeMatchR ? parseTimeToHHMM(timeMatchR[1]) : null;

    // Multi-month range: "24 Apr - 24 May" / "24 Apr - 24 May 2026".
    let m = beforeTime.match(
      /(\d{1,2})\s+([A-Za-z]{3,9})(?:\s+\d{4})?\s*[-–—]\s*(\d{1,2})\s+([A-Za-z]{3,9})/,
    );
    let startDay: number | undefined;
    let startMonth: number | undefined;
    let endDay: number | undefined;
    let endMonth: number | undefined;
    if (m) {
      startDay = Number.parseInt(m[1], 10);
      startMonth = MONTHS[m[2].toLowerCase().slice(0, 3)];
      endDay = Number.parseInt(m[3], 10);
      endMonth = MONTHS[m[4].toLowerCase().slice(0, 3)];
    } else {
      // Same-month range: "1 - 24 May" / "16 - 17 May".
      m = beforeTime.match(/(\d{1,2})\s*[-–—]\s*(\d{1,2})\s+([A-Za-z]{3,9})/);
      if (m) {
        startDay = Number.parseInt(m[1], 10);
        endDay = Number.parseInt(m[2], 10);
        endMonth = MONTHS[m[3].toLowerCase().slice(0, 3)];
        startMonth = endMonth;
      }
    }
    if (startMonth === undefined || endMonth === undefined) return null;
    const startYear = inferYear(startMonth, startDay!, now);
    // Across-year wrap (e.g. start Dec, end Jan): bump end year by one when
    // end-month sorts before start-month. The festival never wraps this way in
    // practice, but the check is cheap.
    const endYear = endMonth >= startMonth ? startYear : startYear + 1;
    const startYmd = `${startYear}-${String(startMonth + 1).padStart(2, "0")}-${String(startDay).padStart(2, "0")}`;
    const endYmd = `${endYear}-${String(endMonth + 1).padStart(2, "0")}-${String(endDay).padStart(2, "0")}`;
    return {
      start_time: sgtToUtcIso(startYmd, hhmmR ?? "00:00"),
      end_time: sgtToUtcIso(endYmd, "23:59"),
      is_recurring: false,
      raw_date_text: raw,
    };
  }
  // Range mixed with a comma list — leave for DeepSeek.
  if (isRange) return null;

  // Split off an optional "• TIME" tail (bullet is U+2022 or a plain dot/pipe).
  const timeMatch = raw.match(/[•·|]\s*(\d{1,2}(?:[.:]\d{2})?\s*[ap]m)/i);
  const hhmm = timeMatch ? parseTimeToHHMM(timeMatch[1]) : null;

  // D-1 (follow-up from P2a): multi-pass parsing for multi-month comma
  // lists like "21 May, 28 May, 4, 11 Jun". The prior single-regex parser
  // captured only the first (day-list, month) segment, dropping the rest.
  // matchAll iterates every segment; each contributes its day list under
  // its own month.
  const dmRe = /((?:\d{1,2}\s*,\s*)*\d{1,2})\s+([A-Za-z]{3,9})/g;
  const segments: { days: number[]; month: number }[] = [];
  for (const m of raw.matchAll(dmRe)) {
    const segMonth = MONTHS[m[2].toLowerCase().slice(0, 3)];
    if (segMonth === undefined) continue;
    const segDays = m[1]
      .split(",")
      .map((d) => Number.parseInt(d.trim(), 10))
      .filter((d) => Number.isFinite(d) && d >= 1 && d <= 31);
    if (segDays.length === 0) continue;
    segments.push({ days: segDays, month: segMonth });
  }
  if (segments.length === 0) return null;

  const oneYearOut = now.getTime() + 365 * 24 * 3600 * 1000;

  // P2a (audit 2026-06-21): apply year as a CLUSTER, not per-day. If ANY
  // (day, month) pair in the prose falls inside the current year's grace
  // window, all entries share the current year. Without this, "21 May, 28
  // May, 4, 11 Jun • 10:00am" scraped on 2026-06-21 produced [2026-05-21,
  // 2027-05-28, 2026-06-04, 2026-06-11] — the per-day inferYear rolled
  // 28 May to 2027 while the other three stayed at 2026, leaving a phantom
  // 2027 occurrence.
  const currentYear = now.getUTCFullYear();
  const anyEntryInCurrentYear = segments.some((seg) =>
    seg.days.some((day) => inferYear(seg.month, day, now) === currentYear),
  );
  const yearForCluster = anyEntryInCurrentYear ? currentYear : currentYear + 1;

  // Build a calendar date per (segment, day) pair with the cluster year,
  // capping at +1yr.
  const dated = segments
    .flatMap((seg) =>
      seg.days.map((day) => {
        const ymd = `${yearForCluster}-${String(seg.month + 1).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
        return { ymd, ms: Date.UTC(yearForCluster, seg.month, day) };
      }),
    )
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
