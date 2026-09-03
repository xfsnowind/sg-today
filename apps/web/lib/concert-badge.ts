import type { Event } from "@sg-today/types";

export type ConcertBadge = "this-week" | "just-on-sale" | "on-sale" | "sold-out" | null;

const DAY_MS = 86_400_000;
export const THIS_WEEK_DAYS = 7;
/**
 * How recently tickets must have opened to count as "just on sale" (#60).
 *
 * 30, chosen against the real data rather than by feel. Measured 2026-09-03
 * over 90 upcoming SISTIC music events: a 14-day window matched only 5 of them
 * (6%), so the badge — and the matching filter chip — would have been empty on
 * many days, which is the permanently-empty-feature failure mode. 30 days
 * covers 16% (~14 rows), enough to be worth showing while still meaning
 * "recently". 60 days would reach 38%, close enough to "everything is on sale"
 * to stop carrying information. Releases sit a median 80 days out, so this
 * signal is inherently thin — that is a property of the source, not a bug.
 */
export const JUST_ON_SALE_DAYS = 30;

/**
 * Pick one badge for a concert card, first match wins (#60).
 *
 * Ordering is deliberate:
 *
 * - **Sold-out first.** A ticket you cannot buy is the most useful fact, so it
 *   outranks even an imminent show.
 * - **Imminence outranks novelty.** A show three days out is actionable now
 *   (resale, swaps, last-minute plans) while a fresh release three months out
 *   can wait.
 *
 * Sold-out is claimed only when actually OBSERVED. A bare `is_sold_out` is the
 * legacy hardcoded value 13 scrapers write without ever checking, so claiming
 * it would tell users a show is gone when nobody looked. `is_sold_out_known`
 * is what makes the claim honest; SISTIC is currently the only source that
 * reports it.
 *
 * `new Date(str)` here measures the difference between two absolute instants,
 * not a zone conversion, so CLAUDE.md's sgt-time rule does not apply — same
 * shape as `exhibition-time.ts`, `event-utils.ts` and the query layer. Note
 * the unit is a ROLLING 24h day, whereas `exhibition-time.ts`'s (unexported)
 * `daysBetween` snaps to SGT midnight, so the "this week" edge drifts by hours
 * within a day. Acceptable for a badge, and deliberate rather than an
 * oversight of that helper.
 */
export function concertBadge(e: Event, now: Date): ConcertBadge {
  if (e.is_sold_out_known && e.is_sold_out) return "sold-out";

  const daysToShow = (new Date(e.start_time).getTime() - now.getTime()) / DAY_MS;
  // A show already under way is neither "this week" (it is now) nor a sales
  // signal. Without this guard daysToShow goes negative, falls through to the
  // on_sale_at branch, and an in-progress concert renders "just on sale".
  if (daysToShow < 0) return null;
  if (daysToShow <= THIS_WEEK_DAYS) return "this-week";

  if (!e.on_sale_at) return null;
  const sinceRelease = (now.getTime() - new Date(e.on_sale_at).getTime()) / DAY_MS;
  // A release time in the FUTURE means tickets are not purchasable yet, so
  // neither sales badge applies — `sinceRelease` would be negative, which
  // satisfies `<= JUST_ON_SALE_DAYS` and would advertise "just on sale" for a
  // sale that has not opened. That is the worst kind of wrong: the user clicks
  // through to a page that cannot sell them anything.
  //
  // 0% of SISTIC rows look like this (it lists an event only after its sale
  // starts, measured over 108 upcoming events), but #61 brings thekallang,
  // which publishes release ladders BEFORE tickets open. Guarded here rather
  // than left for that issue to trip over. A dedicated "opens in N days" badge
  // is the natural follow-up once that data exists.
  if (sinceRelease < 0) return null;
  return sinceRelease <= JUST_ON_SALE_DAYS ? "just-on-sale" : "on-sale";
}
