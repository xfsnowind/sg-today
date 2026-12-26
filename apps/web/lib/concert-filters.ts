import { isShowAhead, sgtDayOf, type Event } from "@sg-today/types";
import { JUST_ON_SALE_DAYS } from "./concert-badge";

/**
 * The /concerts filter chips (#60, `opening-soon` added by #61).
 *
 * `opening-soon` is listed first because it is the only chip carrying a
 * DEADLINE: miss a release and you cannot attend at all. Its count is thin by
 * nature — 2 of 34 live thekallang pages have a future release, the rest are
 * already on sale — and the count>0 rule hides it on days when nothing is
 * upcoming, so a thin signal self-hides rather than showing an empty grid.
 *
 * `free` is deliberately absent: `is_free` is effectively always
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
export const CONCERT_FILTER_KEYS = ["opening-soon", "on-sale-recent", "has-tickets"] as const;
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

  if (key === "opening-soon") {
    // 🚨 A null `on_sale_at` is NOT "opening soon" — it means no release time
    // was ever read. Every sportshub headliner looked like this before #61, so
    // including nulls would fill the chip with concerts that are probably
    // already on sale: the exact opposite of what it promises.
    //
    // Shares its predicate shape with `concertBadge`'s `opening-soon` branch
    // so a card and the chip that means the same thing cannot contradict —
    // same discipline as `on-sale-recent` sharing JUST_ON_SALE_DAYS.
    if (!e.on_sale_at) return false;
    return new Date(e.on_sale_at).getTime() > now.getTime();
  }

  // on-sale-recent
  if (!e.on_sale_at) return false;
  const sinceRelease = (now.getTime() - new Date(e.on_sale_at).getTime()) / DAY_MS;
  // A future release is not "recently on sale" — tickets are not purchasable
  // yet. Same guard as `concertBadge`.
  if (sinceRelease < 0) return false;
  return sinceRelease <= JUST_ON_SALE_DAYS;
}

/** How many concerts "All" and each chip stand for. */
export type ConcertCounts = Record<ConcertFilterKey | "all", number>;

/** The non-chip axes a chip count must already respect. */
export type ConcertScope = {
  /** Lowercased search term, matched against title and description. */
  search?: string;
  /** Inclusive SGT `YYYY-MM-DD` bounds from `DateRangePicker`. */
  from?: string | null;
  to?: string | null;
};

type ShowTimes = Pick<Event, "start_time" | "end_time">;

/** The SGT day a performance starts on. */
const dayOf = (p: ShowTimes) => sgtDayOf(new Date(p.start_time));

/**
 * A run's row dated at one of its performances: the card, the sort and the
 * calendar export all read `start_time`. The row itself when it already is.
 */
function atPerformance(e: Event, p: ShowTimes): Event {
  if (p.start_time === e.start_time) return e;
  return { ...e, start_time: p.start_time, end_time: p.end_time, _occurrence_date: dayOf(p) };
}

/**
 * The concerts still ahead at `now`, for a page that stays open while its clock
 * moves (and for HTML built before tonight's show). The query dates a run at its
 * next night, so once that night starts the row moves to the one after it, and
 * the nights that started leave `_upcoming_performances`, or a date range would
 * match them (#417). A concert with nothing ahead is dropped.
 */
export function upcomingConcerts(events: Event[], now: Date): Event[] {
  const isAhead = (p: ShowTimes) => isShowAhead(p.start_time, now.getTime());
  return events.flatMap((e) => {
    if (isAhead(e)) return e;
    const ahead = e._upcoming_performances?.filter(isAhead) ?? [];
    if (ahead.length === 0) return [];
    return { ...atPerformance(e, ahead[0]), _upcoming_performances: ahead };
  });
}

/**
 * The concert at its first performance on a day in the range, null when none is.
 * A run's row is dated at its next night, so its later nights are read too.
 */
function atPerformanceInRange(e: Event, { from, to }: ConcertScope): Event | null {
  const match = (e._upcoming_performances ?? [e]).find((p) => {
    const day = dayOf(p);
    return !(from && day < from) && !(to && day > to);
  });
  return match ? atPerformance(e, match) : null;
}

/** Apply every axis EXCEPT the chips. Shared so counts and the grid agree. */
export function applyConcertScope(events: Event[], scope: ConcertScope): Event[] {
  let out = events;
  if (scope.from || scope.to) out = out.flatMap((e) => atPerformanceInRange(e, scope) ?? []);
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
): ConcertCounts {
  const scoped = applyConcertScope(events, scope);
  return {
    all: scoped.length,
    "opening-soon": scoped.filter((e) => matchesConcertFilter(e, "opening-soon", now)).length,
    "on-sale-recent": scoped.filter((e) => matchesConcertFilter(e, "on-sale-recent", now)).length,
    "has-tickets": scoped.filter((e) => matchesConcertFilter(e, "has-tickets", now)).length,
  };
}

/** The counts of lists that share no concert, as one. */
export function addCounts(...lists: ConcertCounts[]): ConcertCounts {
  const total = (key: keyof ConcertCounts) => lists.reduce((sum, counts) => sum + counts[key], 0);
  return {
    all: total("all"),
    "opening-soon": total("opening-soon"),
    "on-sale-recent": total("on-sale-recent"),
    "has-tickets": total("has-tickets"),
  };
}

/**
 * How many concerts of each section the HTML of /concerts does not hold. Every number on
 * the page adds them to the concerts it has, until the browser has read all of them (#881).
 */
export type ConcertsLeftOut = Record<"stadium" | "rest", ConcertCounts>;

export const NO_CONCERTS_LEFT_OUT: ConcertsLeftOut = { stadium: addCounts(), rest: addCounts() };
