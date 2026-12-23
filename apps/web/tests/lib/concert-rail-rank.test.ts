/**
 * The home-page concert rail's source quota (#60).
 *
 * Why a quota rather than one SQL `ORDER BY`. The stadium-scale headliners
 * (BTS, Bruno Mars, Jay Chou, Guns N' Roses, The Weeknd) come from sportshub —
 * measured 2026-09-03: 26 future music events there, and EVERY ONE has
 * `on_sale_at = null` because that source publishes no release time. SISTIC has
 * 189, most with a release time. So `on_sale_at DESC NULLS LAST` sorts all 26
 * headliners behind all 189 SISTIC rows and the rail fills entirely with
 * SISTIC — the feature would ship without a single arena show on it.
 *
 * A hard quota rather than blanket sportshub priority, so the rail keeps some
 * local programming instead of eight arena shows.
 */
import { describe, it, expect } from "vitest";
import type { Event } from "@sg-today/types";
import {
  CONCERT_RAIL_MAX,
  dedupConcerts,
  excludeFromExhibitionRail,
  fillRailQuota,
  HEADLINER_QUOTA,
  rankConcertList,
  selectConcertRail,
  splitStadiumConcerts,
} from "@/lib/concert-rail-rank";

const ev = (id: string) => ({ id, start_time: "2026-12-01T12:00:00Z", on_sale_at: null }) as never;
const many = (n: number, p: string) => Array.from({ length: n }, (_, i) => ev(`${p}${i}`));

describe("fillRailQuota", () => {
  it("splits the rail 5 headliner / 3 sistic", () => {
    const out = fillRailQuota(many(26, "k"), many(189, "s"), 8);
    expect(out).toHaveLength(8);
    expect(out.filter((e) => e.id.startsWith("k"))).toHaveLength(HEADLINER_QUOTA);
    expect(out.filter((e) => e.id.startsWith("s"))).toHaveLength(3);
  });

  it("lets sistic backfill when headliners are short", () => {
    const out = fillRailQuota(many(2, "k"), many(189, "s"), 8);
    expect(out).toHaveLength(8);
    expect(out.filter((e) => e.id.startsWith("k"))).toHaveLength(2);
  });

  it("lets headliners overflow their quota when sistic is empty", () => {
    const out = fillRailQuota(many(26, "k"), [], 8);
    expect(out).toHaveLength(8);
  });

  it("returns what exists when both are short", () => {
    expect(fillRailQuota(many(2, "k"), many(1, "s"), 8)).toHaveLength(3);
  });

  it("returns empty for no input", () => {
    expect(fillRailQuota([], [], 8)).toHaveLength(0);
  });

  it("keeps headliners ahead of sistic", () => {
    const out = fillRailQuota(many(5, "k"), many(5, "s"), 8);
    expect(out.slice(0, 5).every((e) => e.id.startsWith("k"))).toBe(true);
  });

  it("fills from sistic alone when there are no headliners", () => {
    expect(fillRailQuota([], many(3, "s"), 8)).toHaveLength(3);
  });

  it("overflows the quota by one when sistic has a single row", () => {
    const out = fillRailQuota(many(6, "k"), many(1, "s"), 8);
    expect(out).toHaveLength(7);
    expect(out.filter((e) => e.id.startsWith("k"))).toHaveLength(6);
  });

  // 🚨 Every assertion above checks only LENGTH and SOURCE — they would all
  // pass with the intra-group ordering missing entirely. These two pin it.
  it("orders headliners by soonest show", () => {
    const out = fillRailQuota(
      [
        { id: "k-late", start_time: "2027-04-13T12:00:00Z", on_sale_at: null },
        { id: "k-soon", start_time: "2026-10-17T12:00:00Z", on_sale_at: null },
      ] as never,
      [],
      8,
    );
    expect(out.map((e) => e.id)).toEqual(["k-soon", "k-late"]);
  });

  it("orders sistic by newest release, nulls last", () => {
    const out = fillRailQuota(
      [],
      [
        { id: "s-old", start_time: "2026-12-01T12:00:00Z", on_sale_at: "2026-05-01T00:00:00Z" },
        { id: "s-null", start_time: "2026-12-01T12:00:00Z", on_sale_at: null },
        { id: "s-new", start_time: "2026-12-01T12:00:00Z", on_sale_at: "2026-08-28T00:00:00Z" },
      ] as never,
      8,
    );
    expect(out.map((e) => e.id)).toEqual(["s-new", "s-old", "s-null"]);
  });

  // A comparator that returns NaN is undefined behaviour and V8's sort order
  // becomes unstable. Every sportshub row has on_sale_at = null, so a bare
  // `b - a` would hit this on the most important group in the rail.
  it("does not go unstable when every release time is null", () => {
    const out = fillRailQuota([], [ev("s-a"), ev("s-b"), ev("s-c")] as never, 8);
    expect(out.map((e) => e.id)).toEqual(["s-a", "s-b", "s-c"]);
  });

  it("never emits the same event twice", () => {
    const out = fillRailQuota(many(6, "k"), many(6, "s"), 8);
    expect(new Set(out.map((e) => e.id)).size).toBe(out.length);
  });
});

describe("dedupConcerts", () => {
  // A touring show can be `is_recurring`, and the query layer expands one
  // recurring event into one row PER OCCURRENCE (same id, different
  // `_occurrence_date`). A three-night run would otherwise eat three rail
  // slots with the same concert.
  it("collapses occurrence-expanded rows to one per event", () => {
    const out = dedupConcerts([
      { id: "tour", start_time: "2026-12-01T12:00:00Z", _occurrence_date: "2026-12-01" },
      { id: "tour", start_time: "2026-12-02T12:00:00Z", _occurrence_date: "2026-12-02" },
      { id: "tour", start_time: "2026-12-03T12:00:00Z", _occurrence_date: "2026-12-03" },
    ] as never);

    expect(out).toHaveLength(1);
  });

  // 🚨 The reason this is not `dedupExhibitionEvents`. That helper rewrites
  // start_time to `_parent_start_time` — the SERIES start — which is right for
  // an exhibition's lifecycle bucketing and wrong here: a concert card shows
  // the NEXT performance, so rewriting it to the series start would both
  // display the wrong date and sort the rail incorrectly.
  it("keeps the soonest occurrence rather than the series start", () => {
    const out = dedupConcerts([
      {
        id: "tour",
        start_time: "2026-12-02T12:00:00Z",
        _parent_start_time: "2026-06-01T12:00:00Z",
        _occurrence_date: "2026-12-02",
      },
      {
        id: "tour",
        start_time: "2026-12-01T12:00:00Z",
        _parent_start_time: "2026-06-01T12:00:00Z",
        _occurrence_date: "2026-12-01",
      },
    ] as never);

    expect(out).toHaveLength(1);
    expect(out[0].start_time).toBe("2026-12-01T12:00:00Z");
  });

  it("leaves distinct events alone", () => {
    const out = dedupConcerts([
      { id: "a", start_time: "2026-12-01T12:00:00Z" },
      { id: "b", start_time: "2026-12-02T12:00:00Z" },
    ] as never);

    expect(out.map((e) => e.id)).toEqual(["a", "b"]);
  });

  it("survives an empty list", () => {
    expect(dedupConcerts([])).toEqual([]);
  });
});

describe("selectConcertRail", () => {
  const show = (id: string, source: string, start_time: string) =>
    ({ id, source, start_time, on_sale_at: null }) as unknown as Event;
  const started = show("started", "sportshub", "2026-12-01T12:00:00Z");
  const arena = show("arena", "sportshub", "2026-12-20T12:00:00Z");
  const recital = show("recital", "sistic", "2026-12-05T12:00:00Z");
  const ids = (events: Event[]) => events.map((e) => e.id);

  it("drops shows that started, then leads with the headliners", () => {
    const now = new Date("2026-12-02T00:00:00Z");
    expect(ids(selectConcertRail([recital, started, arena], now))).toEqual(["arena", "recital"]);
  });

  it("keeps every row without a clock", () => {
    expect(ids(selectConcertRail([recital, started, arena], null))).toEqual([
      "started",
      "arena",
      "recital",
    ]);
  });

  it("gives a run one slot and stops at the rail's cap", () => {
    const run = ["2026-12-21", "2026-12-20", "2026-12-22"].map((day) =>
      show("run", "sportshub", `${day}T12:00:00Z`),
    );
    const recitals = Array.from({ length: 9 }, (_, i) =>
      show(`r${i}`, "sistic", "2026-12-05T12:00:00Z"),
    );
    const rail = selectConcertRail([...run, ...recitals], null);
    expect(rail).toHaveLength(CONCERT_RAIL_MAX);
    expect(rail[0]).toBe(run[1]);
    expect(ids(rail).filter((id) => id === "run")).toHaveLength(1);
  });
});

describe("excludeFromExhibitionRail", () => {
  // 🚨 Measured 2026-09-03: 24 future music events satisfy BOTH the concert set
  // and `isAllDayEvent` — 8 sportshub, 16 sistic — and BTS, Jay Chou and
  // Maroon 5 are among them. Those are the most prominent cards in the rail,
  // and without this they render twice on one screen.
  //
  // Excluded HERE rather than by changing `isAllDayEvent`: that function is a
  // MODIFY needing the four-step audit, and its sistic/sportshub branches each
  // encode a real audited failure (G.E.M.'s start=end midnight row, the
  // null-end historical shape). Filtering the consumer is an ADD.
  it("removes events the concert rail is already showing", () => {
    const concerts = [{ id: "bts" }, { id: "jay" }] as never;
    const all = [{ id: "bts" }, { id: "jay" }, { id: "museum" }] as never;

    expect(excludeFromExhibitionRail(all, concerts).map((e) => e.id)).toEqual(["museum"]);
  });

  it("leaves everything alone when the concert rail is empty", () => {
    const all = [{ id: "a" }, { id: "b" }] as never;
    expect(excludeFromExhibitionRail(all, [])).toHaveLength(2);
  });

  // The concert rail is capped, so an event that is a concert but did NOT make
  // the rail must stay available to the exhibition rail rather than vanishing
  // from the page entirely.
  it("keeps a concert that did not make the rail", () => {
    const concerts = [{ id: "on-rail" }] as never;
    const all = [{ id: "on-rail" }, { id: "off-rail-concert" }] as never;

    expect(excludeFromExhibitionRail(all, concerts).map((e) => e.id)).toEqual(["off-rail-concert"]);
  });
});

describe("rankConcertList — headliners must not be buried by a null release time", () => {
  // The bug: all 19 future thekallang/sportshub shows have on_sale_at = null,
  // so ordering the full list by release time put every stadium headliner
  // behind ~250 SISTIC rows and /concerts opened on classical recitals.
  const headliner = (id: string, start: string) =>
    ({ id, source: "sportshub", start_time: start, on_sale_at: null }) as unknown as Event;
  const sistic = (id: string, start: string, onSale: string | null) =>
    ({ id, source: "sistic", start_time: start, on_sale_at: onSale }) as unknown as Event;

  it("puts headliners first even though their release time is unknown", () => {
    const out = rankConcertList([
      sistic("s1", "2026-10-01T20:00:00+08:00", "2026-09-01T10:00:00Z"),
      headliner("h1", "2026-11-01T20:00:00+08:00"),
      sistic("s2", "2026-10-02T20:00:00+08:00", "2026-08-01T10:00:00Z"),
    ]);
    expect(out.map((e) => e.id)).toEqual(["h1", "s1", "s2"]);
  });

  it("orders headliners by soonest show, not by id or input order", () => {
    const out = rankConcertList([
      headliner("late", "2027-03-01T20:00:00+08:00"),
      headliner("soon", "2026-09-11T20:00:00+08:00"),
      headliner("mid", "2026-11-25T20:00:00+08:00"),
    ]);
    expect(out.map((e) => e.id)).toEqual(["soon", "mid", "late"]);
  });

  it("keeps newest-release-first among the remainder, unknowns last", () => {
    const out = rankConcertList([
      sistic("old", "2026-10-01T20:00:00+08:00", "2026-07-01T10:00:00Z"),
      sistic("unknown", "2026-10-01T20:00:00+08:00", null),
      sistic("new", "2026-10-01T20:00:00+08:00", "2026-09-01T10:00:00Z"),
    ]);
    expect(out.map((e) => e.id)).toEqual(["new", "old", "unknown"]);
  });

  it("does not drop or duplicate any row", () => {
    const input = [
      headliner("h1", "2026-11-01T20:00:00+08:00"),
      sistic("s1", "2026-10-01T20:00:00+08:00", "2026-09-01T10:00:00Z"),
      sistic("s2", "2026-10-02T20:00:00+08:00", null),
    ];
    const out = rankConcertList(input);
    expect(out).toHaveLength(3);
    expect(new Set(out.map((e) => e.id))).toEqual(new Set(["h1", "s1", "s2"]));
  });

  it("returns an empty list unchanged", () => {
    expect(rankConcertList([])).toEqual([]);
  });
});

describe("splitStadiumConcerts — Sports Hub gets its own section", () => {
  // The full-list ordering already put sportshub first, but the cards sat in
  // ONE grid with no boundary, so a reader could not tell where the Sports Hub
  // block ended. This splits the list into two labelled groups instead.
  const kallang = (id: string, start: string) =>
    ({ id, source: "sportshub", start_time: start, on_sale_at: null }) as unknown as Event;
  const other = (id: string, start: string, onSale: string | null) =>
    ({ id, source: "sistic", start_time: start, on_sale_at: onSale }) as unknown as Event;

  it("separates Sports Hub shows from everything else", () => {
    const { stadium, rest } = splitStadiumConcerts([
      other("s1", "2026-10-01T20:00:00+08:00", "2026-09-01T10:00:00Z"),
      kallang("k1", "2026-11-01T20:00:00+08:00"),
      other("s2", "2026-10-02T20:00:00+08:00", null),
      kallang("k2", "2026-09-20T20:00:00+08:00"),
    ]);
    expect(stadium.map((e) => e.id)).toEqual(["k2", "k1"]); // soonest first
    expect(rest.map((e) => e.id)).toEqual(["s1", "s2"]); // newest release first
  });

  it("returns an empty stadium group when no Sports Hub show is present", () => {
    const { stadium, rest } = splitStadiumConcerts([
      other("s1", "2026-10-01T20:00:00+08:00", null),
    ]);
    expect(stadium).toEqual([]);
    expect(rest.map((e) => e.id)).toEqual(["s1"]);
  });

  it("returns an empty rest group when every show is at the Sports Hub", () => {
    const { stadium, rest } = splitStadiumConcerts([kallang("k1", "2026-09-20T20:00:00+08:00")]);
    expect(stadium.map((e) => e.id)).toEqual(["k1"]);
    expect(rest).toEqual([]);
  });

  it("never drops or duplicates a row", () => {
    const input = [
      kallang("k1", "2026-11-01T20:00:00+08:00"),
      other("s1", "2026-10-01T20:00:00+08:00", null),
      kallang("k2", "2026-09-20T20:00:00+08:00"),
    ];
    const { stadium, rest } = splitStadiumConcerts(input);
    expect(stadium.length + rest.length).toBe(3);
    expect(new Set([...stadium, ...rest].map((e) => e.id))).toEqual(new Set(["k1", "s1", "k2"]));
  });

  it("handles an empty list", () => {
    expect(splitStadiumConcerts([])).toEqual({ stadium: [], rest: [] });
  });
});

/**
 * An UPCOMING release leads the stadium block (#61 follow-up).
 *
 * 🚨 FOUND BY LOOKING AT THE LIVE PAGE, not by a test. Both `rankConcertList`
 * and `splitStadiumConcerts` sorted headliners purely by `byStartAsc`, with a
 * comment explaining that a null `on_sale_at` means "not captured, never less
 * important". That was correct when EVERY sportshub row had a null. #61 changed
 * it: measured on 2026-09-06, 20 of 22 future sportshub concerts now carry a
 * real release time, and the ONE with an UPCOMING release — Bruno Mars,
 * 2026-09-11 — has the furthest-out show date (2027-04-12), so start-time
 * ordering put it dead LAST of 22.
 *
 * The result was that the only concert a user could still act on was the one
 * row they had to scroll past everything to reach, and the `Opening soon`
 * filter chip self-hid at count 0 because nothing in view matched.
 *
 * Show date remains the ordering for everything else — it is what a browsing
 * user wants. Only a not-yet-open sale jumps the queue, because it is the one
 * fact with a deadline.
 */
describe("upcoming release leads the stadium block", () => {
  const NOW = new Date("2026-09-06T12:00:00Z");
  const ev = (over: Partial<Event>): Event =>
    ({
      id: over.id ?? "x",
      title: over.title ?? "Show",
      source: "sportshub",
      category: ["music"],
      on_sale_at: null,
      ...over,
    }) as Event;

  const soonShow = ev({ id: "soon", start_time: "2026-10-02T12:00:00Z" });
  const farShowUpcomingRelease = ev({
    id: "far",
    start_time: "2027-04-12T12:00:00Z",
    on_sale_at: "2026-09-11T04:00:00Z", // future relative to NOW
  });

  it("puts a not-yet-open sale first even when its show is furthest out", () => {
    const { stadium } = splitStadiumConcerts([soonShow, farShowUpcomingRelease], NOW);
    expect(stadium[0].id).toBe("far");
    expect(stadium[1].id).toBe("soon");
  });

  it("keeps show-date order among rows with no upcoming release", () => {
    // A PAST release must not jump the queue — tickets are already buyable, so
    // there is no deadline and the show date is what matters.
    const pastRelease = ev({
      id: "past",
      start_time: "2027-05-01T12:00:00Z",
      on_sale_at: "2026-01-01T04:00:00Z",
    });
    const { stadium } = splitStadiumConcerts([pastRelease, soonShow], NOW);
    expect(stadium.map((e) => e.id)).toEqual(["soon", "past"]);
  });

  it("applies the same ordering in rankConcertList, so the two cannot drift", () => {
    const ranked = rankConcertList([soonShow, farShowUpcomingRelease], NOW);
    expect(ranked[0].id).toBe("far");
  });

  it("orders two upcoming releases by which opens first", () => {
    const later = ev({
      id: "later",
      start_time: "2026-10-05T12:00:00Z",
      on_sale_at: "2026-09-20T04:00:00Z",
    });
    const { stadium } = splitStadiumConcerts([later, farShowUpcomingRelease], NOW);
    // Bruno Mars opens 09-11, the other 09-20.
    expect(stadium.map((e) => e.id)).toEqual(["far", "later"]);
  });
});
