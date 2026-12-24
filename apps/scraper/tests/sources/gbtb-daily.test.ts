/**
 * A show that is on every day, with more shows on some days: "Daily 7.45pm & 8.45pm.
 * 27 Nov - 11 Dec 2026: Additional show at 9.35pm". The days with more shows were read as
 * the run of the event, so Garden Rhapsody was off the site from 11 December on (#681).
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
    onSaleColumns: false,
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
  it.each([
    ["with more shows on some days", RHAPSODY],
    ["with the same shows on every day", DAILY + PLACE],
  ])("has its shows today and on each of the 29 days after: %s", async (_, info) => {
    const row = await scrape(info);

    const shows = row._pendingOccurrences ?? [];
    const days = [...new Set(shows.map((o) => o.date))];
    expect(days).toHaveLength(30);
    expect([days[0], days[7], days.at(-1)]).toEqual(["2026-12-24", "2026-12-31", "2027-01-22"]);
    for (const day of days) {
      expect(shows.filter((o) => o.date === day)).toEqual([
        { date: day, start_time: "19:45", end_time: null },
        { date: day, start_time: "20:45", end_time: null },
      ]);
    }
    expect(applyDateAutoFix).not.toHaveBeenCalled();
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

  it("has its opening hours in the pattern", async () => {
    const row = await scrape(
      '<span class="gbb-event">Daily</span> <span class="gbb-hours">9.00am - 9.00pm</span> <span class="gbb-location">Flower Dome</span>',
    );

    expect(row._pendingOccurrences).toHaveLength(30);
    expect(row._pendingOccurrences![29]).toEqual({
      date: "2027-01-22",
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
