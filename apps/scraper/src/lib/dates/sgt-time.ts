/**
 * Thin Luxon wrapper for SGT (Asia/Singapore) date/time arithmetic.
 *
 * Why this exists (roadmap I1, 2026-06-21): mixing `new Date(...)`,
 * `getUTCHours()`, manual `+8 * 3600 * 1000` arithmetic, `+08:00` literal
 * regex, and `Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Singapore" })`
 * produced the SportsHub T+1 bug, the SGT-midnight literal conflation, and the
 * Strategies 0-3 date-shift. Luxon removes the bug class by construction:
 * parsing in a fixed IANA zone kills the "what zone did the scraper host think
 * this string was?" ambiguity (F2.2); DateTime carries its zone so
 * `.setZone(SGT).toFormat("yyyy")` always gives the SGT calendar date
 * regardless of the input offset (F2.3); `.toUTC().toISO()` always produces the
 * `Z` shape `upsertEvents` expects.
 *
 * DB wire format is unchanged — events still store UTC ISO with `Z`.
 */

import { DateTime } from "luxon";

export const SGT = "Asia/Singapore" as const;

/**
 * Parse an ISO string KNOWN to be SGT wall-clock — no offset (`+08:00` / `Z`),
 * representing what someone in Singapore typed. `"2026-06-21T19:00"` → SGT
 * 19:00 (UTC 11:00); `"2026-06-21"` → SGT 00:00 (UTC 16:00 of 2026-06-20).
 *
 * For an ISO that already carries an offset use {@link fromISO} instead — this
 * one reads the digits as SGT wall-clock.
 */
export function fromSGTWallClock(iso: string): DateTime {
  return DateTime.fromISO(iso, { zone: SGT });
}

/**
 * Parse an ISO string that ALREADY carries an explicit offset. `setZone: true`
 * preserves the embedded zone, so `.hour` / `.day` reflect the input's zone,
 * not the JS process zone.
 */
export function fromISO(iso: string): DateTime {
  return DateTime.fromISO(iso, { setZone: true });
}

/**
 * A JS `Date` in SGT, invalid when the Date is. Parse with `new Date` and pass
 * it here, not through {@link fromISO}, where a text may name a day that is not
 * on the calendar ("2026-02-30" is 2 March to `Date`, invalid to Luxon) or no
 * time (00:00 UTC to `Date`, the host's midnight to Luxon).
 */
export function fromDate(d: Date): DateTime {
  return DateTime.fromJSDate(d, { zone: SGT });
}

/**
 * Format a DateTime as the UTC ISO instant with `Z` suffix — the shape the DB
 * upsert path expects (Postgres timestamptz). Correct regardless of the
 * scraper host's system timezone because the input DateTime already carries a
 * disambiguated zone.
 *
 * `toISO()` returns null only on an invalid DateTime; the `!` is safe because
 * every call site builds its DateTime from a checked input.
 */
export function toUtcIso(d: DateTime): string {
  return d.toUTC().toISO()!;
}

/**
 * Return the SGT calendar-date components of any DateTime regardless of its
 * current zone — "what day is this UTC instant in Singapore?".
 *
 * Replaces the old `Intl.DateTimeFormat("en-CA", { timeZone:
 * "Asia/Singapore" })` pattern, whose SGT-midnight + 0-padding edge case
 * produced T16:00:00Z artefacts in sportshub.
 */
export function sgtDateParts(d: DateTime): { yyyy: string; mm: string; dd: string } {
  const sgt = d.setZone(SGT);
  return {
    yyyy: sgt.toFormat("yyyy"),
    mm: sgt.toFormat("MM"),
    dd: sgt.toFormat("dd"),
  };
}

/**
 * An ISO instant in SGT. Throws on a string Luxon cannot read, where an
 * invalid DateTime would format as "Invalid DateTime" and pass on unseen.
 */
export function sgtInstant(iso: string): DateTime {
  const d = fromISO(iso);
  if (!d.isValid) throw new RangeError(`Not an ISO instant: "${iso}" (${d.invalidReason})`);
  return d.setZone(SGT);
}

/**
 * The SGT calendar date (`yyyy-MM-dd`) of an ISO instant. A date-only row
 * starts at SGT midnight, which is 16:00 UTC the day before, so slicing its
 * UTC ISO gives a day early; so does any time before 08:00 SGT.
 */
export function sgtDate(iso: string): string {
  return sgtInstant(iso).toFormat("yyyy-MM-dd");
}

/*
 * Arithmetic on SGT calendar days, written "yyyy-MM-dd". The host's time zone
 * plays no part. A day Luxon cannot read gives NaN where the answer is a
 * number, and throws where it is a day.
 */

/** The instant an SGT day begins, in epoch ms. */
export function sgtMidnightMs(day: string): number {
  return fromSGTWallClock(day).toMillis();
}

/** The day `days` after `day`, or before it when negative. */
export function addDays(day: string, days: number): string {
  const d = fromSGTWallClock(day).plus({ days });
  if (!d.isValid) throw new RangeError(`Not a calendar day: "${day}" (${d.invalidReason})`);
  return d.toFormat("yyyy-MM-dd");
}

/** 0 = Sunday … 6 = Saturday, as `Date.getDay` counts. */
export function weekdayOf(day: string): number {
  return fromSGTWallClock(day).weekday % 7;
}

/** Whole days from `b` to `a`; negative when `a` is earlier. */
export function dayDiff(a: string, b: string): number {
  return fromSGTWallClock(a).diff(fromSGTWallClock(b), "days").days;
}
