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
