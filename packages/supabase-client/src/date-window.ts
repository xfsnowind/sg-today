import { sgtDayOf, type DayRange } from "@sg-today/types";

export const DAY_MS = 24 * 60 * 60 * 1000;

/** The instants a date view covers, `end` excluded. */
export function getDateRange(filter: string, serverNow: Date): { start: string; end: string } {
  // Explicit +08:00 on the SGT YYYY-MM-DD makes both instants independent of the
  // machine timezone (noon for the day-of-week read, avoiding local-TZ rollover).
  const sgtDateStr = sgtDayOf(serverNow);
  const sod = new Date(sgtDateStr + "T00:00:00+08:00");
  const sgtDow = new Date(sgtDateStr + "T12:00:00+08:00").getUTCDay();

  // Day arithmetic is millisecond-based on the +08:00-anchored `sod` instant
  // (STAB-1, mirroring the getCustomRange F4 fix). getEvents runs in the browser,
  // where a local `setDate()` "+N days" is 23h/25h on the browser zone's DST
  // transition days — that shifted the window bound an hour and dropped the
  // window's last SGT hour for users in DST zones. SGT has no DST, so ms math on
  // the fixed instant is exact.
  const day = (n: number) => new Date(sod.getTime() + n * DAY_MS);

  switch (filter) {
    case "today":
      return { start: sod.toISOString(), end: day(1).toISOString() };
    case "tomorrow":
      return { start: day(1).toISOString(), end: day(2).toISOString() };
    case "weekend": {
      const dow = sgtDow;
      // Sunday: show today only (Sun → Mon). Saturday: show Sat-Sun (Sat → Mon).
      if (dow === 0) return { start: sod.toISOString(), end: day(1).toISOString() };
      if (dow === 6) return { start: sod.toISOString(), end: day(2).toISOString() };
      // Weekday: show this coming Sat-Sun.
      const daysToSat = 6 - dow;
      return { start: day(daysToSat).toISOString(), end: day(daysToSat + 2).toISOString() };
    }
    case "week": {
      // Mon-Sun calendar week: this Monday → next Monday.
      const daysSinceMon = (sgtDow - 1 + 7) % 7; // 0 for Mon, 6 for Sun
      return { start: day(-daysSinceMon).toISOString(), end: day(-daysSinceMon + 7).toISOString() };
    }
    case "next-week": {
      const daysSinceMon = (sgtDow - 1 + 7) % 7;
      return {
        start: day(-daysSinceMon + 7).toISOString(),
        end: day(-daysSinceMon + 14).toISOString(),
      };
    }
    case "past":
      return { start: day(-30).toISOString(), end: sod.toISOString() };
    default:
      return getDateRange("today", serverNow);
  }
}

/**
 * Issue #45 — arbitrary date-range bounds. `from`/`to` are SGT day strings
 * (YYYY-MM-DD); `to` is inclusive, so the upper bound is to+1d SGT midnight.
 * Missing `from` defaults to today (the home page is a "what's on" surface — an
 * "until X" range shouldn't dredge up long-finished events). Missing `to` caps at
 * from+30d, matching the picker's maxAheadDays: a truly open end let the
 * occurrence query fetch every future occurrence of every recurring event,
 * unordered, past PostgREST's max-rows cap (review F3).
 *
 * Day arithmetic is millisecond-based on the +08:00-anchored instants. SGT has no
 * DST, but getEvents runs in the browser, where a local setDate() "+1 day" is
 * 23h/25h on the browser zone's transition days — that shifted the bound an hour
 * and dropped the last selected day's occurrences (review F4).
 */
export function getCustomRange(
  { from, to }: DayRange,
  serverNow: Date,
): { start: string; end: string } {
  const sgtToday = sgtDayOf(serverNow);
  const start = new Date(`${from ?? sgtToday}T00:00:00+08:00`);
  const end = to
    ? new Date(new Date(`${to}T00:00:00+08:00`).getTime() + DAY_MS)
    : new Date(start.getTime() + 31 * DAY_MS);
  return { start: start.toISOString(), end: end.toISOString() };
}
