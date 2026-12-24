import { isSGTMidnight, type Event } from "@sg-today/types";

export const NO_TIME_SOURCES = new Set([
  "esplanade",
  "natgallery",
  "sportshub",
  "visitsg",
  // Heritage museum exhibitions are permanent/ongoing displays with no start
  // time — treat as all-day so the UI doesn't render a misleading "12:00 am".
  // (heritage-fest is NOT here: it carries real dated/timed sessions.)
  "heritage-museum",
  // OnePA was here pre-2026-06-05. The carousel API actually reports concrete
  // start hours (yoga at 09:00, basketball at 18:00, courses at 08:00) and
  // 94% of upcoming rows have span < 2 days. The remaining ~6% multi-day rows
  // are course/league enrolment windows (e.g. "TE Football Academy 4 Apr to
  // 6 Jun"), not all-day attractions — they belong in time-of-day buckets so
  // the start hour stays visible. Removing OnePA also stops surfacing rows
  // whose detail page has already 404'd on the OnePA SPA but is still pinned
  // in the list endpoint.
  // Mandai's CMS rarely publishes timeLabels — most events store SGT-midnight
  // start_time as a placeholder (campaigns "open during park hours"). Treating
  // mandai as a no-time source suppresses the misleading "12:00 am" badge on
  // event cards and lets multi-day Mandai exhibitions appear on /exhibitions.
  "mandai",
  // Sentosa's structured time fields are an unreliable feature-window, not the
  // real session time. The APIM endpoint went 500/null (2026-06-17), so the
  // scraper falls back to the page __JSS_STATE__, whose startDate/endDate never
  // match the detail prose: K-POP's JSS 10:00Z (=18:00 SGT) vs prose 8:30pm;
  // Coastes' 02:00Z (=10:00 SGT) vs flyer 10:30am; Street Entertainment is a
  // multi-month 1 Apr→27 Jun operating window. Like STB's feature-window trap —
  // surface Sentosa as an all-day card rather than a misleading time-of-day.
  "sentosa",
]);

/**
 * Every source `isAllDayEvent` can accept. Its first line returns false for
 * any other, so a read that keeps only all-day rows can pass this as
 * getEvents' `source` and lose nothing (/exhibitions, #79).
 */
export const ALL_DAY_SOURCES: readonly string[] = [...NO_TIME_SOURCES, "sistic", "gbtb"];

const MULTI_DAY_THRESHOLD_MS = 2 * 86_400_000; // ≥ 2 days

// Exhibitions / placeholder hours from NO_TIME_SOURCES are always early
// morning (NatGallery 08:00, Esplanade 09:00, GBTB 09:00). Real ticketed
// shows (SISTIC concerts at 20:00, SportsHub games at 19:00) start at 10:00
// or later — so a start hour ≥ this threshold is a signal that the event
// has a concrete time-of-day and does NOT belong in the exhibition bucket.
export const PLACEHOLDER_HOUR_THRESHOLD = 10;

/**
 * An event is "all-day / no specific time" — i.e. belongs in the Exhibitions
 * section, not in a time-of-day bucket like "Early Birds":
 *   - SGT midnight start from a NO_TIME_SOURCES (or sistic) source
 *     — the long-standing placeholder shape;
 *   - NO_TIME_SOURCES (or sistic) event with no end_time AND a placeholder
 *     start hour (< 10am SGT). Covers shapes the scraper has nulled out
 *     (e.g. NatGallery's start===end at 08:00 SGT). SISTIC/SportsHub real
 *     shows (8pm concerts, 7pm games) keep their time-of-day bucket;
 *   - NO_TIME_SOURCES (or sistic) event spanning ≥ 2 days — multi-day
 *     exhibitions whose CMS stamps a placeholder hour like 08:00 because the
 *     real meaning is "open during museum hours".
 *
 * The last two never take a recurring event: its occurrence rows carry the
 * clock of each session, and a 9:30 am children's show is one (#537). A session
 * without a clock borrows the row's, so an 08:00 stamp there reads as a time.
 */
export function isAllDayEvent(e: {
  start_time: string;
  end_time: string | null | undefined;
  source: string;
  is_recurring?: boolean | null;
  schedule_pattern?: { repeatFrequency?: string } | null;
  /** Series window on expanded recurring occurrence rows (see getEvents). */
  _parent_start_time?: string;
  _parent_end_time?: string | null;
}): boolean {
  if (!ALL_DAY_SOURCES.includes(e.source)) return false;
  // GBTB daily long-runners (Botero, David Hockney, Disney Garden of
  // Wonder, the flower-field shows): open EVERY day for weeks/months with
  // real opening hours — exhibitions, not time-bucket events. gbtb can't
  // join NO_TIME_SOURCES wholesale (it also lists genuinely timed concerts
  // and evening-only shows like Borealis), so the gate is: recurring, a
  // multi-day series window, and NO explicit weekly cadence — gbtb's own
  // occurrence generation treats "no Every-weekday wording" as open-daily,
  // so a P1W byDay pattern is precisely what separates fixed-day shows
  // (Borealis, Get Crafty workshops) from daily attractions. Recurring rows
  // arrive as per-day occurrences, so the window lives in _parent_*.
  if (
    e.source === "gbtb" &&
    e.is_recurring &&
    (e.schedule_pattern == null || e.schedule_pattern.repeatFrequency === "P1D")
  ) {
    const windowStart = e._parent_start_time ?? e.start_time;
    const windowEnd = e._parent_end_time ?? e.end_time;
    if (windowEnd) {
      const span = new Date(windowEnd).getTime() - new Date(windowStart).getTime();
      if (Number.isFinite(span) && span >= MULTI_DAY_THRESHOLD_MS) return true;
    }
  }

  const noTimeSource = NO_TIME_SOURCES.has(e.source) || e.source === "sistic";
  if (!noTimeSource) return false;
  if (isSGTMidnight(e.start_time)) {
    // sportshub listing cards carry a date but often no time, so the scraper
    // falls back to SGT midnight. When the scraper also stamped a same-day
    // end_time (e.g. G.E.M. start=end=2026-05-24T00:00 SGT), the row is an
    // enrichment failure for a single-day concert, not a real all-day
    // attraction — show it in a time bucket where the broken time is
    // visible. Multi-day sportshub (span >= 2d) or recurring rows still
    // pass through this branch.
    //
    // `end_time: null` counts as single-day too (changed 2026-09-04). It used
    // to fall through to "exhibition", which made `getEventTimeDisplay` return
    // null and hid the DATE along with the time — Jay Chou and Maroon 5 showed
    // no date at all next to cards reading "Wed, 25 Nov · 8:00 pm". Midnight
    // on a sportshub concert means "time unknown" (upstream publishes no
    // `icon-clock` for them), never "runs all day", and the date is both known
    // and useful. The shape became common only when the fabricated 23:59 end
    // times were cleared, which is what surfaced this.
    //
    // A visitsg card has no time either (#261), and one of a day or two is an
    // event of that day: Christmas, a countdown, a concert. In the rail, which
    // shows eight, two countdowns of 31 Dec 2026 ranked 22nd and 23rd.
    const spanMs = e.end_time
      ? new Date(e.end_time).getTime() - new Date(e.start_time).getTime()
      : 0;
    const datedEvents = e.source === "sportshub" || e.source === "visitsg";
    if (datedEvents && !e.is_recurring && spanMs < MULTI_DAY_THRESHOLD_MS) {
      return false;
    }
    return true;
  }
  if (e.is_recurring) return false; // a session's clock is a real one
  if (!e.end_time) return getSingaporeHour(e.start_time) < PLACEHOLDER_HOUR_THRESHOLD;
  const span = new Date(e.end_time).getTime() - new Date(e.start_time).getTime();
  return Number.isFinite(span) && span >= MULTI_DAY_THRESHOLD_MS;
}

export function getSingaporeHour(dateStr: string): number {
  return parseInt(
    new Date(dateStr).toLocaleString("en-US", {
      hour: "numeric",
      hour12: false,
      timeZone: "Asia/Singapore",
    }),
    10,
  );
}

/**
 * How many of `events` the page actually turns into cards — the number the hero
 * stat, the active date pill, the range trigger and MobileFilters all show.
 *
 * DERIVED from the rendered array on purpose. The number used to be
 * `getEvents`' `dbMatchCount`, which is the pre-filter PostgREST total: it counts rows
 * the query matched, not rows the page keeps after `isEventOver` and the r1/r2
 * merge. Measured against prod on 2026-09-12 the two had drifted far apart —
 * `?date=week` reported 1,035 over 288 rendered cards (five of the week's seven
 * days were already past), `?date=weekend` 646 over 288, `?date=today` 468 over
 * 467 — and the reported case, `?date=weekend&category=tech&search=ai`, read 5
 * over 2. A count that is computed from a different set than the one on screen
 * will always find a new way to disagree with it; computing it from the same
 * array is the only shape that can't.
 *
 * The two buckets mirror how the page splits the array, and they count
 * differently:
 * - TIMED events go to `TimeSections`, which renders one card per OCCURRENCE —
 *   a Saturday and a Sunday session of the same workshop are two cards.
 * - ALL-DAY events go to `ExhibitionRail`, which collapses them to one card per
 *   `event.id` via `dedupExhibitionEvents` (a year-long tour must not burn the
 *   rail's 8 slots with itself).
 *
 * Counted independently, so an inconsistent source/recurrence pair that made a
 * row read as both can never subtract a card from the total.
 *
 * NOT counted: the concert rail. It runs its own query that deliberately
 * ignores `date`/`search` (a fixed shelf of what is coming up, not a view of the
 * current filter) and carries its own `totalCount` — folding it in would make
 * the headline number stop describing the filter the user set.
 *
 * Must stay in sync with the `isAllDayEvent` split in `TimeSections` /
 * `ExhibitionRail`. A change there without a change here re-opens exactly the
 * gap this function exists to close.
 */
export function countRenderedEvents(events: Event[]): number {
  let timed = 0;
  const allDayIds = new Set<string>();
  for (const e of events) {
    if (isAllDayEvent(e)) allDayIds.add(e.id);
    else timed++;
  }
  return timed + allDayIds.size;
}

/**
 * Collapse occurrence-expanded rows back to one row per event.id, restoring
 * the parent's series window so lifecycle copy ("Daily", "Until 31 Jul",
 * "Opens 2 May") reflects the campaign — not whichever single occurrence
 * happened to fall in the queried date range.
 *
 * Use this ONLY for "campaign-level" views (`/exhibitions`, `ExhibitionRail`).
 * Time-bucketed views (`TimeSections`) intentionally render per-occurrence so
 * a Saturday workshop and Sunday workshop show on their respective days.
 *
 * Rows without `_parent_start_time` keep their own start/end as a defensive
 * fallback — Q1 (non-recurring) rows pass through unchanged, since they only
 * appear once in the input.
 */
export function dedupExhibitionEvents(events: Event[]): Event[] {
  const byId = new Map<string, Event>();
  for (const e of events) {
    if (byId.has(e.id)) continue;
    if (e._parent_start_time) {
      byId.set(e.id, {
        ...e,
        start_time: e._parent_start_time,
        end_time: e._parent_end_time ?? null,
      });
    } else {
      byId.set(e.id, e);
    }
  }
  return Array.from(byId.values());
}
