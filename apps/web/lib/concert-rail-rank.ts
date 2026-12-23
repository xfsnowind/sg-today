import type { Event } from "@sg-today/types";
import { upcomingConcerts } from "./concert-filters";

/** Cards on the home concert rail. */
export const CONCERT_RAIL_MAX = 8;

/**
 * Rail slots reserved for the headliner source (#60).
 *
 * WHY A QUOTA AND NOT ONE `ORDER BY`. The stadium-scale shows — BTS, Bruno
 * Mars, Jay Chou, Guns N' Roses, The Weeknd — come from sportshub, and measured
 * on 2026-09-03 all 26 of its future music events have `on_sale_at = null`
 * because that source publishes no release time. SISTIC has 189, most with one.
 * So `on_sale_at DESC NULLS LAST` sorts every headliner behind every SISTIC row
 * and the rail fills entirely with SISTIC: the concert section would ship
 * without a single arena show on it.
 *
 * A hard quota rather than blanket headliner priority, so the rail keeps some
 * local programming instead of eight arena shows.
 *
 * NOTE ON WHAT THIS MODEL DOES NOT EXPRESS: urgency. A show three days out gets
 * no rail preference here — the quota only looks at source and, within a group,
 * time or release recency. Imminence is carried by the `⏰ this week` badge
 * (`concertBadge` returns it ahead of the sales badges) and by the `this-week`
 * filter on /concerts. That is a deliberate trade of the quota model, not an
 * oversight.
 */
export const HEADLINER_QUOTA = 5;

/**
 * Soonest show first. Compares instants: `start_time` ends in `+08:00` on a
 * run's row and in `+00:00` on a one-night one, so as strings they misorder.
 */
export function byStartAsc(a: Event, b: Event): number {
  return new Date(a.start_time).getTime() - new Date(b.start_time).getTime();
}

/**
 * Newest release first, unknown releases last.
 *
 * The explicit null handling is required, not cosmetic: every sportshub row has
 * `on_sale_at = null`, and a bare `b - a` on nulls yields NaN. A comparator
 * returning NaN is undefined behaviour and V8's ordering becomes unstable — on
 * the most important group in the rail.
 */
function byOnSaleDesc(a: Event, b: Event): number {
  const av = a.on_sale_at ? new Date(a.on_sale_at).getTime() : null;
  const bv = b.on_sale_at ? new Date(b.on_sale_at).getTime() : null;
  if (av === null && bv === null) return 0;
  if (av === null) return 1;
  if (bv === null) return -1;
  return bv - av;
}

/**
 * Sort each group, then merge under the quota, letting either side backfill the
 * other's unused slots so the rail never renders short while candidates remain.
 *
 * Sorting lives HERE rather than in the caller so the tests can pin it: a
 * "pass me pre-sorted lists" contract is untestable from outside, and fixtures
 * carrying only `id` would pass while the ordering silently regressed.
 */
export function fillRailQuota(headliners: Event[], sistic: Event[], max: number): Event[] {
  const hs = [...headliners].sort(byStartAsc);
  const ss = [...sistic].sort(byOnSaleDesc);
  const h = hs.slice(0, HEADLINER_QUOTA);
  const s = ss.slice(0, Math.max(0, max - h.length));
  const out = [...h, ...s];
  if (out.length < max) {
    // Both sides took their share and the rail is still short: spend the
    // remaining slots on whatever candidates are left, headliners first.
    const rest = [...hs.slice(h.length), ...ss.slice(s.length)];
    out.push(...rest.slice(0, max - out.length));
  }
  return out;
}

/**
 * Headliner ordering: an UPCOMING release leads, then soonest show.
 *
 * 🚨 FOUND ON THE LIVE PAGE, not by a test. Both callers below used to sort
 * headliners purely by show date, justified by a comment saying a null
 * `on_sale_at` means "not captured, never less important". That was true when
 * EVERY sportshub row had a null. #61 changed it: measured 2026-09-06, 20 of
 * 22 future sportshub concerts now carry a real release time, and the one with
 * an UPCOMING release — Bruno Mars, opening 2026-09-11 — has the furthest-out
 * show (2027-04-12), so show-date ordering put it dead LAST of 22.
 *
 * The consequence was that the only concert a user could still act on sat
 * below everything else, and the `Opening soon` filter chip self-hid at count
 * 0 because nothing in view matched it.
 *
 * Only a NOT-YET-OPEN sale jumps the queue — it is the single fact here with a
 * deadline. A past release does not: tickets are already buyable, so the show
 * date is what a browsing user wants. Two upcoming releases order by which
 * opens first.
 */
function byUpcomingReleaseThenStart(now: Date) {
  const opensAt = (e: Event): number | null => {
    if (!e.on_sale_at) return null;
    const t = new Date(e.on_sale_at).getTime();
    return t > now.getTime() ? t : null;
  };
  return (a: Event, b: Event): number => {
    const av = opensAt(a);
    const bv = opensAt(b);
    if (av !== null && bv !== null) return av - bv;
    if (av !== null) return -1;
    if (bv !== null) return 1;
    return byStartAsc(a, b);
  };
}

/** The source whose shows are the stadium-scale headliners (thekallang). */
export const HEADLINER_SOURCE = "sportshub";

/**
 * Ordering for the full /concerts list.
 *
 * `orderBy: "on_sale_at"` alone buries the headliners. Every one of the 19
 * future sportshub/thekallang shows — The Weeknd, Jay Chou, Maroon 5, Stray
 * Kids, BIGBANG, Guns N' Roses — has `on_sale_at = null`, so a release-time
 * sort with nulls last pushes the entire marquee to the back of ~250 rows and
 * the page opens on SISTIC recitals. That is the opposite of what a visitor
 * looking for concerts wants.
 *
 * So headliners lead, soonest first, and the release-ordered remainder
 * follows. This is the same trade `fillRailQuota` makes for the rail, applied
 * to the full list: a null release time means "we have not captured it", never
 * "this is less important".
 *
 * Applied AFTER filters and search so it reorders only what the user is
 * already looking at.
 */
export function rankConcertList(events: Event[], now: Date = new Date()): Event[] {
  const order = byUpcomingReleaseThenStart(now);
  const headliners = events.filter((e) => e.source === HEADLINER_SOURCE).sort(order);
  const rest = events.filter((e) => e.source !== HEADLINER_SOURCE).sort(byOnSaleDesc);
  return [...headliners, ...rest];
}

/**
 * Split the list into the Sports Hub block and everything else.
 *
 * `rankConcertList` already puts Sports Hub shows first, but they sat in ONE
 * grid with no boundary, so a reader could not see where the block ended.
 * Returning two groups lets the page give each its own heading.
 *
 * Ordering inside each group is identical to `rankConcertList`'s — both call
 * `byUpcomingReleaseThenStart` for the stadium block and `byOnSaleDesc` for
 * the rest — so the two functions cannot drift apart. (Until #61 the stadium
 * block sorted on show date alone, because every sportshub row had a null
 * `on_sale_at`; see that comparator for why an upcoming release now leads.)
 *
 * "Stadium" is the whole Sports Hub precinct, not the National Stadium alone:
 * `source` is the only venue signal we have, since every sportshub row has a
 * null `venue` (the upstream `Location` panel exists but is not scraped yet —
 * measured 2026-09-04: National Stadium 10, Indoor Stadium 12, Kallang Wave
 * Mall 3, OCBC Arena 1). Splitting by real venue needs that field first.
 */
export function splitStadiumConcerts(
  events: Event[],
  now: Date = new Date(),
): { stadium: Event[]; rest: Event[] } {
  return {
    stadium: events
      .filter((e) => e.source === HEADLINER_SOURCE)
      .sort(byUpcomingReleaseThenStart(now)),
    rest: events.filter((e) => e.source !== HEADLINER_SOURCE).sort(byOnSaleDesc),
  };
}

/**
 * One row per concert, keeping the SOONEST occurrence (#60).
 *
 * A touring show can be `is_recurring`, and the query layer expands one such
 * event into one row per occurrence — same `id`, different `_occurrence_date`.
 * A three-night run would otherwise eat three rail slots with the same concert.
 *
 * 🚨 NOT `dedupExhibitionEvents`, which does two things: it dedups AND rewrites
 * `start_time` to `_parent_start_time`, the SERIES start. That is right for an
 * exhibition (its lifecycle bucketing needs the campaign window) and wrong
 * here: a concert card shows the NEXT performance, so taking the series start
 * would display the wrong date and sort the rail by the wrong key.
 */
export function dedupConcerts(events: Event[]): Event[] {
  const byId = new Map<string, Event>();
  for (const e of events) {
    const kept = byId.get(e.id);
    // Soonest wins — that is the performance the card is about.
    if (!kept || new Date(e.start_time).getTime() < new Date(kept.start_time).getTime()) {
      byId.set(e.id, e);
    }
  }
  return Array.from(byId.values());
}

/**
 * The concerts the home rail shows, in order: still ahead of `clock`, one row
 * per concert, headliners up to their quota.
 *
 * A null `clock` keeps every row and trusts the query's own `isShowAhead`
 * bound. The rail passes null on its first render, before it has a clock. The
 * home page always does, to keep the same concerts out of the exhibition rail.
 */
export function selectConcertRail(events: Event[], clock: Date | null): Event[] {
  const unique = dedupConcerts(clock ? upcomingConcerts(events, clock) : events);
  return fillRailQuota(
    unique.filter((e) => e.source === HEADLINER_SOURCE),
    unique.filter((e) => e.source !== HEADLINER_SOURCE),
    CONCERT_RAIL_MAX,
  );
}

/**
 * Drop events the concert rail is already showing, so nothing renders twice on
 * one screen (#60).
 *
 * Measured 2026-09-03: 24 future music events satisfy BOTH the concert set and
 * `isAllDayEvent` — 8 sportshub, 16 sistic — because both sources are in
 * `NO_TIME_SOURCES` and their listing pages carry no clock time, so the scraper
 * stores SGT midnight and `isAllDayEvent` reads that as an all-day attraction.
 * BTS, Jay Chou and Maroon 5 are among them: the rail's most prominent cards.
 *
 * Filtered on the CONSUMER rather than by changing `isAllDayEvent`. That
 * function is a MODIFY needing the four-step audit, and its sistic/sportshub
 * branches each encode a real audited failure (G.E.M.'s start=end midnight row,
 * the historical null-end shape) — this is an ADD that disturbs none of it.
 *
 * Keyed on what the rail ACTUALLY shows, not on "is a concert": the rail is
 * capped, so a concert that did not make the cut stays available to the
 * exhibition rail rather than disappearing from the page.
 */
export function excludeFromExhibitionRail(events: Event[], railConcerts: Event[]): Event[] {
  if (railConcerts.length === 0) return events;
  const shown = new Set(railConcerts.map((e) => e.id));
  return events.filter((e) => !shown.has(e.id));
}
