/**
 * A weekly show whose hours are different for a period: "Every Sat, Sun & Mon 8pm. From
 * 27 Nov 2026 - 3 Jan 2027: 9.05pm". The last day of the period stands beside a time and
 * was read as the only show, so Borealis was on the site on 3 Jan and on no other day (#662).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ScraperEvent } from "@sg-today/types";

const db = await vi.hoisted(async () => {
  const { fakeSupabase } = await import("../helpers/supabase-fake.js");
  return fakeSupabase();
});
vi.mock("../../src/lib/store/supabase.js", () => ({ supabase: db.client }));
vi.mock("../../src/lib/store/upsert.js", () => ({
  upsertEvents: vi.fn().mockResolvedValue({ created: 0, updated: 0 }),
  upsertOccurrences: vi.fn().mockResolvedValue({ created: 0 }),
}));
vi.mock("../../src/lib/autofix/date-backstop.js", () => ({
  applyDateAutoFix: vi.fn().mockResolvedValue(undefined),
}));

const mockFetch = vi.fn();
vi.stubGlobal("fetch", mockFetch);

import { parseOccurrenceText } from "../../src/lib/occurrences/occurrence-text-parser.js";
import { upsertEvents } from "../../src/lib/store/upsert.js";
import { scrapeGBTB } from "../../src/sources/gardens-by-the-bay.js";

// The text stored on 2026-12-23, in the spans of the listing.
const BOREALIS =
  '<p><span class="gbb-event">Every Sat, Sun &amp; Mon</span></p>\n' +
  '<p><span class="gbb-hours">8.00pm - 8.30pm<br />\n' +
  "From 27 Nov 2026 - 3 Jan 2027:&nbsp;9.05pm - 9.20pm</span></p>\n" +
  '<p><span class="gbb-location">Supertree Grove</span></p>';

async function scrape(info: string): Promise<ScraperEvent> {
  mockFetch.mockImplementation(async () => ({
    ok: true,
    text: async () => "<html></html>",
    json: async () => ({
      items: [
        { title: "Borealis", info, url: "/en/things-to-do/calendar-of-events/borealis.html" },
      ],
      totalPages: 1,
      currentPageNum: 1,
      resultTotal: 1,
    }),
  }));
  await scrapeGBTB();
  const [[row]] = vi.mocked(upsertEvents).mock.calls[0];
  return row;
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.useFakeTimers({ now: new Date("2026-12-23T03:00:00+08:00"), toFake: ["Date"] });
  db.reset();
});
afterEach(() => vi.useRealTimers());

describe("a weekly show with other hours for a period", () => {
  it("has a show on every Saturday, Sunday and Monday of the period, at its hours", async () => {
    const row = await scrape(BOREALIS);

    const shows = row._pendingOccurrences!;
    expect(shows.map((o) => o.date)).toEqual([
      ...["2026-11-28", "2026-11-29", "2026-11-30", "2026-12-05", "2026-12-06", "2026-12-07"],
      ...["2026-12-12", "2026-12-13", "2026-12-14", "2026-12-19", "2026-12-20", "2026-12-21"],
      ...["2026-12-26", "2026-12-27", "2026-12-28", "2027-01-02", "2027-01-03"],
    ]);
    expect(new Set(shows.map((o) => `${o.start_time}-${o.end_time}`))).toEqual(
      new Set(["21:05-21:20"]),
    );
  });

  // Without a weekly pattern the site takes a gbtb run of weeks for an exhibition.
  it("keeps its weekdays as the pattern", () => {
    const text = "Every Sat, Sun & Mon 8pm - 8.30pm From 27 Nov 2026 - 3 Jan 2027: 9.05pm - 9.20pm";
    expect(parseOccurrenceText(text, text)!.schedulePattern).toEqual({
      repeatFrequency: "P1W",
      byDay: ["SU", "MO", "SA"],
      scheduleTimezone: "Asia/Singapore",
      startTime: "21:05",
      endTime: "21:20",
    });
  });

  // A caller has bounds of its own, and they can be wider than the period.
  it.each([
    ["27 Nov 2026 - 3 Jan 2027", "2026-11-27"],
    ["Fri, 27 Nov - Sun, 3 Jan 2027", "2026-11-27"],
    ["1 Jan - 3 Jan 2027", "2027-01-01"],
  ])("stays inside the period: %s", (period, startDate) => {
    const text = `Every Sat 8pm - 9pm From ${period}: 9.05pm`;
    expect(parseOccurrenceText(text, text)).toMatchObject({ startDate, endDate: "2027-01-03" });
  });

  const SHOW_ON_3_JAN = { date: "2027-01-03", start_time: "21:05", end_time: null };
  it.each([
    // A dated show beside the weekly ones is a show.
    ["Every Sat 8pm - 9pm 3 Jan 2027: 9.05pm", undefined, []],
    // The run is longer than the period: its other weeks keep the first hours.
    [
      "Every Sat 8pm - 9pm From 27 Nov 2026 - 3 Jan 2027: 9.05pm",
      "Sat, 03 Oct - Sat, 27 Feb 2027",
      [],
    ],
    // More dates behind the period have hours of their own.
    [
      "Every Sat 8pm From 27 Nov 2026 - 3 Jan 2027: 9.05pm From 4 Jan 2027 - 31 Jan 2027: 7pm",
      undefined,
      [{ date: "2027-01-31", start_time: "19:00", end_time: null }],
    ],
    [
      "Every Sat 8pm From 27 Nov 2026 - 3 Jan 2027: 9.05pm 7 Jan 2027: 10pm",
      undefined,
      [{ date: "2027-01-07", start_time: "22:00", end_time: null }],
    ],
  ])("leaves another text to the patterns: %s", (notes, eventDate, more) => {
    expect(parseOccurrenceText(notes, eventDate ?? notes)).toEqual({
      occurrences: [SHOW_ON_3_JAN, ...more],
    });
  });
});
