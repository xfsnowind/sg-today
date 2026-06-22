/**
 * Thin Luxon wrapper for SGT (Asia/Singapore) date/time arithmetic.
 *
 * Why this exists (roadmap I1, 2026-06-21): the codebase historically mixed
 * `new Date(...)`, `getUTCHours()`, manual `+8 * 3600 * 1000` arithmetic,
 * `+08:00` literal regex, and `Intl.DateTimeFormat("en-CA", { timeZone:
 * "Asia/Singapore" })`. The seams between them produced the SportsHub T+1
 * bug, the SGT-midnight literal conflation, and the recently-fixed
 * Strategies 0-3 date-shift. Luxon eliminates the bug class by construction:
 *   - parsing in a fixed IANA zone removes the "what timezone did the
 *     scraper-host think this string was?" ambiguity (F2.2),
 *   - DateTime objects carry their zone, so reading `.toFormat("yyyy")` after
 *     `.setZone(SGT)` always returns the SGT calendar date, no matter the
 *     input string's offset (F2.3),
 *   - DB-output formatting (`.toUTC().toISO()`) is a one-liner that always
 *     produces the `Z`-suffix shape `upsertEvents` expects.
 *
 * DB wire format is unchanged — events still store UTC ISO with `Z`.
 * Migration is pure refactor: every existing test must continue to pass.
 */

import { DateTime } from "luxon";

export const SGT = "Asia/Singapore" as const;

/**
 * Parse an ISO string KNOWN to be SGT wall-clock — i.e. the string has no
 * offset (`+08:00` / `Z`) and represents what someone in Singapore typed.
 * Examples:
 *   `"2026-06-21T19:00"` → DateTime in SGT at 19:00 (UTC 11:00).
 *   `"2026-06-21"`       → DateTime in SGT at 00:00 (UTC 16:00 of 2026-06-20).
 *
 * If the caller has an ISO with an explicit offset, use {@link fromISO}
 * instead — that variant preserves the input's offset rather than reading
 * the digits as SGT wall-clock.
 */
export function fromSGTWallClock(iso: string): DateTime {
  return DateTime.fromISO(iso, { zone: SGT });
}

/**
 * Parse an ISO string that ALREADY carries an explicit offset (`+08:00`,
 * `Z`, `-04:00`, etc.). Luxon preserves the zone embedded in the string
 * via `setZone: true`, so subsequent reads (`.hour`, `.day`) reflect the
 * input's zone, not the JS process zone.
 *
 * Examples:
 *   `"2026-06-21T19:00:00+08:00"`     → zone offset +08:00, hour 19
 *   `"2026-06-21T11:00:00.000Z"`      → zone UTC, hour 11
 */
export function fromISO(iso: string): DateTime {
  return DateTime.fromISO(iso, { setZone: true });
}

/**
 * Format a DateTime as the UTC ISO instant with `Z` suffix — the shape the
 * DB upsert path expects (Postgres timestamptz). Equivalent to JS's
 * `new Date(...).toISOString()` but starts from a Luxon DateTime that has
 * already disambiguated its zone, so the result is always correct
 * regardless of the system timezone the scraper runs under.
 *
 * `toISO()` only returns `null` on an invalid DateTime; we assert non-null
 * with `!` because every call site here builds a valid DateTime from a
 * checked input.
 */
export function toUtcIso(d: DateTime): string {
  return d.toUTC().toISO()!;
}

/**
 * Return the SGT calendar-date components (year, month, day) of any
 * DateTime regardless of its current zone. Useful when you have a UTC
 * instant and need to ask "what day is that in Singapore?".
 *
 * This is the replacement for the previous
 * `Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Singapore" })` pattern
 * (which had the SGT-midnight + 0-padding edge case that produced
 * T16:00:00Z artefacts in sportshub).
 */
export function sgtDateParts(d: DateTime): { yyyy: string; mm: string; dd: string } {
  const sgt = d.setZone(SGT);
  return {
    yyyy: sgt.toFormat("yyyy"),
    mm: sgt.toFormat("MM"),
    dd: sgt.toFormat("dd"),
  };
}
