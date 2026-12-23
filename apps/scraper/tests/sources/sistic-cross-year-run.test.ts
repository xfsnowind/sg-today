import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../src/lib/supabase.js", () => ({ supabase: {} }));
vi.mock("../../src/lib/upsert.js", () => ({
  upsertEvents: vi.fn().mockResolvedValue({ created: 0, updated: 0 }),
  upsertOccurrences: vi.fn().mockResolvedValue({ created: 0 }),
}));
vi.mock("../../src/lib/inline-autofix.js", () => ({
  applyDateAutoFix: vi.fn().mockResolvedValue(undefined),
  applyPriceAutoFix: vi.fn().mockResolvedValue(undefined),
  applyOccurrenceAutoFix: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("../../src/lib/deepseek-cache.js", () => ({
  getCachedDeepSeekDate: vi.fn().mockResolvedValue(null),
  putCachedDeepSeekDate: vi.fn().mockResolvedValue(undefined),
  hashRawText: (s: string, t: string) => `${s}:${t}`,
  CACHE_TTL_DAYS: 30,
}));

const mockFetch = vi.fn();
vi.stubGlobal("fetch", mockFetch);

import type { ScraperEvent } from "@sg-today/types";
import { enrichWithDetailTimes, generateSisticOccurrences } from "../../src/sources/sistic.js";

// SISTIC writes the year only at the end of a range, so a run that crosses New
// Year leaves its first day year-less: "Wed, 30 Dec - Sun, 14 Feb 2027" (#267,
// #268). 53 stored rows carry such a string, skyparknye1226 among them.
const serveDetail = (event_date: string, event_date_notes: string | null) =>
  mockFetch.mockImplementation(async (url: string) =>
    String(url).includes("/api/event-detail")
      ? {
          ok: true,
          json: async () => ({ event_date, event_date_notes, publish_end_date_time: null }),
        }
      : { ok: false, status: 404 },
  );

const running = (eventDate: string, start: string, end: string): ScraperEvent[] => [
  {
    title: "A show that crosses New Year",
    // Midnight UTC, the listing API's own start: this is what makes the event
    // a detail-enrichment candidate.
    start_time: start,
    end_time: end,
    category: ["theatre"],
    is_free: false,
    source: "sistic",
    source_id: "cross-year-run",
    raw_date_text: eventDate,
  },
];
const ALIAS = new Map([["cross-year-run", 0]]);

describe("SISTIC: a run that crosses New Year", () => {
  beforeEach(() => {
    // Saturday 2 Jan 2027, 09:00 SGT — the run has started.
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2027-01-02T01:00:00.000Z"));
  });
  afterEach(() => vi.useRealTimers());

  it("keeps a running show on the first day of its run, not the last", async () => {
    const eventDate = "Wed, 30 Dec - Sun, 14 Feb 2027";
    serveDetail(eventDate, null);
    const inserts = running(eventDate, "2026-12-30T00:00:00.000Z", "2027-02-14T00:00:00.000Z");

    await enrichWithDetailTimes(inserts, ALIAS);

    // The start used to be moved to 14 Feb 2027, the LAST day of the run, so
    // the show was listed on that one day and nowhere in between.
    expect(inserts[0].start_time).toBe("2026-12-30T00:00:00+08:00");
  });

  it("writes every weekly session of a run that started in the old year", async () => {
    const eventDate = "Sat, 05 Dec - Sat, 27 Feb 2027";
    serveDetail(eventDate, "<p>Every Saturday : 2PM - 3PM</p>");
    const inserts = running(eventDate, "2026-12-05T00:00:00.000Z", "2027-02-27T00:00:00.000Z");

    await generateSisticOccurrences(inserts, ALIAS);

    // 5 Dec used to be read as 5 Dec 2027, after the end of the run, and a
    // backwards window holds no Saturday: the event was stored with no session
    // at all and, with `is_recurring` unset, as one long block of days.
    expect(inserts[0].is_recurring).toBe(true);
    const dates = inserts[0]._pendingOccurrences!.map((o) => o.date);
    expect(dates[0]).toBe("2026-12-05");
    expect(dates[dates.length - 1]).toBe("2027-02-27");
    expect(inserts[0]._pendingOccurrences![0].start_time).toBe("14:00");
  });
});
