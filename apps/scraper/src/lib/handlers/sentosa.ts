/**
 * Sentosa-specific date handling.
 * Parses ISO-like dates from Sentosa API: "2026-04-01T00:00:00" as SGT.
 */

import type { DateTime } from "luxon";
import { isoEndOrReport, unrealIsoDay, ymdOrReport } from "../dates/date-utils.js";
import { fromDate, toUtcIso } from "../dates/sgt-time.js";

/**
 * Parse a Sentosa ISO-like date and floor it to SGT midnight (date-only).
 *
 * Two payload shapes reach here, and NEITHER carries a trustworthy time-of-day:
 *   - APIM endpoint: bare local time that is always a midnight placeholder,
 *     "2026-04-01T00:00:00".
 *   - JSS fallback (page __JSS_STATE__): a timezone-bearing feature-window,
 *     "2026-06-20T10:00:00Z", that does NOT match the detail-page session time
 *     (K-POP JSS 10:00Z=18:00 SGT vs prose 8:30pm; Coastes 02:00Z=10:00 SGT vs
 *     flyer 10:30am; Street Entertainment is a multi-month operating window).
 *
 * So we extract only the SGT calendar date and return its midnight. This makes
 * Sentosa a date-only / all-day source on the web side (it is in
 * NO_TIME_SOURCES) so no misleading time-of-day is ever shown.
 *
 * Timezone handling: a Z/offset-bearing input is parsed as-is; a bare input is
 * treated as SGT (+08:00). The old code unconditionally appended "+08:00",
 * turning a Z-suffixed input into "...Z+08:00" → Invalid Date → silent fallback
 * to the scrape wall-clock (every Sentosa card showing the same "4:06 am").
 *
 * Null for a day the calendar does not have, which `Date` rolls over: "2027-02-30"
 * is 2 March to it. No backstop reads this field again, so the event is not
 * written: `event` is the title under which the digest says so (#598).
 *
 * Null too for a text that names no day ("TBC", the 0001 of an unset date), which
 * was today until #736. The source names an event with such a start or end, and the text.
 */
const HAS_TZ = /[Zz]$|[+-]\d{2}:?\d{2}$/;

/** The SGT midnight that starts the day of `at`, as ISO (= prev-day 16:00:00Z). */
const sgtMidnight = (at: DateTime) => toUtcIso(at.startOf("day"));

/** The moment a text names, or null when it names none. */
function momentOf(raw: string): DateTime | null {
  try {
    const at = fromDate(new Date(HAS_TZ.test(raw) ? raw : `${raw}+08:00`));
    // A year that is not four digits (0001 of an unset date, 10000) is no date.
    return at.year >= 1000 && at.year <= 9999 ? at : null;
  } catch {
    return null;
  }
}

export function parseSentosaDate(raw: string, event?: string): string | null {
  const unreal = unrealIsoDay(raw);
  if (unreal) return ymdOrReport(...unreal, raw, event && "sentosa", event);
  const at = momentOf(raw);
  return at && sgtMidnight(at);
}

/** Whether `parseSentosaDate` reads this date, or names it as a day that does not exist. */
export const isSentosaDay = (raw: string | null | undefined): boolean =>
  !!raw && (unrealIsoDay(raw) !== null || parseSentosaDate(raw) !== null);

/**
 * The same for an end, where "2027-04-31" is 30 April. `start` is the day the event
 * starts, as `parseSentosaDate` gives it.
 *
 * An end before 6 am is that of the night before: the page of WOOBAR's party gives 1 Jan
 * 2 am and says "31 Dec: 10pm to 2am". Only when the text has a zone: a bare midnight is
 * the API's placeholder for the day itself.
 */
export function parseSentosaEnd(raw: string, event: string, start: string): string | null {
  const end = isoEndOrReport(raw, `${event}: ${raw}`, "sentosa");
  const at = HAS_TZ.test(end) && momentOf(end);
  if (!at) return parseSentosaDate(end);
  const lastDay = sgtMidnight(at.minus({ hours: 6 }));
  return lastDay < start ? start : lastDay;
}
