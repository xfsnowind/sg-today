import { parseDayRange, type DayRange } from "@sg-today/types";

/** The SGT days a page is filtered to, both ends included. A null end is open. */
export type DateRange = DayRange;

/**
 * The range in a page's `?from=` and `?to=` (issue #45: "malformed params are
 * ignored on load"). A date like "2026-13-01" would throw in the calendar's
 * formatters, and the picker cannot show an inverted pair.
 */
export function parseRangeParams(from: string | null, to: string | null): DateRange {
  return parseDayRange(from, to);
}

export function isRangeActive({ from, to }: DateRange): boolean {
  return !!(from || to);
}
