/**
 * GBTB golden-fixture tests (Improvement Roadmap I7).
 *
 * Pins the parser output for representative listing-API payloads. The
 * fixtures live as JSON because GBTB's calendar-of-events endpoint returns
 * `{ items: [...] }`; the parser only reads `info` (HTML fragment),
 * `note`, `url`, image paths, etc., so a JSON fixture is the minimal
 * faithful capture of what `scrapeGBTB` actually consumes.
 *
 * Edge cases captured here:
 *   - listing-multi-weekday-recurring: date range + weekly recurrence prose
 *     (the `Every Friday to Sunday` shape that drives `is_recurring`).
 *   - listing-until-date: GBTB's "Until DD Mon YYYY" phrasing once a
 *     long-running exhibition has opened. The scraper must surface a
 *     start_time that matches the end-date when no prior DB row exists.
 *   - listing-single-date: free single-night show. Pins is_free=true via
 *     the "free / no tickets required" note text.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { loadJsonFixture } from "../fixtures/_helpers/load.js";

vi.mock("../../src/lib/store/supabase.js", () => {
  const chain = {
    eq: () => chain,
    single: () => Promise.resolve({ data: null }),
    maybeSingle: () => Promise.resolve({ data: null }),
  };
  return {
    supabase: { from: () => ({ select: () => chain }) },
  };
});
vi.mock("../../src/lib/store/upsert.js", () => ({
  upsertEvents: vi.fn().mockResolvedValue({ created: 0, updated: 0 }),
  upsertOccurrences: vi.fn().mockResolvedValue({ created: 0 }),
}));
vi.mock("../../src/lib/autofix/inline-autofix.js", () => ({
  applyDateAutoFix: vi.fn().mockResolvedValue(undefined),
}));

const mockFetch = vi.fn();
vi.stubGlobal("fetch", mockFetch);

import { upsertEvents } from "../../src/lib/store/upsert.js";
import { scrapeGBTB } from "../../src/sources/gardens-by-the-bay.js";

type GBTBFixture = {
  items: Array<Record<string, unknown>>;
  totalPages: number;
  currentPageNum: number;
  resultTotal: number;
};

type InsertedEvent = {
  title: string;
  source_id: string;
  start_time: string;
  end_time: string | null;
  is_free: boolean;
  is_recurring?: boolean;
  category: string[];
  raw_date_text?: string | null;
  source_url?: string | null;
};

function mockListing(fixture: GBTBFixture) {
  mockFetch.mockImplementation(async (url: string) => {
    if (url.includes("calendar-of-events/_jcr_content")) {
      return { ok: true, json: async () => fixture };
    }
    // Detail page enrichment — return empty HTML so no price gets written.
    return { ok: true, text: async () => "<html></html>" };
  });
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("gbtb golden fixtures", () => {
  it("parses date-range + free + recurring shapes from listing-multi-weekday-recurring", async () => {
    const fixture = loadJsonFixture<GBTBFixture>(
      "gbtb",
      "listing-multi-weekday-recurring-2026-06-21.json",
    );
    mockListing(fixture);

    const result = await scrapeGBTB();

    expect(result.found).toBe(3);
    expect(upsertEvents).toHaveBeenCalledTimes(1);

    const inserted = (upsertEvents as ReturnType<typeof vi.fn>).mock.calls[0][0] as InsertedEvent[];

    const byTitle = (t: string) => inserted.find((e) => e.title === t)!;

    // Date range — start anchored to series start DATE + opening hour in SGT.
    const sakura = byTitle("Sakura Matsuri");
    expect(sakura.source_id).toBe("sakura");
    expect(sakura.start_time).toMatch(/^2026-03-13T(?:01:00:00\.000Z|09:00:00\+08:00)/);
    expect(sakura.end_time).toMatch(/^2026-04-15T(?:13:00:00\.000Z|21:00:00\+08:00)/);
    expect(sakura.is_free).toBe(false);
    expect(sakura.raw_date_text).toBeTruthy();

    // Single date + "Free admission" in note flips is_free.
    const midAutumn = byTitle("Mid-Autumn Festival");
    expect(midAutumn.start_time).toMatch(/^2026-09-20T(?:10:00:00\.000Z|18:00:00\+08:00)/);
    expect(midAutumn.is_free).toBe(true);

    // Date range with weekly cadence — note carries "Every Friday to Sunday".
    const orchid = byTitle("Orchid Show");
    expect(orchid.source_id).toBe("orchid-show");
    expect(orchid.start_time).toContain("2026-05-01");
    expect(orchid.end_time).toContain("2026-06-30");
  });

  it("collapses 'Until DD Mon YYYY' to end-date when no DB row exists", async () => {
    const fixture = loadJsonFixture<GBTBFixture>("gbtb", "listing-until-date-2026-06-21.json");
    mockListing(fixture);

    await scrapeGBTB();
    const inserted = (upsertEvents as ReturnType<typeof vi.fn>).mock.calls[0][0] as InsertedEvent[];

    const sgf = inserted[0];
    expect(sgf.title).toBe("Singapore Garden Festival");
    // No prior DB row → both start_time and end_time collapse to the end-date.
    expect(sgf.start_time).toBe("2026-06-30T00:00:00.000Z");
    expect(sgf.end_time).toBe("2026-06-30T00:00:00.000Z");
  });

  it("flags is_free=true on the 'no tickets required' single-date shape", async () => {
    const fixture = loadJsonFixture<GBTBFixture>("gbtb", "listing-single-date-2026-06-21.json");
    mockListing(fixture);

    await scrapeGBTB();
    const inserted = (upsertEvents as ReturnType<typeof vi.fn>).mock.calls[0][0] as InsertedEvent[];

    const rhapsody = inserted[0];
    expect(rhapsody.title).toBe("Garden Rhapsody");
    expect(rhapsody.source_id).toBe("garden-rhapsody");
    expect(rhapsody.start_time).toMatch(/^2026-05-04T(?:11:45:00\.000Z|19:45:00\+08:00)/);
    expect(rhapsody.end_time).toMatch(/^2026-05-04T(?:12:15:00\.000Z|20:15:00\+08:00)/);
    expect(rhapsody.is_free).toBe(true);
  });
});
