/**
 * A weekly gbtb event whose text names no end, "Every Thurs 7.30pm - 8.30pm". It had one
 * session, the next one, so the site had it on no later Thursday (#689).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ScraperEvent } from "@sg-today/types";

const db = await vi.hoisted(async () => {
  const { fakeSupabase } = await import("../helpers/supabase-fake.js");
  return fakeSupabase();
});
vi.mock("../../src/lib/store/supabase.js", () => ({ supabase: db.client }));
vi.mock("../../src/lib/store/upsert.js", () => import("../helpers/upsert-capture.js"));
vi.mock("../../src/lib/autofix/date-backstop.js", () => ({ applyDateAutoFix: vi.fn() }));

const mockFetch = vi.fn();
vi.stubGlobal("fetch", mockFetch);

import { sgtDate } from "../../src/lib/dates/sgt-time.js";
import {
  drainStructureWarnings,
  resetStructureWarnings,
} from "../../src/lib/health/structure-warnings.js";
import { scrapeGBTB } from "../../src/sources/gardens-by-the-bay.js";
import { takeUpserted } from "../helpers/upsert-capture.js";
import { renderHealthDigest } from "../lib/render-digest.js";

/** Scrapes one event at 03:00 SGT on `day`, and gives its sessions as "Thu 12-24 19:30-20:30". */
async function scrape(day: string, info: string): Promise<{ row: ScraperEvent; shows: string[] }> {
  vi.setSystemTime(new Date(`${day}T03:00:00+08:00`));
  mockFetch.mockImplementation(async () => ({
    ok: true,
    text: async () => "<html></html>",
    json: async () => ({
      items: [{ title: "Quick HIIT", info, url: "/en/things-to-do/calendar-of-events/hiit.html" }],
      totalPages: 1,
      currentPageNum: 1,
      resultTotal: 1,
    }),
  }));
  await scrapeGBTB();
  const [row] = takeUpserted();
  const shows = (row._pendingOccurrences ?? []).map((o) => {
    const weekday = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"][new Date(o.date).getUTCDay()];
    return `${weekday} ${o.date.slice(5)} ${o.start_time ?? ""}-${o.end_time ?? ""}`;
  });
  return { row, shows };
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  db.reset();
  resetStructureWarnings();
});
afterEach(() => vi.useRealTimers());

// The texts stored on 2026-12-23, in the spans of the listing.
describe("a gbtb week without an end", () => {
  it("has a show on every one of its weekdays in the next 32 days", async () => {
    const { shows } = await scrape(
      "2026-12-24",
      '<span class="gbb-event">Every Thurs</span> <span class="gbb-hours">7.30pm - 8.30pm&nbsp;</span> <span class="gbb-location">Waterfront Plaza, Active Garden</span>',
    );

    expect(shows).toEqual([
      "Thu 12-24 19:30-20:30",
      "Thu 12-31 19:30-20:30",
      "Thu 01-07 19:30-20:30",
      "Thu 01-14 19:30-20:30",
      "Thu 01-21 19:30-20:30",
    ]);
  });

  it("has the hours of each weekday when the text says it is ongoing", async () => {
    const { row, shows } = await scrape(
      "2026-12-24",
      '<p><span class="gbb-event">Ongoing</span></p>\n<p><span class="gbb-hours">Wed - Fri: 4.00pm - 10.00pm<br />\n' +
        'Sat &amp; Sun: 8.00am - 10.00pm</span></p>\n<p><span class="gbb-location">SG50 Lattice</span></p>',
    );

    expect(shows.slice(0, 7)).toEqual([
      "Thu 12-24 16:00-22:00",
      "Fri 12-25 16:00-22:00",
      "Sat 12-26 08:00-22:00",
      "Sun 12-27 08:00-22:00",
      "Wed 12-30 16:00-22:00",
      "Thu 12-31 16:00-22:00",
      "Fri 01-01 16:00-22:00",
    ]);
    expect(shows.at(-1)).toBe("Sun 01-24 08:00-22:00");
    expect(row.start_time).toBe("2026-12-24T16:00:00+08:00");
  });

  // The page writes "&" as an entity, and only the Saturday was read.
  it("has today's show on the second of its weekdays", async () => {
    const { row, shows } = await scrape(
      "2026-12-27",
      '<span class="gbb-event">Every Sat &amp; Sun only</span> <span class="gbb-hours">Various timings</span> <span class="gbb-location">Gardens by the Bay</span>',
    );

    expect(row.start_time).toBe("2026-12-27T00:00:00+08:00");
    expect(shows.slice(0, 3)).toEqual(["Sun 12-27 -", "Sat 01-02 -", "Sun 01-03 -"]);
    expect(shows).toHaveLength(9);
  });

  // The shared parser reads a list of times only when the line says nothing else.
  it.each([
    ["Every Sat 7.45pm &amp; 8.45pm Supertree Grove", ["Sat 12-26 19:45-", "Sat 12-26 20:45-"]],
    ["Daily 7.45pm &amp; 8.45pm Supertree Grove", ["Thu 12-24 19:45-", "Thu 12-24 20:45-"]],
  ])("has both shows of a day with the place beside them: %s", async (info, expected) => {
    expect((await scrape("2026-12-24", info)).shows.slice(0, 2)).toEqual(expected);
  });

  // "Ongoing" does not say "daily": where the text names weekdays, those are the days.
  it.each([
    [
      "Every Sat &amp; Sun Flower Dome",
      10,
      ["Sat 12-26 10:00-17:00", "Sun 12-27 10:00-17:00", "Sat 01-02 10:00-17:00"],
    ],
    [
      "Sat &amp; Sun only Flower Dome",
      10,
      ["Sat 12-26 10:00-17:00", "Sun 12-27 10:00-17:00", "Sat 01-02 10:00-17:00"],
    ],
    [
      "Tue - Sun Flower Dome",
      28,
      [
        "Thu 12-24 10:00-17:00",
        "Fri 12-25 10:00-17:00",
        "Sat 12-26 10:00-17:00",
        "Sun 12-27 10:00-17:00",
        "Tue 12-29 10:00-17:00",
      ],
    ],
  ])("has the weekdays behind the hours of what is ongoing: %s", async (weekdays, count, first) => {
    const { shows } = await scrape("2026-12-24", `Ongoing 10.00am - 5.00pm ${weekdays}`);

    expect(shows.slice(0, first.length)).toEqual(first);
    expect(shows).toHaveLength(count);
  });

  it("has every day of a range of weekdays", async () => {
    const { shows } = await scrape("2026-12-24", "Every Mon - Fri 9.00am - 5.00pm");

    expect(shows.slice(0, 3)).toEqual([
      "Thu 12-24 09:00-17:00",
      "Fri 12-25 09:00-17:00",
      "Mon 12-28 09:00-17:00",
    ]);
  });
});

describe("a gbtb text that is not such a week", () => {
  it.each([
    ["Every Sat 8.00pm - 9.00pm (closed on 2 Jan)", ["Sat 12-26 20:00-21:00"]],
    ["Every Sat 8.00pm - 9.00pm, January 2027", ["Sat 12-26 20:00-21:00"]],
    ["Every Sat 8.00pm - 9.00pm, last week of the month", ["Sat 12-26 20:00-21:00"]],
    ["Every Sat 8.00pm - 9.00pm. No shows until further notice", ["Sat 12-26 20:00-21:00"]],
    ["Every Sat 8.00pm - 9.00pm (suspended until further notice)", ["Sat 12-26 20:00-21:00"]],
    ["Every Sat 8.00pm - 9.00pm (fortnightly)", ["Sat 12-26 20:00-21:00"]],
    ["Every Sat 8.00pm - 9.00pm, alternate weeks", ["Sat 12-26 20:00-21:00"]],
    ["Every Sat 8.00pm - 9.00pm, every other week", ["Sat 12-26 20:00-21:00"]],
    ["Every Sat from March 8.00pm - 9.00pm", ["Sat 12-26 20:00-21:00"]],
    ["Every Sat till end January 8.00pm - 9.00pm", ["Sat 12-26 20:00-21:00"]],
    // Words that no rule names.
    ["Every Sat 8.00pm - 9.00pm Fortnightly Supertree Grove", ["Sat 12-26 20:00-21:00"]],
    ["Every Sat 8.00pm - 9.00pm in the school holidays", ["Sat 12-26 20:00-21:00"]],
    ["Daily 7.45pm &amp; 8.45pm during March", []],
    ["Daily 7.45pm &amp; 8.45pm. No show on Mondays", []],
    ["Daily 7.45pm &amp; 8.45pm. Cancelled until further notice", []],
    [
      "Ongoing Wed - Fri: 4.00pm - 10.00pm. Suspended until further notice",
      ["Thu 12-24 16:00-22:00"],
    ],
    ["Ongoing 9.00am - 9.00pm Sun Pavilion", []],
    ["Ongoing 9.00am - 9.00pm. Closed on Mondays", ["Thu 12-24 09:00-21:00"]],
  ])("keeps the sessions it had: %s", async (info, expected) => {
    expect((await scrape("2026-12-24", info)).shows).toEqual(expected);
  });

  // A new place would take the later shows off the site without a word.
  it.each([
    "Every Sat 8.00pm - 9.00pm Kingfisher Wetlands",
    "Daily 7.45pm Kingfisher Wetlands",
    "Ongoing Wed - Fri: 4.00pm - 10.00pm Kingfisher Wetlands",
    "Ongoing 9.00am - 9.00pm Kingfisher Wetlands",
  ])("is named in the digest when it is a week with a word more: %s", async (info) => {
    await scrape("2026-12-24", info);

    const warnings = drainStructureWarnings();
    expect(warnings).toEqual([
      {
        source: "gbtb",
        selector: "week without an end: Quick HIIT",
        detail:
          "only the next show is on the site, as the text says more than weekdays, hours and " +
          "a known place",
        sample: info,
        kind: "unwritten",
        count: 1,
      },
    ]);
    const { subject, text } = await renderHealthDigest({ structureWarnings: warnings });
    expect(subject).not.toContain("ACTION REQUIRED");
    expect(text).toContain(info);
  });

  it.each([
    "Every Thurs 7.30pm - 8.30pm Waterfront Plaza, Active Garden",
    "Every Sat, Sun &amp; PH 7.30pm West Lawn (next to Bayfront Plaza)",
    "Ongoing 9.00am - 9.00pm Cloud Forest",
    "Sat, 26 Dec 2026 8.00pm - 9.00pm Kingfisher Wetlands",
  ])("is not named there otherwise: %s", async (info) => {
    await scrape("2026-12-24", info);
    expect(drainStructureWarnings()).toEqual([]);
  });
});

// #868: the page says 2027 for a workshop of this weekend, and the site had it for next year.
it("a gbtb run with the weekdays of this year has its row and its sessions in this year", async () => {
  const { row, shows } = await scrape(
    "2026-12-25",
    '<span class="gbb-event">Sat, 26 Dec - Sun, 27 Dec 2027</span> <span class="gbb-hours">10.00am - 6.00pm</span> <span class="gbb-location">Australian Garden, Flower Dome</span>',
  );

  expect([row.start_time, row.end_time].map((time) => sgtDate(time!))).toEqual([
    "2026-12-26",
    "2026-12-27",
  ]);
  expect(shows).toEqual(["Sat 12-26 10:00-18:00", "Sun 12-27 10:00-18:00"]);
  expect(row._pendingOccurrences![0].date).toBe("2026-12-26");

  const { subject, text } = await renderHealthDigest({
    structureWarnings: drainStructureWarnings(),
  });
  expect(subject).not.toContain("ACTION REQUIRED");
  expect(text).toContain(
    "so the site has it in that year: Quick HIIT: Sat, 26 Dec - Sun, 27 Dec 2027",
  );
});
