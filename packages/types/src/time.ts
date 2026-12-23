/**
 * Time utilities shared across web, scraper, and supabase-client packages.
 *
 * The previous `isMidnightUtc` checked `getUTCHours() === 0`, which is wrong
 * for SGT-anchored data: a Singapore source storing "no specific time" as
 * `T00:00:00.000+08:00` is UTC 16:00, so the guard never fired and
 * placeholder midnights leaked into the UI as "12:00 am".
 *
 * `isSGTMidnight` evaluates the timestamp in Asia/Singapore.
 */

/**
 * Strict YYYY-MM-DD day-string check — shape AND semantics. A shape-only
 * regex lets "2026-13-01" / "2026-02-30" through, and downstream
 * `new Date(...)` + Intl formatting throw RangeError on the resulting
 * Invalid Date (issue #45 range params). The round-trip compare also
 * rejects lenient-parser rollover ("2026-02-30" → Mar 2).
 */
export function isValidIsoDay(s: string | null | undefined): s is string {
  if (!s || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const d = new Date(`${s}T00:00:00Z`);
  return !isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}

/**
 * Whether the four fields of a DeepSeek date answer are in the format its
 * prompt asks for: `start_date` / `end_date` a real "YYYY-MM-DD" day and
 * `start_time` / `end_time` "HH:MM", each null, absent or "" otherwise. Every
 * reader joins them into `${date}T${time}:00+08:00` unchecked, so "7pm" became
 * "2026-12-20T7pm:00+08:00" and was written to the event (#285). The scraper
 * (`callDeepSeekWithFailure`) and the admin routes (`askDateAnswer`) treat an
 * answer that fails as no answer.
 *
 * "" counts as absent, so such an answer reads as it did before #285: the
 * readers that test a field for truthiness drop `start_time: ""` to 00:00 of
 * that day and `end_date: ""` to no end.
 *
 * Minutes must be 00-59. Hours are not capped: an hour past 23 passes, because
 * sistic reads "27:00" as 03:00 the next day on purpose (`normalizeOverflowTime`).
 */
export function isWellFormedDateAnswer(extracted: Record<string, unknown>): boolean {
  const absent = (v: unknown) => v == null || v === "";
  const day = (v: unknown) => absent(v) || (typeof v === "string" && isValidIsoDay(v));
  const clock = (v: unknown) => absent(v) || (typeof v === "string" && /^\d{2}:[0-5]\d$/.test(v));
  return (
    day(extracted.start_date) &&
    day(extracted.end_date) &&
    clock(extracted.start_time) &&
    clock(extracted.end_time)
  );
}

/**
 * YYYY-MM-DD of an instant in Asia/Singapore. SGT is UTC+8 with no DST, so
 * plain arithmetic is exact. The one canonical derivation — PR #46 review
 * F15 found three copies (the range picker's manual +8h math, getCustomRange
 * and the home rangeStartKey both via toLocaleDateString("en-CA")).
 */
export function sgtDayOf(instant: Date): string {
  return new Date(instant.getTime() + 8 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

export function isSGTMidnight(iso: string | null | undefined): boolean {
  if (!iso) return false;
  const d = new Date(iso);
  if (isNaN(d.getTime())) return false;
  // SGT = UTC + 8h (no DST). Add 8h then read UTC parts to get SGT clock.
  const sgtMs = d.getTime() + 8 * 60 * 60 * 1000;
  const sgt = new Date(sgtMs);
  return sgt.getUTCHours() === 0 && sgt.getUTCMinutes() === 0 && sgt.getUTCSeconds() === 0;
}

/**
 * Whether a show is still ahead at `nowMs`: it has not started, or it is on
 * today and its time of day is unknown (an SGT-midnight start, see
 * `isSGTMidnight`). Read as a real start, that midnight took a show off
 * /concerts for the whole of its own day (#430). The ONE rule for the concerts
 * query and for the pages that filter its rows again as their clock moves.
 */
export function isShowAhead(startTime: string, nowMs: number): boolean {
  const start = new Date(startTime);
  if (start.getTime() > nowMs) return true;
  return isSGTMidnight(startTime) && sgtDayOf(start) === sgtDayOf(new Date(nowMs));
}

/** Assumed duration for an event that has a start time but no end time. */
export const DEFAULT_EVENT_DURATION_MS = 3 * 60 * 60 * 1000;

/**
 * Whether an event is already over at `nowMs`.
 *
 * The ONE definition shared by the data layer (`getEvents` deciding whether a
 * row belongs in the result set) and the display layer (`EventCard` deciding
 * whether to grey it, `compareForDisplay` whether to sink it). Two copies would
 * drift, and a card greyed by one rule while kept by another is the same class
 * of split that let the hero count and the rendered list disagree.
 *
 * An SGT-midnight start with no end_time means "no time of day known" (see
 * `isSGTMidnight`), NOT "over three hours into that day" — so those rows are
 * never over. That is what keeps exhibitions and other all-day rows out of the
 * Ended treatment.
 */
export function isEventOver(
  e: { start_time: string; end_time?: string | null },
  nowMs: number,
): boolean {
  if (e.end_time) return new Date(e.end_time).getTime() < nowMs;
  const startMs = new Date(e.start_time).getTime();
  const hasSpecificTime = !isSGTMidnight(e.start_time);
  if (hasSpecificTime) return startMs + DEFAULT_EVENT_DURATION_MS < nowMs;
  return false;
}
