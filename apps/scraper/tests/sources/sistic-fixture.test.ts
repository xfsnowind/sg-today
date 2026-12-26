/**
 * SISTIC golden-fixture tests (Improvement Roadmap I7), run through the whole
 * source: each fixture is the events API's listing page, `scrapeSistic` reads
 * it with the real date pipeline (`extractDateTime`, the SISTIC handler,
 * `parseDateField`), and the rows it hands to `upsertEvents` are asserted.
 * Event-detail requests answer 404, so no detail time is lifted and the dates
 * are the listing's own. The clock is the fixtures' day, 21 June 2026.
 *
 * Edge cases captured:
 *   - 2-day concert with structured dates + range event_date.
 *   - Year-boundary run "30 Dec - 14 Feb 2027": start 2026, end 2027.
 *   - Audit 2026-06-21: year-inference bug. event_date prose
 *     "22 Aug - 23 Aug 2026" used to land as `year+1` because the
 *     end-anchored inference fired before the structured start_date
 *     was consulted. The fix preserves the structured year.
 *   - Yearless single date with a time tail: "Fri, 28 Sep 2026, 7:30pm"
 *     — the time tail is the detail-API's job; the listing-API parse
 *     must surface a real 2026-09-28 date from start_date.
 *   - Free community day: min_price "0" and "Free admission".
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { loadFixture } from "../fixtures/_helpers/load.js";

const db = await vi.hoisted(async () => {
  vi.stubEnv("DEEPSEEK_API_KEY", "");
  const { fakeSupabase } = await import("../helpers/supabase-fake.js");
  return fakeSupabase();
});
vi.mock("../../src/lib/store/supabase.js", () => ({ supabase: db.client }));
vi.mock("../../src/lib/store/upsert.js", () => import("../helpers/upsert-capture.js"));

import { takeUpserted } from "../helpers/upsert-capture.js";
import { scrapeSistic } from "../../src/sources/sistic.js";

const LISTING = "https://cms.sistic.com.sg/sistic/docroot/api/events?client=1&first=0&limit=30";

/** Serve `fixture` as the listing's first page; every detail request answers 404. */
async function scrapeFixture(fixture: string) {
  const listing = loadFixture("sistic", fixture);
  vi.stubGlobal("fetch", async (url: string) =>
    url === LISTING ? new Response(listing) : new Response("", { status: 404 }),
  );
  await scrapeSistic();
  return takeUpserted().map((e) => ({
    source_id: e.source_id,
    start_time: e.start_time,
    end_time: e.end_time,
    is_free: e.is_free,
    price_min: e.price_min,
    price_max: e.price_max,
  }));
}

beforeEach(() => {
  db.reset();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-06-21T04:00:00Z"));
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("sistic golden fixtures", () => {
  // The date pipeline answers these listings before parseDateField does, so
  // each date is SGT midnight ("+08:00"); the calendar days are the regression
  // cases' own.
  it("keeps each listing's dates, price and free flag through scrapeSistic", async () => {
    expect(await scrapeFixture("api-event-list-2026-06-21.json")).toEqual([
      // The Symphony's 15-16 May run ended before 21 June: not written.
      {
        source_id: "free-community-open-day",
        start_time: "2026-06-28T00:00:00+08:00",
        end_time: null,
        is_free: true,
        price_min: null,
        price_max: null,
      },
      // Year boundary "30 Dec - 14 Feb 2027": the start stays in 2026.
      {
        source_id: "year-boundary-run",
        start_time: "2026-12-30T00:00:00+08:00",
        end_time: "2027-02-14T00:00:00+08:00",
        is_free: false,
        price_min: 65,
        price_max: 120,
      },
      // Audit 2026-06-21: the structured 2026 year wins; Aug does not roll to 2027.
      {
        source_id: "year-inference-decoy",
        start_time: "2026-08-22T00:00:00+08:00",
        end_time: "2026-08-23T00:00:00+08:00",
        is_free: false,
        price_min: 55,
        price_max: 85,
      },
    ]);
  });

  it("reads a 2-day range from the structured start_date + end_date", async () => {
    vi.setSystemTime(new Date("2026-05-01T04:00:00Z"));
    const [symphony] = await scrapeFixture("api-event-list-2026-06-21.json");
    expect(symphony).toEqual({
      source_id: "symphony-orchestra-spring-concert",
      start_time: "2026-05-15T00:00:00+08:00",
      end_time: "2026-05-16T00:00:00+08:00",
      is_free: false,
      price_min: 45,
      price_max: 180,
    });
  });

  it("takes a yearless date with a time tail from the structured start_date", async () => {
    expect(await scrapeFixture("api-yearless-event-date-2026-06-21.json")).toEqual([
      {
        source_id: "showcase-yearless",
        start_time: "2026-09-28T00:00:00+08:00",
        end_time: "2026-09-28T00:00:00+08:00",
        is_free: false,
        price_min: 50,
        price_max: 90,
      },
    ]);
  });
});
