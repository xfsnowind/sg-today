/**
 * Retiring the rows `reportAbandonedRows` detects.
 *
 * The detector and the cleanup MUST share one definition of "abandoned". Two
 * implementations would drift, and the drift is silent: the digest reports 9
 * rows while the cleanup touches 8, and nobody can tell which number is right.
 * So `findAbandonedRows` is the single source of truth and both call it.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

type Row = { source_id: string; title: string; start_time: string; updated_at: string };
let dbRows: Row[] = [];
let updates: { patch: Record<string, unknown>; ids: string[] }[] = [];

vi.mock("../../src/lib/store/supabase.js", () => {
  const readBuilder: Record<string, unknown> = {};
  for (const op of ["select", "eq", "gte", "or", "order", "limit", "range"]) {
    readBuilder[op] = () => {
      if (op === "range") {
        return Promise.resolve({ data: dbRows, count: dbRows.length, error: null });
      }
      return readBuilder;
    };
  }
  return {
    supabase: {
      from: () => ({
        ...readBuilder,
        select: readBuilder.select,
        update: (patch: Record<string, unknown>) => ({
          eq: () => ({
            in: (_col: string, ids: string[]) => {
              updates.push({ patch, ids });
              return Promise.resolve({ data: null, error: null });
            },
          }),
        }),
      }),
    },
  };
});

import {
  findAbandonedRows,
  pairAbandonedRows,
  retireAbandonedRows,
  type LiveListing,
} from "../../src/lib/store/abandoned-rows.js";
import { EVENTS_URL, readSportsHubLiveListing } from "../../src/sources/sports-hub.js";

const future = "2026-12-17T12:00:00.000Z";
/** An event of the live listing. It starts when `row` does, unless told otherwise. */
const listed = (source_id: string, title: string, start_time = future): LiveListing => ({
  source_id,
  title,
  start_time,
});
const row = (id: string, title?: string): Row => ({
  source_id: id,
  // A realistic multi-word title: the pairing matcher needs at least two
  // distinctive words, so "the-show" style ids cannot stand in for one.
  title: title ?? `Concert ${id} World Tour`,
  start_time: future,
  updated_at: "2026-06-24T00:00:00.000Z",
});

beforeEach(() => {
  dbRows = [];
  updates = [];
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("findAbandonedRows", () => {
  it("returns the active rows the listing no longer mentions", async () => {
    dbRows = [row("old-slug"), row("still-listed")];

    const out = await findAbandonedRows("sportshub", new Set(["still-listed", "brand-new"]));

    expect(out.map((r) => r.source_id)).toEqual(["old-slug"]);
  });

  // 🚨 The same guard the detector has, for the same reason — but here the
  // stakes are higher: acting on an empty listing would retire every future
  // row the source has.
  it("returns nothing when the listing came back empty", async () => {
    dbRows = [row("a"), row("b")];

    expect(await findAbandonedRows("sportshub", new Set())).toEqual([]);
  });
});

describe("retireAbandonedRows", () => {
  it("does not write in dry-run mode", async () => {
    dbRows = [row("old-slug")];

    const res = await retireAbandonedRows("sportshub", new Set(["new-slug"]), { apply: false });

    expect(res.matched).toBe(1);
    expect(res.retired).toBe(0);
    expect(updates).toHaveLength(0);
  });

  it("soft-cancels rather than deleting when applied", async () => {
    dbRows = [row("old-slug")];

    // `live` is required to write: retirement is gated on proving the show is
    // still upstream under a new id (see the pairing tests below).
    const res = await retireAbandonedRows("sportshub", new Set(["new-slug"]), {
      apply: true,
      live: [listed("new-slug", "Concert old-slug World Tour")],
    });

    expect(res.retired).toBe(1);
    expect(updates).toHaveLength(1);
    // Soft-cancel keeps the row reviewable in /admin and reversible; a DELETE
    // would also cascade event_occurrences away.
    expect(updates[0].patch).toMatchObject({ status: "cancelled" });
    expect(updates[0].ids).toEqual(["old-slug"]);
  });

  it("caps the write when --limit is given, for a cautious first pass", async () => {
    dbRows = [row("g1"), row("g2"), row("g3")];

    const res = await retireAbandonedRows("sportshub", new Set(["kept"]), {
      apply: true,
      limit: 2,
      live: [
        listed("kept", "Concert g1 World Tour"),
        listed("kept2", "Concert g2 World Tour"),
        listed("kept3", "Concert g3 World Tour"),
      ],
    });

    expect(res.matched).toBe(3);
    expect(res.retired).toBe(2);
    expect(updates[0].ids).toHaveLength(2);
  });

  it("writes nothing and reports zero when there is nothing abandoned", async () => {
    dbRows = [row("still-listed")];

    const res = await retireAbandonedRows("sportshub", new Set(["still-listed"]), { apply: true });

    expect(res).toMatchObject({ matched: 0, retired: 0 });
    expect(updates).toHaveLength(0);
  });

  // Refusing to act on an empty listing is the difference between a cleanup and
  // an outage. One upstream 403 would otherwise cancel the entire source.
  it("refuses to retire anything on an empty listing even with --apply", async () => {
    dbRows = [row("a"), row("b"), row("c")];

    const res = await retireAbandonedRows("sportshub", new Set(), { apply: true });

    expect(res).toMatchObject({ matched: 0, retired: 0 });
    expect(updates).toHaveLength(0);
  });
});

describe("pairAbandonedRows", () => {
  // 🚨 An abandoned row is safe to retire only when the SAME show is still
  // listed under a new id. If it has no live counterpart the show may simply
  // have been taken down — a real cancellation, whose row we should keep so the
  // site can say so — or the listing may have dropped it temporarily. Retiring
  // an unpaired row silently discards data we cannot re-fetch.
  it("pairs a renamed slug with its live counterpart", () => {
    const pairs = pairAbandonedRows(
      [
        {
          source_id: "bts-world-tour-arirang-singapore",
          title: "BTS WORLD TOUR &#039;ARIRANG&#039; IN SINGAPORE",
          start_time: "2026-12-17T12:00:00.000Z",
          updated_at: "2026-06-24T00:00:00.000Z",
        },
      ],
      [listed("bts-world-tour--arirang--in-singapore", "BTS World Tour 'Arirang' In Singapore")],
    );

    expect(pairs).toHaveLength(1);
    expect(pairs[0].liveId).toBe("bts-world-tour--arirang--in-singapore");
  });

  it("flags a row with no live counterpart as unpaired", () => {
    const pairs = pairAbandonedRows(
      [
        {
          source_id: "some-cancelled-show",
          title: "A Show Nobody Lists Any More",
          start_time: "2026-12-17T12:00:00.000Z",
          updated_at: "2026-06-24T00:00:00.000Z",
        },
      ],
      [listed("unrelated-event", "Completely Different Thing")],
    );

    expect(pairs[0].liveId).toBeNull();
  });

  // HTML entities are why a naive comparison fails: the stored rows carry
  // `&#039;` and `&lt;` where the live listing has real punctuation.
  it("sees through HTML entities and punctuation differences", () => {
    const pairs = pairAbandonedRows(
      [
        {
          source_id: "guns-n-roses-world-tour-2026",
          title: "Guns N&#039; Roses World Tour 2026",
          start_time: "2026-11-25T12:00:00.000Z",
          updated_at: "2026-08-29T00:00:00.000Z",
        },
      ],
      [
        listed(
          "guns-n--roses-world-tour-2026",
          "Guns N' Roses World Tour 2026",
          "2026-11-25T12:00:00.000Z",
        ),
      ],
    );

    expect(pairs[0].liveId).toBe("guns-n--roses-world-tour-2026");
  });

  // A short generic title must not match half the listing. "The Battleground"
  // sharing the word "the" with everything is exactly how a careless matcher
  // pairs the wrong show and retires a live row.
  it("does not pair on generic words alone", () => {
    const pairs = pairAbandonedRows(
      [
        {
          source_id: "the-show",
          title: "The Show",
          start_time: "2026-12-17T12:00:00.000Z",
          updated_at: "2026-06-24T00:00:00.000Z",
        },
      ],
      [listed("the-battleground", "The Battleground - 60-Second Dance Challenge")],
    );

    expect(pairs[0].liveId).toBeNull();
  });

  // The per-match split (2026-11-06) replaces one series row with a row per
  // match whose title is `<series title>: <matchup>`. The stale series row
  // must pair with one of them, or the cleanup leaves it on the site.
  it("pairs a split series row with one of its per-match rows", () => {
    const series = "mizuho-blue-challenge-the-kallang-football-series-singapore";
    const pairs = pairAbandonedRows(
      [
        {
          source_id: series,
          title: "Mizuho Blue Challenge - The Kallang Football Series Singapore",
          start_time: "2026-11-13T12:00:00+00:00",
          updated_at: "2026-11-05T23:58:50.688Z",
        },
      ],
      [
        listed(
          `${series}-2026-11-13`,
          "Mizuho Blue Challenge - The Kallang Football Series Singapore: Singapore vs Paraguay",
          "2026-11-13T12:00:00+00:00",
        ),
      ],
    );

    expect(pairs[0].liveId).toBe(`${series}-2026-11-13`);
  });

  const pairOf = (stored: Pick<Row, "title" | "start_time">, live: LiveListing) =>
    pairAbandonedRows(
      [{ source_id: "old", updated_at: "2026-06-24T00:00:00.000Z", ...stored }],
      [live],
    )[0].liveId;
  const MIZUHO = "Mizuho Blue Challenge - The Kallang Football Series Singapore";

  // #758: without its short words a title can be left with words that any show has.
  // All titles but the last are stored ones.
  it.each([
    [
      "Sam Lee「One Day」World Tour - Singapore",
      "2026-09-05T12:00:00+00:00",
      "IVE WORLD TOUR <SHOW WHAT I AM> IN SINGAPORE",
      "2026-05-09T00:00:00+08:00",
    ],
    [
      "Super 24 2026",
      "2026-08-27T16:00:00+00:00",
      "YOASOBI 11-CITY ASIA-OCEANIA TOUR 2026-2027 超惑星 “SUPER PLANET” in Singapore",
      "2027-02-20T00:00:00+08:00",
    ],
    [
      `${MIZUHO}: Singapore vs Paraguay`,
      "2026-11-13T12:00:00+00:00",
      `${MIZUHO}: Singapore vs Brazil & Japan vs Paraguay`,
      "2026-11-17T09:00:00+00:00",
    ],
    [
      "周杰倫 World Tour Singapore",
      "2026-11-13T12:00:00+00:00",
      "張惠妹 World Tour Singapore",
      "2026-12-04T00:00:00+08:00",
    ],
  ])(
    "does not pair %s with another show that has its long words",
    (title, start_time, ...other) => {
      expect(pairOf({ title, start_time }, listed("other", ...other))).toBeNull();
    },
  );

  // A card's date is wrong at times, and the scrape corrects it from the show's page. A show
  // of many days starts later each time the listing drops the days that are over.
  it.each([
    [
      "Power Station “Life Goes On” World Tour – Singapore",
      "2026-08-22T11:00:00+00:00",
      "Power Station “Life Goes On” World Tour - Singapore",
      "2026-08-20T00:00:00+08:00",
    ],
    [
      "Fan Swap Zone at Kallang Wave Mall",
      "2026-10-03T03:00:00+00:00",
      "Fan Swap Zone at Kallang Wave Mall",
      "2026-11-28T00:00:00+08:00",
    ],
    [
      "BIGBANG 2026-2027 WORLD TOUR &lt; XX : COSMOS &gt; In Singapore",
      "2026-10-17T11:00:00+00:00",
      "BIGBANG 2026-2027 World Tour < XX : COSMOS > in Singapore",
      "2027-02-20T00:00:00+08:00",
    ],
    [
      "Pokémon RUN 30 Singapore",
      "2026-10-17T11:00:00+00:00",
      "Pokemon Run 30 Singapore",
      "2026-10-24T00:00:00+08:00",
    ],
  ])("pairs %s with the show of the same title on another day", (title, start_time, ...same) => {
    expect(pairOf({ title, start_time }, listed("new", ...same))).toBe("new");
  });

  it.each([
    ["the same day", "2026-11-13T12:00:00+00:00", "new"],
    ["the same day, with no clock", "2026-11-12T16:00:00+00:00", "new"],
    ["the day before", "2026-11-12T12:00:00+00:00", "new"],
    ["the day after", "2026-11-14T12:00:00+00:00", "new"],
    ["two days before", "2026-11-11T12:00:00+00:00", null],
    ["two days after", "2026-11-15T12:00:00+00:00", null],
    ["a day that cannot be read", "2026-02-30T00:00:00+08:00", null],
  ])("a title with more words belongs to the show when it starts %s", (_, start, liveId) => {
    const match = listed("new", `${MIZUHO}: Singapore vs Paraguay`, start);
    const series = { title: MIZUHO, start_time: "2026-11-13T12:00:00+00:00" };
    expect(pairOf(series, match)).toBe(liveId);
  });
});

describe("retireAbandonedRows — only retires PAIRED rows", () => {
  // 🚨 The safety property that makes this script runnable unattended: a row is
  // retired only when the same show is provably still listed under a new id.
  // An unpaired row is reported for a human to decide, never written.
  it("skips a row with no live counterpart", async () => {
    dbRows = [row("renamed-show"), row("vanished-show")];

    const res = await retireAbandonedRows(
      "sportshub",
      new Set(["renamed-show-v2", "something-else"]),
      {
        apply: true,
        live: [
          listed("renamed-show-v2", "Concert renamed-show World Tour"),
          listed("something-else", "Unrelated Other Happening"),
        ],
      },
    );

    expect(res.matched).toBe(2);
    expect(res.retired).toBe(1);
    expect(res.unpaired.map((r) => r.source_id)).toEqual(["vanished-show"]);
    expect(updates[0].ids).toEqual(["renamed-show"]);
  });

  // Without `live` there is no way to prove a counterpart exists, so writing
  // would be a guess. Callers that cannot supply it get a dry-run.
  it("refuses to write when no live listing is supplied", async () => {
    dbRows = [row("renamed-show")];

    const res = await retireAbandonedRows("sportshub", new Set(["renamed-show-v2"]), {
      apply: true,
    });

    expect(res.retired).toBe(0);
    expect(updates).toHaveLength(0);
  });
});

// PR #327 review: a sportshub card listed with no dates yet is written
// nowhere. Paired to it, a stale row would be cancelled with nothing in its
// place, and the show would vanish from the site.
describe("retire:abandoned on the sportshub listing", () => {
  const PATH = "/en/things-to-do/events/";

  function stubListing(cardList: object[]): void {
    const props = JSON.stringify({ cardList }).replace(/&/g, "&amp;").replace(/"/g, "&quot;");
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => ({
        ok: true,
        status: 200,
        text: async () =>
          String(url) === EVENTS_URL
            ? `<div data-cmp-is="cardListing" data-props="${props}"></div>`
            : "<html><body>detail</body></html>",
      })),
    );
  }

  it("pairs a stale row to a card with dates, never to a card without", async () => {
    const tenJanuary = "2027-01-10T12:00:00+00:00";
    dbRows = [
      { ...row("renamed-old-slug", "Concert Renamed World Tour"), start_time: tenJanuary },
      { ...row("postponed-old-slug", "Concert Postponed World Tour"), start_time: tenJanuary },
    ];
    stubListing([
      {
        title: "Concert Renamed World Tour",
        displayDate: "10 Jan 2027",
        dates: ["2027-01-10"],
        webDetailPath: `${PATH}concert-renamed-world-tour.html`,
      },
      {
        title: "Concert Postponed World Tour",
        displayDate: "To be announced",
        dates: [],
        webDetailPath: `${PATH}concert-postponed-world-tour.html`,
      },
    ]);

    // What `scripts/retire-abandoned-rows.ts` does with the reader's answer.
    const { seenIds, live } = await readSportsHubLiveListing();
    const res = await retireAbandonedRows("sportshub", seenIds, { apply: true, live });

    expect(res.pairs.map((p) => [p.source_id, p.liveId])).toEqual([
      ["renamed-old-slug", "concert-renamed-world-tour"],
      ["postponed-old-slug", null],
    ]);
    expect(updates.map((u) => u.ids)).toEqual([["renamed-old-slug"]]);
  });
});
