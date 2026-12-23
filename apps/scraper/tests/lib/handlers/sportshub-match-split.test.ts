/**
 * Per-match rows for a Kallang multi-match series (owner decision 2026-11-06).
 *
 * THE BUG. The Mizuho Blue Challenge page prices each match in its OWN column:
 *
 *              Singapore VS Paraguay   Japan VS Brazil   Singapore VS Brazil & Japan vs Paraguay
 *   VIP        S$188                   S$888             S$888
 *   …
 *   CAT 4      S$28                    S$98              S$98
 *
 * `extractKallangPriceTable` takes min/max over every cell, so the ONE series
 * row was stored at S$28–S$888 with a 13 Nov 20:00 start — a price no single
 * match has (13 Nov tops out at S$188; 14/17 Nov start at S$98).
 *
 * THE FIX is an ADD: a page whose price table has one column per dated match
 * becomes one row per match, each with its own source_id, title suffix,
 * start_time and price. Every single-event page (two-column Category | Price
 * table, or no table) is pinned unchanged below.
 */
import { describe, it, expect, beforeEach } from "vitest";
import type { ScraperEvent } from "@sg-today/types";
import {
  extractKallangPriceColumns,
  extractKallangEventTimesByDate,
  splitKallangSeries,
} from "../../../src/lib/handlers/sportshub-match-split.js";
import { extractKallangDatesPanel } from "../../../src/lib/handlers/sportshub-dates-panel.js";
import { extractKallangPriceTable } from "../../../src/lib/handlers/sportshub-price-table.js";
import {
  drainStructureWarnings,
  resetStructureWarnings,
} from "../../../src/lib/structure-warnings.js";
import { loadFixture } from "../../fixtures/_helpers/load.js";

const fx = (name: string) => loadFixture("kallang", `${name}-detail.html`);

const SERIES_ID = "mizuho-blue-challenge-the-kallang-football-series-singapore";
const SERIES_URL = `https://www.thekallang.com.sg/en/things-to-do/events/${SERIES_ID}.html`;

/** The series row as the detail loop holds it just before the split. */
function seriesEvent(): ScraperEvent {
  return {
    title: "Mizuho Blue Challenge - The Kallang Football Series Singapore",
    description: "Football Giants to Light Up The Kallang. (National Stadium)",
    start_time: "2026-11-13T20:00:00+08:00",
    end_time: null,
    category: ["sports"],
    is_free: false,
    is_sold_out: false,
    ticket_url: SERIES_URL,
    image_url: "https://www.thekallang.com.sg/img.jpg",
    source: "sportshub",
    raw_date_text: "13, 14 & 17 Nov 2026",
    source_id: SERIES_ID,
    source_url: SERIES_URL,
    // What step 1b leaves on a non-contiguous panel — must NOT leak into the
    // per-match rows.
    is_recurring: true,
    recurrence_pattern: "13, 14 & 17 Nov 2026",
    _pendingOccurrences: [{ date: "2026-11-13" }, { date: "2026-11-14" }, { date: "2026-11-17" }],
    _pendingOnSaleText: "General Sale Start: 4 Sep 2026, 12PM",
  } as ScraperEvent;
}

const SINGLE_EVENT_FIXTURES = [
  "anirudh",
  "bigbang",
  "brunomars",
  "bts",
  "jaychou",
  "pickleball",
  "pokemon",
  "weeknd",
];

beforeEach(() => resetStructureWarnings());

describe("extractKallangPriceColumns", () => {
  it("reads one price range per match column on the Mizuho page", () => {
    expect(extractKallangPriceColumns(fx("mizuho"))).toEqual([
      { label: "Singapore vs Paraguay", min: 28, max: 188 },
      { label: "Japan vs Brazil", min: 98, max: 888 },
      { label: "Singapore vs Brazil & Japan vs Paraguay", min: 98, max: 888 },
    ]);
  });

  it.each(SINGLE_EVENT_FIXTURES)(
    "returns null for the single-event %s page (Category | Price, or no table)",
    (name) => {
      expect(extractKallangPriceColumns(fx(name))).toBeNull();
    },
  );

  it("returns null for a two-column Category | Ticket Prices table", () => {
    const html = `<table><tr><th>Category</th><th>Ticket Prices</th></tr>
      <tr><td><p>CAT 1</p></td><td><p>S$188</p></td></tr></table>`;
    expect(extractKallangPriceColumns(html)).toBeNull();
  });
});

describe("extractKallangPriceTable — the OLD series-wide behaviour, deliberately kept", () => {
  // The flattening reader is untouched: single-event pages still depend on it.
  // This pins WHY the scraper must split before falling back to it — on a
  // per-match table it can only produce a range no single match has.
  it("still flattens the Mizuho table to S$28–S$888", () => {
    expect(extractKallangPriceTable(fx("mizuho"))).toEqual({
      min: 28,
      max: 888,
      currency: "SGD",
    });
  });
});

describe("extractKallangEventTimesByDate", () => {
  it("reads one kick-off list per day, continuation items included", () => {
    // 17 Nov is a double header: a dated item (6PM) followed by an undated
    // item (9:10PM) that belongs to the same day.
    expect(extractKallangEventTimesByDate(fx("mizuho"))).toEqual([
      { date: "2026-11-13", times: ["20:00"] },
      { date: "2026-11-14", times: ["18:15"] },
      { date: "2026-11-17", times: ["18:00", "21:10"] },
    ]);
  });

  it("reads a value that carries its own days (Jay Chou)", () => {
    expect(extractKallangEventTimesByDate(fx("jaychou"))).toEqual([
      { date: "2027-01-08", times: ["20:00"] },
      { date: "2027-01-09", times: ["19:30"] },
      { date: "2027-01-10", times: ["19:30"] },
    ]);
  });

  it("gives a clock whose day it cannot read no date", () => {
    expect(extractKallangEventTimesByDate(fx("weeknd"))).toEqual([
      { date: null, times: ["20:00"] },
    ]);
  });

  it("returns [] for a single-time Event Time panel with no dates", () => {
    expect(extractKallangEventTimesByDate(fx("bts"))).toEqual([]);
  });
});

describe("splitKallangSeries", () => {
  it("emits one row per match with its own id, title, start and price", () => {
    const html = fx("mizuho");
    const rows = splitKallangSeries(seriesEvent(), html, extractKallangDatesPanel(html));
    expect(rows).not.toBeNull();
    expect(
      rows!.map((r) => ({
        source_id: r.source_id,
        title: r.title,
        start_time: r.start_time,
        price_min: r.price_min,
        price_max: r.price_max,
      })),
    ).toEqual([
      {
        source_id: `${SERIES_ID}-2026-11-13`,
        title:
          "Mizuho Blue Challenge - The Kallang Football Series Singapore: Singapore vs Paraguay",
        start_time: "2026-11-13T20:00:00+08:00",
        price_min: 28,
        price_max: 188,
      },
      {
        source_id: `${SERIES_ID}-2026-11-14`,
        title: "Mizuho Blue Challenge - The Kallang Football Series Singapore: Japan vs Brazil",
        start_time: "2026-11-14T18:15:00+08:00",
        price_min: 98,
        price_max: 888,
      },
      {
        source_id: `${SERIES_ID}-2026-11-17`,
        title:
          "Mizuho Blue Challenge - The Kallang Football Series Singapore: Singapore vs Brazil & Japan vs Paraguay",
        start_time: "2026-11-17T18:00:00+08:00",
        price_min: 98,
        price_max: 888,
      },
    ]);
  });

  it("makes each match a single dated row, not a recurring series", () => {
    const html = fx("mizuho");
    const rows = splitKallangSeries(seriesEvent(), html, extractKallangDatesPanel(html))!;
    for (const r of rows) {
      expect(r.is_recurring).toBe(false);
      expect(r.recurrence_pattern ?? null).toBeNull();
      expect(r._pendingOccurrences).toBeUndefined();
      // Never synthesise an end time — the page states kick-offs only.
      expect(r.end_time).toBeNull();
      expect(r.currency).toBe("SGD");
      expect(r.is_free).toBe(false);
    }
    expect(rows.map((r) => r.raw_date_text)).toEqual(["13 Nov 2026", "14 Nov 2026", "17 Nov 2026"]);
  });

  it("keeps the series' shared fields (URL, image, category, on-sale signature)", () => {
    const html = fx("mizuho");
    const rows = splitKallangSeries(seriesEvent(), html, extractKallangDatesPanel(html))!;
    for (const r of rows) {
      expect(r.source).toBe("sportshub");
      expect(r.source_url).toBe(SERIES_URL);
      expect(r.ticket_url).toBe(SERIES_URL);
      expect(r.image_url).toBe("https://www.thekallang.com.sg/img.jpg");
      expect(r.category).toEqual(["sports"]);
      expect(r._pendingOnSaleText).toBe("General Sale Start: 4 Sep 2026, 12PM");
    }
  });

  it("does not mutate the series event it was given", () => {
    const html = fx("mizuho");
    const series = seriesEvent();
    splitKallangSeries(series, html, extractKallangDatesPanel(html));
    expect(series.source_id).toBe(SERIES_ID);
    expect(series._pendingOccurrences).toHaveLength(3);
  });

  it.each(SINGLE_EVENT_FIXTURES)("leaves the single-event %s page alone (null)", (name) => {
    const html = fx(name);
    expect(splitKallangSeries(seriesEvent(), html, extractKallangDatesPanel(html))).toBeNull();
  });

  it("declines, loudly, when the columns do not cover exactly the panel's dates", () => {
    // A panel day with no price column would silently vanish from the site if
    // we split anyway — keep the series row and say so in the digest.
    const html = fx("mizuho");
    const rows = splitKallangSeries(seriesEvent(), html, {
      dates: ["2026-11-13", "2026-11-14", "2026-11-17", "2026-11-18"],
      startTime: null,
      endTime: null,
      contiguous: false,
    });
    expect(rows).toBeNull();
    const warnings = drainStructureWarnings();
    expect(warnings.some((w) => w.source === "sportshub" && w.selector === "matchSplit")).toBe(
      true,
    );
  });

  it("maps a column by the date in its header when there is no match schedule", () => {
    const html = `
      <table>
        <tr><th></th><th>Sat 6 Mar 2027</th><th>Sun 7 Mar 2027</th></tr>
        <tr><td><p>CAT 1</p></td><td><p>S$188</p></td><td><p>S$168</p></td></tr>
        <tr><td><p>CAT 2</p></td><td><p>S$88</p></td><td><p>S$68</p></td></tr>
      </table>`;
    const rows = splitKallangSeries(
      { ...seriesEvent(), title: "Two Night Show", source_id: "two-night-show" },
      html,
      { dates: ["2027-03-06", "2027-03-07"], startTime: "18:00", endTime: null, contiguous: true },
    );
    expect(rows?.map((r) => [r.source_id, r.start_time, r.price_min, r.price_max])).toEqual([
      ["two-night-show-2027-03-06", "2027-03-06T18:00:00+08:00", 88, 188],
      ["two-night-show-2027-03-07", "2027-03-07T18:00:00+08:00", 68, 168],
    ]);
  });

  it("declines a multi-column table whose headers are not dated matches (price tiers)", () => {
    // "Early Bird | Regular" columns are pricing tiers of ONE event, not
    // separate events — splitting would invent rows.
    const html = `
      <table>
        <tr><th></th><th>Early Bird</th><th>Regular</th></tr>
        <tr><td><p>Adult</p></td><td><p>S$48</p></td><td><p>S$58</p></td></tr>
      </table>`;
    expect(
      splitKallangSeries(seriesEvent(), html, {
        dates: ["2026-11-13"],
        startTime: "20:00",
        endTime: null,
        contiguous: true,
      }),
    ).toBeNull();
  });
});
