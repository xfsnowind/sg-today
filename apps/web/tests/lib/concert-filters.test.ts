/**
 * The /concerts filter predicates (#60 Task 7).
 *
 * Both of these had an intuitive form that would have shipped a broken filter,
 * so each test names the wrong version it rules out.
 */
import { describe, it, expect } from "vitest";
import type { Event } from "@sg-today/types";
import {
  CONCERT_FILTER_KEYS,
  applyConcertScope,
  matchesConcertFilter,
  concertFilterCounts,
  upcomingConcerts,
} from "@/lib/concert-filters";
import { concertBadge, JUST_ON_SALE_DAYS } from "@/lib/concert-badge";

const NOW = new Date("2026-09-03T12:00:00Z");
const DAY = 86_400_000;

function ev(over: Partial<Event>): Event {
  return {
    id: "c1",
    title: "Concert",
    start_time: "2026-12-01T12:00:00Z",
    end_time: null,
    category: ["music"],
    is_free: false,
    is_sold_out: false,
    is_sold_out_known: false,
    on_sale_at: null,
    source: "sistic",
    ...over,
  } as Event;
}

describe("CONCERT_FILTER_KEYS", () => {
  // `free` is deliberately absent. `is_free` is effectively always false for a
  // concert, so the chip would sit at count 0 forever. It would be hidden at
  // runtime by the count>0 rule, but a reader of the code could not tell that
  // was intentional — not adding it says so plainly.
  it("offers only the filters that carry information", () => {
    // `opening-soon` first: an upcoming release is the only chip with a
    // deadline, so it is the one a user would act on today (#61).
    expect([...CONCERT_FILTER_KEYS]).toEqual(["opening-soon", "on-sale-recent", "has-tickets"]);
  });
});

describe("matchesConcertFilter — has-tickets", () => {
  // 🚨 The intuitive predicate `is_sold_out_known && !is_sold_out` is true ONLY
  // for sources that report availability — today just SISTIC. Clicking the
  // chip would make all 26 sportshub headliners (BTS, Bruno Mars, Jay Chou)
  // vanish, and the chip would not self-hide because its count is still ~189.
  it("keeps an event no source has checked", () => {
    expect(matchesConcertFilter(ev({ is_sold_out_known: false }), "has-tickets", NOW)).toBe(true);
  });

  it("keeps an event confirmed available", () => {
    expect(
      matchesConcertFilter(ev({ is_sold_out_known: true, is_sold_out: false }), "has-tickets", NOW),
    ).toBe(true);
  });

  it("drops only an event confirmed sold out", () => {
    expect(
      matchesConcertFilter(ev({ is_sold_out_known: true, is_sold_out: true }), "has-tickets", NOW),
    ).toBe(false);
  });

  // A hardcoded `is_sold_out: true` with nothing observed is the legacy shape
  // 13 scrapers write; it must not be believed.
  it("ignores an unobserved sold-out flag", () => {
    expect(
      matchesConcertFilter(ev({ is_sold_out_known: false, is_sold_out: true }), "has-tickets", NOW),
    ).toBe(true);
  });
});

describe("matchesConcertFilter — on-sale-recent", () => {
  it("keeps a release inside the window", () => {
    const recent = new Date(NOW.getTime() - 5 * DAY).toISOString();
    expect(matchesConcertFilter(ev({ on_sale_at: recent }), "on-sale-recent", NOW)).toBe(true);
  });

  it("drops a release older than the window", () => {
    const old = new Date(NOW.getTime() - (JUST_ON_SALE_DAYS + 1) * DAY).toISOString();
    expect(matchesConcertFilter(ev({ on_sale_at: old }), "on-sale-recent", NOW)).toBe(false);
  });

  // The window has to match the badge exactly, or a card can read "just on
  // sale" while the filter that means the same thing excludes it.
  it("uses the same window as the badge", () => {
    const edge = new Date(NOW.getTime() - JUST_ON_SALE_DAYS * DAY).toISOString();
    expect(matchesConcertFilter(ev({ on_sale_at: edge }), "on-sale-recent", NOW)).toBe(true);
  });

  it("drops an event with no release time", () => {
    expect(matchesConcertFilter(ev({ on_sale_at: null }), "on-sale-recent", NOW)).toBe(false);
  });

  // A future release is not "recently on sale" — tickets are not purchasable
  // yet. Same guard as the badge.
  it("drops a release that has not happened yet", () => {
    const future = new Date(NOW.getTime() + 5 * DAY).toISOString();
    expect(matchesConcertFilter(ev({ on_sale_at: future }), "on-sale-recent", NOW)).toBe(false);
  });
});

/**
 * `opening-soon` — the chip #61 exists to make possible.
 *
 * ⚠️ ITS COUNT IS THIN BY NATURE, and that is a property of the source. Only
 * 2 of 34 live thekallang pages carry a FUTURE release (BIGBANG, Bruno Mars);
 * the rest are already on sale, which is the normal steady state rather than
 * missing data. The count>0 rule hides the chip on days when nothing is
 * upcoming, so a thin signal self-hides instead of showing an empty grid.
 */
describe("matchesConcertFilter — opening-soon", () => {
  const inDays = (n: number) => new Date(NOW.getTime() + n * DAY).toISOString();

  it("keeps a concert whose tickets have not opened", () => {
    expect(matchesConcertFilter(ev({ on_sale_at: inDays(5) }), "opening-soon", NOW)).toBe(true);
  });

  it("drops one already on sale", () => {
    expect(matchesConcertFilter(ev({ on_sale_at: inDays(-5) }), "opening-soon", NOW)).toBe(false);
  });

  it("drops one with no release time captured", () => {
    // 🚨 NOT the same as "opening soon". A null means we never read a release
    // time — every sportshub headliner looked like this before #61 — so
    // including nulls would fill the chip with concerts that are probably
    // already on sale, i.e. the exact opposite of what it promises.
    expect(matchesConcertFilter(ev({ on_sale_at: null }), "opening-soon", NOW)).toBe(false);
  });

  it("agrees with the badge, so a card and the chip cannot contradict", () => {
    // A card reading "opens soon" while the filter meaning the same thing
    // excludes it would be indefensible — same discipline as on-sale-recent
    // sharing JUST_ON_SALE_DAYS with the badge.
    const e = ev({ on_sale_at: inDays(5) });
    expect(concertBadge(e, NOW)).toBe("opening-soon");
    expect(matchesConcertFilter(e, "opening-soon", NOW)).toBe(true);
  });
});

describe("matchesConcertFilter — no filter", () => {
  it("keeps everything when nothing is selected", () => {
    expect(matchesConcertFilter(ev({}), null, NOW)).toBe(true);
  });
});

describe("concertFilterCounts — chips must reflect search and date range", () => {
  // The bug: counts came from the unscoped list, so typing "BTS" left the
  // strip reading "All · 250 / Just on sale · 32" above a grid of one row.
  // A chip label is a promise about what clicking it yields.
  const NOW = new Date("2026-09-03T12:00:00+08:00");
  const DAY = 86_400_000;
  const recent = new Date(NOW.getTime() - 3 * DAY).toISOString();
  const old = new Date(NOW.getTime() - 200 * DAY).toISOString();

  const ev = (over: Partial<Event>): Event =>
    ({
      title: "Concert",
      description: null,
      start_time: "2026-10-15T20:00:00+08:00",
      on_sale_at: null,
      is_sold_out: false,
      is_sold_out_known: false,
      ...over,
    }) as unknown as Event;

  const pool = [
    ev({ title: "BTS World Tour", on_sale_at: recent }),
    ev({ title: "Jay Chou Carnival", on_sale_at: old }),
    ev({ title: "Opera 101", on_sale_at: recent, is_sold_out: true, is_sold_out_known: true }),
    ev({ title: "Recital", start_time: "2027-01-20T20:00:00+08:00", on_sale_at: old }),
  ];

  it("counts the whole pool when no scope is active", () => {
    const c = concertFilterCounts(pool, NOW);
    expect(c.all).toBe(4);
    expect(c["on-sale-recent"]).toBe(2); // BTS + Opera
    expect(c["has-tickets"]).toBe(3); // all but the observed sold-out Opera
  });

  it("narrows every count to the search term", () => {
    const c = concertFilterCounts(pool, NOW, { search: "bts" });
    expect(c.all).toBe(1);
    expect(c["on-sale-recent"]).toBe(1);
    expect(c["has-tickets"]).toBe(1);
  });

  it("reports zero for a chip whose matches the search excluded", () => {
    // "Jay" is on sale but not RECENTLY, so the on-sale chip must read 0 —
    // and a 0-count chip self-hides, which is the correct affordance.
    const c = concertFilterCounts(pool, NOW, { search: "jay" });
    expect(c.all).toBe(1);
    expect(c["on-sale-recent"]).toBe(0);
    expect(c["has-tickets"]).toBe(1);
  });

  it("narrows every count to the date range", () => {
    const c = concertFilterCounts(pool, NOW, { from: "2027-01-01", to: "2027-12-31" });
    expect(c.all).toBe(1); // only the 2027 recital
    expect(c["on-sale-recent"]).toBe(0);
    expect(c["has-tickets"]).toBe(1);
  });

  it("stacks search and date range", () => {
    const c = concertFilterCounts(pool, NOW, {
      search: "recital",
      from: "2027-01-01",
      to: "2027-12-31",
    });
    expect(c.all).toBe(1);
  });

  it("matches the description, not just the title", () => {
    const withDesc = [ev({ title: "Untitled", description: "A BTS tribute night" })];
    expect(concertFilterCounts(withDesc, NOW, { search: "bts" }).all).toBe(1);
  });

  it("treats a whitespace-only search as no search", () => {
    expect(concertFilterCounts(pool, NOW, { search: "   " }).all).toBe(4);
  });

  it("is case-insensitive", () => {
    expect(concertFilterCounts(pool, NOW, { search: "BTS" }).all).toBe(
      concertFilterCounts(pool, NOW, { search: "bts" }).all,
    );
  });
});

describe("applyConcertScope — the date range compares SGT days", () => {
  // Supabase returns timestamptz in UTC, and SGT is UTC+8, so an SGT start
  // between 00:00 and 07:59 still reads as the previous day in the UTC digits.
  // Reading the day off `start_time.slice(0, 10)` dropped a show on the `from`
  // day and kept one from the day after `to`. sportshub and sistic store SGT
  // midnight when the listing gives no time, so it hits headliners.
  const at = (id: string, start_time: string): Event =>
    ({ id, title: "Concert", description: null, start_time }) as unknown as Event;

  const ids = (events: Event[]) => events.map((e) => e.id);

  it("keeps a concert at SGT midnight on the `from` day", () => {
    const sgtMidnight24May = at("gem", "2026-05-23T16:00:00+00:00");
    expect(ids(applyConcertScope([sgtMidnight24May], { from: "2026-05-24" }))).toEqual(["gem"]);
  });

  it("keeps a 07:30 SGT concert inside a one-day range on its SGT day", () => {
    const early24May = at("early", "2026-05-23T23:30:00+00:00");
    expect(ids(applyConcertScope([early24May], { from: "2026-05-24", to: "2026-05-24" }))).toEqual([
      "early",
    ]);
  });

  it("drops a concert at SGT midnight on the day after `to`", () => {
    const sgtMidnight25May = at("late", "2026-05-24T16:00:00+00:00");
    expect(ids(applyConcertScope([sgtMidnight25May], { to: "2026-05-24" }))).toEqual([]);
  });

  it("keeps a 23:59 SGT concert on the `to` day", () => {
    const lastMinute24May = at("night", "2026-05-24T15:59:00+00:00");
    expect(ids(applyConcertScope([lastMinute24May], { to: "2026-05-24" }))).toEqual(["night"]);
  });
});

describe("applyConcertScope — a run matches on any night still ahead (#417)", () => {
  // Bruno Mars plays 13, 14, 17 and 18 April. The row is dated 13 April, so a
  // filter that read `start_time` alone lost him on 17-18 April.
  const nights = ["13", "14", "17", "18"].map((d) => ({
    start_time: `2027-04-${d}T20:00:00+08:00`,
    end_time: `2027-04-${d}T22:30:00+08:00`,
  }));
  const run = ev({ id: "run", is_recurring: true, ...nights[0], _upcoming_performances: nights });
  const times = (scope: Parameters<typeof applyConcertScope>[1]) =>
    applyConcertScope([run], scope).map((e) => [e.start_time, e.end_time]);

  it.each([
    ["2027-04-17", "2027-04-18", 2],
    ["2027-04-18", null, 3],
    ["2027-04-14", "2027-04-17", 1],
    [null, "2027-04-18", 0],
  ])("from %s to %s lists it at its first night in the range", (from, to, i) => {
    expect(times({ from, to })).toEqual([[nights[i].start_time, nights[i].end_time]]);
  });

  it.each([
    ["2027-04-15", "2027-04-16"],
    ["2027-04-19", null],
    [null, "2027-04-12"],
  ])("from %s to %s leaves it out: no night falls inside", (from, to) => {
    expect(times({ from, to })).toEqual([]);
  });

  it("counts it on the chips for a range that holds a later night", () => {
    const counts = concertFilterCounts([run], NOW, { from: "2027-04-17", to: "2027-04-18" });
    expect(counts).toMatchObject({ all: 1, "has-tickets": 1 });
  });

  it("returns the row itself when the range is open or holds its own night", () => {
    // Same object, so a memoised card does not re-render.
    expect(applyConcertScope([run], {})[0]).toBe(run);
    expect(applyConcertScope([run], { from: "2027-04-01" })[0]).toBe(run);
  });
});

describe("upcomingConcerts — a page left open past a night's start (#417)", () => {
  // The query lists a run at its next night. The page's clock moves on without
  // a refetch, so the row has to move with it.
  const nights = ["16", "17", "18"].map((d) => ({
    start_time: `2027-01-${d}T19:30:00+08:00`,
    end_time: `2027-01-${d}T21:30:00+08:00`,
  }));
  const run = ev({ id: "run", is_recurring: true, ...nights[0], _upcoming_performances: nights });
  const single = ev({ id: "single", start_time: "2027-01-16T11:30:00+00:00" });
  const at = (sgt: string) => new Date(`2027-01-${sgt}+08:00`);

  it("returns the rows themselves while none has started", () => {
    // Same objects, so a memoised card does not re-render on a tick.
    const out = upcomingConcerts([run, single], at("16T19:29:59"));
    expect(out[0]).toBe(run);
    expect(out[1]).toBe(single);
  });

  it.each([
    ["16T19:30:00", 1],
    ["17T12:00:00", 1],
    ["17T19:35:00", 2],
  ])("at %s dates the run at its next night and drops the one-night show", (clock, i) => {
    const out = upcomingConcerts([run, single], at(clock));
    expect(out).toEqual([
      expect.objectContaining({ id: "run", ...nights[i], _occurrence_date: `2027-01-${16 + i}` }),
    ]);
  });

  it("drops the run once its last night has started", () => {
    expect(upcomingConcerts([run], at("18T19:30:00"))).toEqual([]);
  });

  it("keeps a show whose time is unknown until its day is over (#430)", () => {
    // SGT midnight, the way a source that names only the day is stored.
    const dayOnly = ev({ id: "day-only", start_time: "2027-01-15T16:00:00+00:00" });
    expect(upcomingConcerts([dayOnly], at("16T23:59:59"))).toEqual([dayOnly]);
    expect(upcomingConcerts([dayOnly], at("17T00:00:00"))).toEqual([]);
  });

  it("leaves a date range the nights ahead, and not the one that started", () => {
    const later = upcomingConcerts([run], at("16T20:00:00"));
    const days = (from: string, to: string) =>
      applyConcertScope(later, { from, to }).map((e) => e.start_time);
    expect(days("2027-01-16", "2027-01-16")).toEqual([]);
    expect(days("2027-01-16", "2027-01-17")).toEqual([nights[1].start_time]);
    expect(days("2027-01-18", "2027-01-18")).toEqual([nights[2].start_time]);
  });
});
