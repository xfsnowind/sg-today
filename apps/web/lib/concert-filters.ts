import type { Event } from "@sg-today/types";
import { JUST_ON_SALE_DAYS } from "./concert-badge";

/**
 * The /concerts filter chips (#60).
 *
 * Only two, and `free` is deliberately absent: `is_free` is effectively always
 * false for a concert, so that chip would sit at count 0 forever. The runtime
 * count>0 rule would hide it, but a reader of the code could not tell that was
 * intentional — not adding it says so plainly.
 *
 * Time is NOT a chip. The two obvious time filters ("this week", "this month")
 * are not mutually exclusive — `this-week ⊂ this-month` — so folding them into
 * a single-select enum makes "this month but not this week" inexpressible, and
 * makes `free + this-week` inexpressible too. Time is an orthogonal second axis
 * carried by `DateRangePicker`.
 */
export const CONCERT_FILTER_KEYS = ["on-sale-recent", "has-tickets"] as const;
export type ConcertFilterKey = (typeof CONCERT_FILTER_KEYS)[number];

const DAY_MS = 86_400_000;

export function parseConcertFilter(raw: string | null): ConcertFilterKey | null {
  return CONCERT_FILTER_KEYS.includes(raw as ConcertFilterKey) ? (raw as ConcertFilterKey) : null;
}

/**
 * Whether `e` survives `key`.
 *
 * 🚨 `has-tickets` is "not confirmed sold out", NOT "confirmed available". The
 * intuitive predicate `is_sold_out_known && !is_sold_out` is true only for
 * sources that actually report availability — today just SISTIC — so clicking
 * the chip would make all 26 sportshub headliners (BTS, Bruno Mars, Jay Chou)
 * disappear. And the chip would not self-hide, because its count would still
 * be ~189. Revisit once every source reports real state.
 *
 * `on-sale-recent` shares `JUST_ON_SALE_DAYS` with the badge rather than
 * carrying its own number: a card reading "just on sale" while the filter that
 * means the same thing excludes it would be indefensible.
 */
export function matchesConcertFilter(e: Event, key: ConcertFilterKey | null, now: Date): boolean {
  if (key === null) return true;

  if (key === "has-tickets") {
    return !(e.is_sold_out_known && e.is_sold_out);
  }

  // on-sale-recent
  if (!e.on_sale_at) return false;
  const sinceRelease = (now.getTime() - new Date(e.on_sale_at).getTime()) / DAY_MS;
  // A future release is not "recently on sale" — tickets are not purchasable
  // yet. Same guard as `concertBadge`.
  if (sinceRelease < 0) return false;
  return sinceRelease <= JUST_ON_SALE_DAYS;
}

/** The non-chip axes a chip count must already respect. */
export type ConcertScope = {
  /** Lowercased search term, matched against title and description. */
  search?: string;
  /** Inclusive `YYYY-MM-DD` bounds from `DateRangePicker`. */
  from?: string | null;
  to?: string | null;
};

/** Apply every axis EXCEPT the chips. Shared so counts and the grid agree. */
export function applyConcertScope(events: Event[], scope: ConcertScope): Event[] {
  let out = events;
  if (scope.from) out = out.filter((e) => e.start_time.slice(0, 10) >= scope.from!);
  if (scope.to) out = out.filter((e) => e.start_time.slice(0, 10) <= scope.to!);
  const q = scope.search?.trim().toLowerCase();
  if (q) {
    out = out.filter(
      (e) => e.title.toLowerCase().includes(q) || (e.description ?? "").toLowerCase().includes(q),
    );
  }
  return out;
}

/**
 * Chip counts, scoped to the OTHER axes.
 *
 * A chip label is a promise about what clicking it yields. Counting the
 * unscoped set breaks that promise the moment a search or a date range is
 * active: typing "BTS" left the strip reading "All · 250 / Just on sale · 32"
 * above a grid of one row, so every number on screen was wrong.
 *
 * Each count therefore answers "how many of what I am ALREADY looking at match
 * this chip" — search and date range applied, chips not. The chip's own axis is
 * excluded on purpose: including it would make the active chip report its own
 * result count and the inactive one report zero, which tells the user nothing
 * about where clicking would take them.
 */
export function concertFilterCounts(
  events: Event[],
  now: Date,
  scope: ConcertScope = {},
): Record<ConcertFilterKey, number> & { all: number } {
  const scoped = applyConcertScope(events, scope);
  return {
    all: scoped.length,
    "on-sale-recent": scoped.filter((e) => matchesConcertFilter(e, "on-sale-recent", now)).length,
    "has-tickets": scoped.filter((e) => matchesConcertFilter(e, "has-tickets", now)).length,
  };
}
