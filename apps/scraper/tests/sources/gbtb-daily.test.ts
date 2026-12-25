/**
 * A show that is on every day, with more shows on some days: "Daily 7.45pm & 8.45pm.
 * 27 Nov - 11 Dec 2026: Additional show at 9.35pm". The days with more shows were read as
 * the run of the event, so Garden Rhapsody was off the site from 11 December on (#681).
 * And a sight that says only "Ongoing 9.00am - 9.00pm": the owner decided on 2026-12-24
 * that the site lists it on every day.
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

import { applyDateAutoFix } from "../../src/lib/autofix/date-backstop.js";
import {
  drainStructureWarnings,
  resetStructureWarnings,
} from "../../src/lib/health/structure-warnings.js";
import { planUpsert } from "../../src/lib/store/upsert-plan.js";
import { scrapeGBTB } from "../../src/sources/gardens-by-the-bay.js";
import { takeUpserted } from "../helpers/upsert-capture.js";

const DAILY =
  '<p><span class="gbb-event">Daily</span></p>\n' +
  '<p><span class="gbb-hours">7.45pm &amp; 8.45pm<br />\n';
const PLACE = '</span></p>\n<p><span class="gbb-location">Supertree Grove</span></p>';

// The text stored on 2026-12-23, in the spans of the listing.
const RHAPSODY =
  DAILY +
  "27 Nov - 11 Dec 2026,&nbsp;28 - 30 Dec &amp; 31 Dec 2026 - 3 Jan 2027:&nbsp;Additional show at 9.35pm<br />\n" +
  "23 Dec - 27 Dec 2026:&nbsp;Additional shows at 7.10pm &amp; 9.35pm" +
  PLACE;

async function scrape(info: string): Promise<ScraperEvent> {
  mockFetch.mockImplementation(async () => ({
    ok: true,
    text: async () => "<html></html>",
    json: async () => ({
      items: [
        {
          title: "Garden Rhapsody",
          info,
          url: "/en/things-to-do/calendar-of-events/garden-rhapsody.html",
        },
      ],
      totalPages: 1,
      currentPageNum: 1,
      resultTotal: 1,
    }),
  }));
  await scrapeGBTB();
  const [row] = takeUpserted();
  return row;
}

/** The pattern that `upsertEvents` stores beside the row. */
function storedPattern(row: ScraperEvent) {
  const { requests } = planUpsert([row], {
    source: "gbtb",
    stored: new Map(),
    keywords: [],
    nowMs: Date.now(),
  });
  return requests[0][0].schedule_pattern;
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.useFakeTimers({ now: new Date("2026-12-24T03:00:00+08:00"), toFake: ["Date"] });
  db.reset();
});
afterEach(() => vi.useRealTimers());

describe("a gbtb show that is on every day", () => {
  const EVERY_DAY = ["19:45", "20:45"];
  it.each<[string, string, (day: string) => string[]]>([
    [
      // Until #868 the additional shows were not on the site at all.
      "with more shows on some days",
      RHAPSODY,
      (day) => {
        if (day <= "2026-12-27") return ["19:10", ...EVERY_DAY, "21:35"];
        return day <= "2027-01-03" ? [...EVERY_DAY, "21:35"] : EVERY_DAY;
      },
    ],
    ["with the same shows on every day", DAILY + PLACE, () => EVERY_DAY],
  ])("has its shows today and on each of the 31 days after: %s", async (_, info, showsOn) => {
    const row = await scrape(info);

    const shows = row._pendingOccurrences ?? [];
    const days = [...new Set(shows.map((o) => o.date))];
    expect(days).toHaveLength(32);
    expect([days[0], days[7], days.at(-1)]).toEqual(["2026-12-24", "2026-12-31", "2027-01-24"]);
    expect(shows).toEqual(
      days.flatMap((date) =>
        showsOn(date).map((start_time) => ({ date, start_time, end_time: null })),
      ),
    );
    expect(applyDateAutoFix).not.toHaveBeenCalled();
  });

  it.each([
    [
      "whose last days have no year of their own",
      "27 Nov - 25 Dec 2026, 28 - 30 Dec",
      ["2026-12-24", "2026-12-25", "2026-12-28", "2026-12-29", "2026-12-30"],
    ],
    ["on one day with its weekday", "Thu, 31 Dec 2026", ["2026-12-31"]],
    ["on a run with its weekdays", "Sat, 26 Dec - Sun, 27 Dec 2026", ["2026-12-26", "2026-12-27"]],
  ])("has additional shows %s", async (_, when, days) => {
    resetStructureWarnings();
    const row = await scrape(`${DAILY}${when}:&nbsp;Additional show at 9.35pm${PLACE}`);

    const more = row._pendingOccurrences!.filter((o) => o.start_time === "21:35");
    expect(more.map((o) => o.date)).toEqual(days);
    expect(drainStructureWarnings()).toEqual([]);
  });

  it("reports additional shows whose days it cannot read, and keeps the others", async () => {
    resetStructureWarnings();
    const MORE = "28 - 30 Dec:&nbsp;Additional show at 9.35pm";
    const row = await scrape(DAILY + MORE + PLACE);

    const starts = new Set(row._pendingOccurrences?.map((o) => o.start_time));
    expect([...starts]).toEqual(EVERY_DAY);
    expect(drainStructureWarnings()).toMatchObject([
      {
        source: "gbtb",
        selector: "additional shows: Garden Rhapsody",
        kind: "unwritten",
        sample: expect.stringContaining("28 - 30 Dec"),
      },
    ]);
  });

  // With an end weeks away the site takes the row for an exhibition. With a pattern
  // both cards of a day print "Daily" in place of the time of their show.
  it("has no end, and leaves the time to each of a day's two shows", async () => {
    const row = await scrape(RHAPSODY);

    expect(row).toMatchObject({
      is_recurring: true,
      start_time: "2026-12-24T19:45:00+08:00",
      end_time: null,
    });
    expect(storedPattern(row)).toBeNull();
  });

  it.each([
    ["Daily", "Flower Dome"],
    // Cloud Forest, as stored on 2026-12-23. It was on the day of the scrape only.
    ["Ongoing", "Cloud Forest"],
  ])("has its opening hours on every day, and in the pattern: %s", async (event, place) => {
    const row = await scrape(
      `<p><span class="gbb-event">${event}</span></p>\n<p><span class="gbb-hours">9.00am - 9.00pm</span></p>\n \n<p><span class="gbb-location">${place}</span></p>`,
    );

    // The abandoned-row check keeps a recurring row, whatever its own end.
    expect(row).toMatchObject({
      is_recurring: true,
      start_time: "2026-12-24T09:00:00+08:00",
      end_time: "2026-12-24T21:00:00+08:00",
    });
    expect(row._pendingOccurrences![0]).toEqual({
      date: "2026-12-24",
      start_time: "09:00",
      end_time: "21:00",
    });

    expect(row._pendingOccurrences).toHaveLength(32);
    expect(row._pendingOccurrences![31]).toEqual({
      date: "2027-01-24",
      start_time: "09:00",
      end_time: "21:00",
    });
    expect(storedPattern(row)).toEqual({
      repeatFrequency: "P1D",
      scheduleTimezone: "Asia/Singapore",
      startTime: "09:00",
      endTime: "21:00",
    });
  });
});
