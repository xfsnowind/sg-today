/**
 * Wiring the per-match split into the sportshub scrape (owner decision
 * 2026-11-06), plus the live-listing reader the abandoned-row cleanup uses.
 *
 * The Mizuho Blue Challenge was ONE row, `mizuho-blue-challenge-the-kallang-
 * football-series-singapore`, at S$28–S$888 from 13 Nov 20:00 — while the page
 * prices each of its three match days in its own column. After the split the
 * scrape upserts three rows and the series id is no longer produced, which is
 * exactly what `reportAbandonedRows` must see so the stale series row reaches
 * the digest (CLAUDE.md rule 4). The cleanup script builds its "still listed"
 * set from `readSportsHubLiveListing`, so that reader must apply the same
 * split — read the listing alone and the series id still looks live, and the
 * stale row can never be retired.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import type { ScraperEvent } from "@sg-today/types";
import { loadFixture } from "../fixtures/_helpers/load.js";

vi.mock("../../src/lib/store/supabase.js", () => ({ supabase: {} }));
vi.mock("../../src/lib/store/upsert.js", () => ({
  upsertEvents: vi.fn().mockResolvedValue({ created: 0, updated: 0 }),
  upsertOccurrences: vi.fn().mockResolvedValue({ created: 0 }),
}));
vi.mock("../../src/lib/occurrences/persist-occurrences.js", () => ({
  persistPendingOccurrences: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("../../src/lib/dates/date-handler.js", () => ({
  extractDateTime: vi.fn().mockResolvedValue(null),
  scheduleToISO: vi.fn().mockReturnValue(null),
}));
vi.mock("../../src/lib/autofix/date-backstop.js", () => ({
  applyDateAutoFix: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("../../src/lib/store/abandoned-rows.js", () => ({
  reportAbandonedRows: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("../../src/lib/onsale/onsale-extract.js", () => ({
  extractOnSale: vi.fn().mockResolvedValue({ onSaleAt: null, tiers: [] }),
}));

import { EVENTS_URL } from "../../src/sources/sports-hub.js";

const SERIES_ID = "mizuho-blue-challenge-the-kallang-football-series-singapore";
const BTS_ID = "bts-world-tour--arirang--in-singapore";
const PATH = "/en/things-to-do/events/";

type Listing = { cardList?: object[]; featuredCardList?: object[] };

/** A minimal AEM listing: the Mizuho series card and one single-event card. */
function listingHtml(extra: Listing = {}): string {
  const props = {
    cardList: [
      {
        title: "Mizuho Blue Challenge - The Kallang Football Series Singapore",
        description: "Football Giants to Light Up The Kallang.",
        displayDate: "13, 14 & 17 Nov 2026",
        dates: ["2026-11-13", "2026-11-14", "2026-11-17"],
        venue: "National Stadium",
        priceType: "Payable",
        tag: { name: "Sport" },
        image: "/content/dam/mizuho.jpg",
        webDetailPath: `${PATH}${SERIES_ID}.html`,
      },
      {
        title: "BTS World Tour 'ARIRANG' In Singapore",
        description: "BTS returns.",
        displayDate: "18 Dec 2026",
        dates: ["2026-12-18"],
        venue: "National Stadium",
        priceType: "Payable",
        tag: { name: "Entertainment" },
        image: "/content/dam/bts.jpg",
        webDetailPath: `${PATH}${BTS_ID}.html`,
      },
      ...(extra.cardList ?? []),
    ],
    featuredCardList: extra.featuredCardList ?? [],
  };
  const escaped = JSON.stringify(props).replace(/&/g, "&amp;").replace(/"/g, "&quot;");
  return `<html><body><div data-cmp-is="cardListing" data-props="${escaped}"></div></body></html>`;
}

function stubFetch(opts: { mizuhoStatus?: number; listing?: Listing; btsPage?: string } = {}) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => {
      const u = String(url);
      if (u === EVENTS_URL) {
        return { ok: true, status: 200, text: async () => listingHtml(opts.listing) };
      }
      if (u.endsWith(`${SERIES_ID}.html`)) {
        const status = opts.mizuhoStatus ?? 200;
        return {
          ok: status === 200,
          status,
          text: async () => loadFixture("kallang", "mizuho-detail.html"),
        };
      }
      const btsPage = opts.btsPage ?? loadFixture("kallang", "bts-detail.html");
      return { ok: true, status: 200, text: async () => btsPage };
    }),
  );
}

async function runScrape(listing?: Listing) {
  stubFetch({ listing });
  const { scrapeSportsHub } = await import("../../src/sources/sports-hub.js");
  const { upsertEvents } = await import("../../src/lib/store/upsert.js");
  vi.mocked(upsertEvents).mockClear();
  const result = await scrapeSportsHub();
  return { result, rows: vi.mocked(upsertEvents).mock.calls.at(-1)![0] };
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-11-06T12:00:00+08:00"));
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("sportshub scrape — per-match split", () => {
  it("upserts one Mizuho row per match and no series row", async () => {
    const { rows } = await runScrape();
    const mizuho = rows.filter((r) => r.source_id.startsWith(SERIES_ID));
    expect(
      mizuho.map((r) => [r.source_id, r.start_time, r.price_min, r.price_max, r.title]),
    ).toEqual([
      [
        `${SERIES_ID}-2026-11-13`,
        "2026-11-13T20:00:00+08:00",
        28,
        188,
        "Mizuho Blue Challenge - The Kallang Football Series Singapore: Singapore vs Paraguay",
      ],
      [
        `${SERIES_ID}-2026-11-14`,
        "2026-11-14T18:15:00+08:00",
        98,
        888,
        "Mizuho Blue Challenge - The Kallang Football Series Singapore: Japan vs Brazil",
      ],
      [
        `${SERIES_ID}-2026-11-17`,
        "2026-11-17T18:00:00+08:00",
        98,
        888,
        "Mizuho Blue Challenge - The Kallang Football Series Singapore: Singapore vs Brazil & Japan vs Paraguay",
      ],
    ]);
    for (const r of mizuho) {
      expect(r.is_recurring).toBe(false);
      expect((r as ScraperEvent)._pendingOccurrences).toBeUndefined();
    }
  });

  it("leaves the single-event row exactly as before (one row, table range)", async () => {
    const { rows } = await runScrape();
    const bts = rows.filter((r) => r.source_id.startsWith("bts-"));
    expect(bts).toHaveLength(1);
    expect(bts[0].source_id).toBe(BTS_ID);
    expect([bts[0].price_min, bts[0].price_max]).toEqual([148, 388]);
  });

  it("reports the series id as no longer produced, so the stale row is flagged", async () => {
    const { result } = await runScrape();
    const { reportAbandonedRows } = await import("../../src/lib/store/abandoned-rows.js");
    const seen = vi.mocked(reportAbandonedRows).mock.calls.at(-1)![1];
    expect(seen.has(SERIES_ID)).toBe(false);
    expect([...seen].sort()).toEqual(
      [
        BTS_ID,
        `${SERIES_ID}-2026-11-13`,
        `${SERIES_ID}-2026-11-14`,
        `${SERIES_ID}-2026-11-17`,
      ].sort(),
    );
    expect(result.found).toBe(4);
  });

  it("writes one row when a later card has the id of a match, that of the match", async () => {
    const twin = {
      title: "Football Night",
      dates: ["2026-11-13"],
      webDetailPath: `${PATH}${SERIES_ID}-2026-11-13.html`,
    };
    const { rows } = await runScrape({ cardList: [twin] });
    const night = rows.filter((r) => r.source_id === `${SERIES_ID}-2026-11-13`);
    expect(night.map((r) => r.title)).toEqual([
      "Mizuho Blue Challenge - The Kallang Football Series Singapore: Singapore vs Paraguay",
    ]);
  });
});

describe("readSportsHubLiveListing — the cleanup script's view of upstream", () => {
  it("lists the per-match ids, not the series id", async () => {
    stubFetch();
    const { readSportsHubLiveListing } = await import("../../src/sources/sports-hub.js");
    const { seenIds, live } = await readSportsHubLiveListing();
    expect([...seenIds].sort()).toEqual(
      [
        BTS_ID,
        `${SERIES_ID}-2026-11-13`,
        `${SERIES_ID}-2026-11-14`,
        `${SERIES_ID}-2026-11-17`,
      ].sort(),
    );
    // Titles carry the series name, so `pairAbandonedRows` pairs the stale
    // series row to a live match row and the cleanup may retire it.
    expect(live.find((l) => l.source_id.endsWith("2026-11-13"))!.title).toContain(
      "Mizuho Blue Challenge - The Kallang Football Series Singapore",
    );
  });

  it("keeps the listing id when a detail page cannot be fetched (never over-retire)", async () => {
    stubFetch({ mizuhoStatus: 403 });
    const { readSportsHubLiveListing } = await import("../../src/sources/sports-hub.js");
    const { seenIds } = await readSportsHubLiveListing();
    expect([...seenIds].sort()).toEqual([BTS_ID, SERIES_ID].sort());
  });

  // An id read here and not by the scrape keeps a stale row on the site, or retires a live one.
  it("gives no show the matches of another event at the end of its page", async () => {
    const others = `<div class="cardcarousel">${loadFixture("kallang", "mizuho-detail.html")}</div>`;
    stubFetch({ btsPage: `<p>BTS returns.</p>${others}` });
    const { readSportsHubLiveListing } = await import("../../src/sources/sports-hub.js");
    const { seenIds } = await readSportsHubLiveListing();
    expect([...seenIds].filter((id) => id.startsWith("bts-"))).toEqual([BTS_ID]);
  });

  it("throws on a failed listing fetch rather than returning an empty listing", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({ ok: false, status: 403, text: async () => "" })),
    );
    const { readSportsHubLiveListing } = await import("../../src/sources/sports-hub.js");
    await expect(readSportsHubLiveListing()).rejects.toThrow(/403/);
  });
});

// A card whose dates are not out yet yields no row but is still listed, so
// both id sets count it (#294). It is written nowhere, so the cleanup must not
// pair a stale row to it (PR #327 review). featuredCardList repeats cardList
// rows without `dates`; its copy of the series card must not make the series
// id seen again.
describe("a listed card without dates", () => {
  const TBA_ID = "an-evening-to-be-announced";
  const listing: Listing = {
    cardList: [
      {
        title: "An Evening To Be Announced",
        displayDate: "To be announced",
        dates: [],
        webDetailPath: `${PATH}${TBA_ID}.html`,
      },
    ],
    featuredCardList: [
      {
        title: "Mizuho Blue Challenge - The Kallang Football Series Singapore",
        webDetailPath: `${PATH}${SERIES_ID}.html`,
      },
    ],
  };
  const expectedIds = [
    BTS_ID,
    TBA_ID,
    `${SERIES_ID}-2026-11-13`,
    `${SERIES_ID}-2026-11-14`,
    `${SERIES_ID}-2026-11-17`,
  ].sort();

  it("counts as seen by the scrape, and the split series still does not", async () => {
    const { result } = await runScrape(listing);
    const { reportAbandonedRows } = await import("../../src/lib/store/abandoned-rows.js");
    const seen = vi.mocked(reportAbandonedRows).mock.calls.at(-1)![1];
    expect([...seen].sort()).toEqual(expectedIds);
    expect(result.found).toBe(4);
  });

  it("is seen by the cleanup reader under the same id, but is no pairing target", async () => {
    stubFetch({ listing });
    const { readSportsHubLiveListing } = await import("../../src/sources/sports-hub.js");
    const { seenIds, live } = await readSportsHubLiveListing();
    expect([...seenIds].sort()).toEqual(expectedIds);
    expect(live.map((l) => l.source_id).sort()).toEqual(expectedIds.filter((id) => id !== TBA_ID));
  });

  // retire-abandoned-rows aborts on an empty reader: a blob that yields no
  // event is a parser break, even when it still names cards.
  it("leaves the cleanup reader empty when no card yields an event", async () => {
    const props = JSON.stringify({ cardList: listing.cardList })
      .replace(/&/g, "&amp;")
      .replace(/"/g, "&quot;");
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({
        ok: true,
        status: 200,
        text: async () => `<div data-cmp-is="cardListing" data-props="${props}"></div>`,
      })),
    );
    const { readSportsHubLiveListing } = await import("../../src/sources/sports-hub.js");
    expect(await readSportsHubLiveListing()).toEqual({ seenIds: new Set(), live: [] });
  });
});
