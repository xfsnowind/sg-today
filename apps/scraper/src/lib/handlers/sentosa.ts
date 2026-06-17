/**
 * Sentosa-specific date handling.
 * Parses ISO-like dates from Sentosa API: "2026-04-01T00:00:00" as SGT.
 */

import type { ScheduleResult } from "../schedule-parser.js";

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
 */
const HAS_TZ = /[Zz]$|[+-]\d{2}:?\d{2}$/;

/** YYYY-MM-DD of `d` in SGT, as ISO at SGT midnight (= prev-day 16:00:00Z). */
function sgtMidnight(d: Date): string {
  // en-CA renders as YYYY-MM-DD; pin to Asia/Singapore so the calendar date is
  // the SGT one regardless of the host timezone.
  const ymd = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Singapore",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(d);
  return new Date(`${ymd}T00:00:00+08:00`).toISOString();
}

export function parseSentosaDate(raw: string): string {
  if (!raw) return sgtMidnight(new Date());
  try {
    const d = new Date(HAS_TZ.test(raw) ? raw : `${raw}+08:00`);
    if (!isNaN(d.getTime())) return sgtMidnight(d);
  } catch {
    /* ignore */
  }
  return sgtMidnight(new Date());
}

export function handle(
  _rawText: string,
  _context?: Record<string, unknown>,
): ScheduleResult | null {
  return null;
}
