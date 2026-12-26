import { addDays, fromSGTWallClock, sgtMidnightMs, weekdayOf } from "../lib/dates/sgt-time.js";
import type { ThemeConfig } from "./types.js";

/**
 * Throw if any of `events` has `start_time < releaseDate` (SGT midnight).
 *
 * `releaseDate` is a `YYYY-MM-DD` string interpreted at SGT midnight — the
 * post's publish date, typically the parent directory under `output/social/`.
 *
 * Use this when your prep script picks events by hand (hardcoded list, custom
 * ranking, manual reroll) instead of going through `queryEvents`. The version
 * inside `queryEvents` only guards the SQL path — a hardcoded list bypasses
 * it entirely and historically that's how the 2026-05-20 Tamil-Storytelling
 * incident slipped past the SKILL's "future-events-only" rule.
 *
 * Pass any object with `start_time?: string` and `title?: string`; the helper
 * compares parsed instants (Date.parse), so DB rows encoded as `+00:00` and a
 * release date encoded as SGT midnight compare correctly. Previously this used
 * lexicographic string compare and false-flagged Sat-midnight SGT events that
 * Supabase returns as the prior calendar day in UTC (e.g. SGT 2026-06-06 00:00
 * → DB `2026-06-05T16:00:00+00:00`).
 *
 * @throws Error with detail (count + first 3 violations) if any event is past.
 */
export function assertEventsAreFuture(
  events: Array<{ start_time?: string | null; title?: string | null }>,
  releaseDate: string,
  source = "assertEventsAreFuture",
): void {
  const releaseMs = sgtMidnightMs(releaseDate);
  const violations = events.filter((e) => {
    if (typeof e.start_time !== "string") return false;
    const ms = Date.parse(e.start_time);
    return Number.isFinite(ms) && ms < releaseMs;
  });
  if (violations.length === 0) return;
  const sample = violations
    .slice(0, 3)
    .map((e) => `  - ${e.start_time}  "${(e.title ?? "").slice(0, 60)}"`)
    .join("\n");
  throw new Error(
    `[${source}] ${violations.length} event(s) have start_time < release ${releaseDate}.\n` +
      `First 3 violations:\n${sample}\n` +
      `Either drop those events, swap them for future occurrences (recurring series next session), ` +
      `or pass an earlier releaseDate if you really intend to ship past events.`,
  );
}

/**
 * "7 Oct — 13 Apr": the SGT calendar days of the earliest and latest start.
 *
 * Call it on the events a post actually SHOWS. queryEvents returns up to 3x
 * the target so the filters and cluster cap can narrow it; a range computed on
 * that pool started at a candidate narrowCandidates then dropped (the
 * 2026-10-01 live-music posts said "6 Oct" and "5 Oct" for a first show on 7 Oct).
 */
export function dateRangeOf(events: ReadonlyArray<{ start_time: string }>): string {
  if (events.length === 0) return "";
  const fmt = (iso: string) =>
    new Date(iso).toLocaleDateString("en-SG", {
      day: "numeric",
      month: "short",
      timeZone: "Asia/Singapore",
    });
  const sorted = [...events].sort((a, b) => Date.parse(a.start_time) - Date.parse(b.start_time));
  const first = fmt(sorted[0]!.start_time);
  const last = fmt(sorted[sorted.length - 1]!.start_time);
  return first === last ? first : `${first} — ${last}`;
}

/**
 * Compute the SGT-anchored `[start, end)` window for a theme's date filter,
 * relative to a release date (post publish date, NOT today).
 *
 * Bug history (2026-05-20):
 *   The previous `week` branch returned `[Monday-of-week, next-Monday)` even
 *   when today/release was Tuesday — so the post for 2026-05-20 (Wed) ended
 *   up shipping a Mon May 18 event (Tamil Storytelling) that had already
 *   happened. Fix: clamp `start` to `>= release date`. Same risk existed in
 *   `weekend`/`next-week` paths in theory; the clamp here is universal.
 *
 * `releaseDate` is a `YYYY-MM-DD` string interpreted at SGT midnight. This is
 * the date the post will be published — typically the parent directory name
 * (`apps/scraper/output/social/{releaseDate}/`).
 */
export function computeDateWindow(
  theme: ThemeConfig,
  releaseDate: string,
): { start: string; end: string } {
  const dow = weekdayOf(releaseDate);
  // Mon → 7, Tue → 6, …, Sat → 2, Sun → 1.
  const daysToNextMon = 7 - ((dow + 6) % 7);
  /** From the start of one day to the start of another, counted from the release date. */
  const days = (from: number, to: number) => ({
    start: sgtDayStart(addDays(releaseDate, from)),
    end: sgtDayStart(addDays(releaseDate, to)),
  });

  switch (theme.dateFilter) {
    case "weekend": {
      if (dow === 0) return days(0, 1); // Sunday: only today
      const toSat = 6 - dow; // 0 on a Saturday
      return days(toSat, toSat + 2);
    }
    // [release, next Monday), 1 to 7 days. The start is the release date, never
    // the Monday before it: a Tue release once returned a Mon start and shipped
    // events that were over. `family` (Wed) reads "weekend-lookahead", which
    // reaches the weekend ahead by the same rule.
    case "week":
    case "weekend-lookahead":
      return days(0, daysToNextMon);
    case "tonight":
      // [release 17:00, release+1 00:00) — the `friday-night` evening.
      //
      // 🚨 The end is midnight, NOT the small hours. A date-only listing is
      // stored at SGT 00:00, so reaching into the next morning admits the
      // next day's all-day events as "tonight": measured 2026-10-09, 18 future
      // events sat exactly on midnight against 3 genuinely starting
      // 00:01-05:59 (Sentosa's Saturday K-POP Random Play Dance came first).
      return { ...days(0, 1), start: fromSGTWallClock(`${releaseDate}T17:00`).toISO()! };
    case "next-week":
      return days(daysToNextMon, daysToNextMon + 7);
    case "today":
      return days(0, 1);
  }
}

/** `2026-05-19T00:00:00.000+08:00`: Supabase takes the offset, and tests pin it. */
function sgtDayStart(day: string): string {
  return fromSGTWallClock(day).toISO()!;
}
