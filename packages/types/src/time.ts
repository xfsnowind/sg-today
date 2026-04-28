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

export function isSGTMidnight(iso: string | null | undefined): boolean {
  if (!iso) return false;
  const d = new Date(iso);
  if (isNaN(d.getTime())) return false;
  // SGT = UTC + 8h (no DST). Add 8h then read UTC parts to get SGT clock.
  const sgtMs = d.getTime() + 8 * 60 * 60 * 1000;
  const sgt = new Date(sgtMs);
  return sgt.getUTCHours() === 0 && sgt.getUTCMinutes() === 0 && sgt.getUTCSeconds() === 0;
}
