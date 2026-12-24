import type { Event } from "@sg-today/types";
import { isShowAhead } from "@sg-today/types";

/**
 * Every badge, in priority order — the order `concertBadge` resolves them.
 *
 * Exported as a value so the presentation tables below can be proven exhaustive
 * by a test rather than by a type alone: a `Record<ConcertBadgeKey, …>` catches
 * a MISSING entry at compile time, but nothing catches two badges sharing a
 * colour, which is what actually went wrong.
 */
export const CONCERT_BADGES = [
  "sold-out",
  "opening-soon",
  "this-week",
  "just-on-sale",
  "on-sale",
] as const;

export type ConcertBadgeKey = (typeof CONCERT_BADGES)[number];
export type ConcertBadge = ConcertBadgeKey | null;

/**
 * Tailwind tone per badge — SHARED, and that is the whole point.
 *
 * 🚨 This used to be copy-pasted into `ConcertCard` and `EventCard`, and it had
 * already drifted: `on-sale` rendered white-on-grey on the home rail and
 * emerald on /concerts, so one signal had two appearances. Two
 * `Record<ConcertBadge, …>` literals in two files will always drift, because
 * nothing makes them agree — so the table lives beside the logic that produces
 * the badge and both components read it.
 *
 * Colour assignments carry meaning and are not interchangeable:
 *   sold-out      neutral grey  — a dead end, deliberately unexciting
 *   opening-soon  indigo        — the ONLY badge with a deadline, so its own
 *                                 colour; sharing rose or orange would blur it
 *                                 into "imminent" or "just released"
 *   this-week     rose          — imminence
 *   just-on-sale  orange        — the brand accent, for freshness
 *   on-sale       emerald       — tickets are buyable right now, which is a
 *                                 positive, actionable state; green reads that
 *                                 way at a glance where the earlier white chip
 *                                 disappeared into the card. It is by far the
 *                                 most common badge (128 of 162 on /concerts),
 *                                 so it is toned down rather than saturated.
 */
export const BADGE_TONE: Record<ConcertBadgeKey, string> = {
  "sold-out": "bg-[var(--color-text-muted)] text-white",
  "opening-soon": "bg-indigo-600 text-white",
  "this-week": "bg-rose-600 text-white",
  "just-on-sale": "bg-[var(--color-orange)] text-white",
  "on-sale": "bg-emerald-600/90 text-white",
};

/**
 * i18n key per badge, per surface.
 *
 * The KEYS genuinely cannot be shared: `eventCard.openingSoon` already exists
 * and means an EXHIBITION whose gallery run has not started — "Opens {date}",
 * with a required date placeholder — so a concert badge cannot reuse it, and
 * `concertCard.*` is not reachable from `EventCard`'s namespace either.
 *
 * The VALUES must still match, which a convention cannot enforce and a test
 * can: see `concert-badge-presentation.test.ts`.
 */
export const BADGE_KEY = {
  concertCard: {
    "sold-out": "soldOut",
    "opening-soon": "openingSoon",
    "this-week": "thisWeek",
    "just-on-sale": "justOnSale",
    "on-sale": "onSale",
  },
  eventCard: {
    "sold-out": "soldOut",
    "opening-soon": "ticketsOpenSoon",
    "this-week": "thisWeek",
    "just-on-sale": "ticketsJustOnSale",
    "on-sale": "ticketsOnSale",
  },
} as const satisfies Record<string, Record<ConcertBadgeKey, string>>;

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
 * - **A deadline outranks a date (#61).** `opening-soon` beats `this-week`,
 *   which reverses the rule below for this one case. "Starts in 3 days" is
 *   information; "you cannot buy a ticket until Thursday noon" is an ACTION
 *   with an expiry. Miss the release and you cannot attend at all, whereas
 *   knowing a show is imminent costs you nothing. It is the only badge in the
 *   set that carries a deadline.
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
 * shape as `exhibition-time.ts`, `events/classify.ts` and the query layer. Note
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
  // on_sale_at branch, and an in-progress concert renders "just on sale". A
  // show today whose time is unknown is still ahead (#430).
  if (!isShowAhead(e.start_time, now.getTime())) return null;

  // #61 — tickets not purchasable yet. Checked BEFORE `this-week` (see the
  // ordering note above) and with no upper bound on how far out the release
  // is: a release six months away is still the only actionable fact about
  // that concert, and no window could be justified from data we do not have.
  //
  // This branch was unreachable under #60 alone — SISTIC lists an event only
  // after its sale opens, so 0 of 108 measured rows had a future release
  // time. thekallang publishes ladders before tickets open, which is what
  // makes the badge possible.
  if (e.on_sale_at && new Date(e.on_sale_at).getTime() > now.getTime()) {
    return "opening-soon";
  }

  if (daysToShow <= THIS_WEEK_DAYS) return "this-week";

  if (!e.on_sale_at) return null;
  const sinceRelease = (now.getTime() - new Date(e.on_sale_at).getTime()) / DAY_MS;
  // Defence in depth. The `opening-soon` branch above now claims every future
  // release, so this is unreachable in practice — but a negative
  // `sinceRelease` satisfies `<= JUST_ON_SALE_DAYS` and would advertise "just
  // on sale" for a sale that has not opened, which is the worst kind of wrong:
  // the user clicks through to a page that cannot sell them anything. Cheap
  // enough to keep as a floor under any future reordering.
  if (sinceRelease < 0) return null;
  return sinceRelease <= JUST_ON_SALE_DAYS ? "just-on-sale" : "on-sale";
}
