import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("../../src/lib/supabase.js", () => ({
  supabase: {
    from: () => ({
      select: () => ({
        eq: () => ({
          eq: () => ({
            single: () => Promise.resolve({ data: null }),
          }),
        }),
      }),
    }),
  },
}));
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
vi.mock("../../src/lib/deepseek-stats.js", () => ({
  recordDateCall: vi.fn(),
  recordDateCacheHit: vi.fn(),
  recordPriceCall: vi.fn(),
  recordCategoryCall: vi.fn(),
  getStats: vi.fn(),
  resetStats: vi.fn(),
}));

const mockShouldGenerate = vi.fn().mockReturnValue(false);
const mockParseOccurrenceText = vi.fn().mockReturnValue(null);
const mockGenerateOccurrences = vi.fn().mockReturnValue([]);

vi.mock("../../src/lib/occurrence-classifier.js", () => ({
  shouldGenerateOccurrences: (...args: unknown[]) => mockShouldGenerate(...args),
}));
vi.mock("../../src/lib/occurrence-text-parser.js", () => ({
  parseOccurrenceText: (...args: unknown[]) => mockParseOccurrenceText(...args),
}));
vi.mock("../../src/lib/occurrence-generator.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../src/lib/occurrence-generator.js")>();
  return {
    ...actual,
    generateOccurrences: (...args: unknown[]) => mockGenerateOccurrences(...args),
  };
});

const mockFetch = vi.fn();
vi.stubGlobal("fetch", mockFetch);

import { upsertEvents } from "../../src/lib/upsert.js";
import { applyDateAutoFix } from "../../src/lib/inline-autofix.js";
import { scrapeOnePA } from "../../src/sources/onepa.js";

function makeOnePAResponse(results: Record<string, unknown>[]): {
  success: boolean;
  message: null;
  data: { results: Record<string, unknown>[] };
} {
  return {
    success: true,
    message: null,
    data: { results },
  };
}

const sampleResults = [
  {
    eventId: "EVT-001",
    title: "Yoga in the Park",
    outlet: "Tampines CC",
    startDate: "15 Apr 2026",
    sessionTime: "9:00 AM - 10:00 AM",
    price: { minPrice: 0, maxPrice: 0 },
    productUrl: "/events/yoga-in-the-park",
    share: {
      image: "https://onepa.gov.sg/images/yoga.jpg",
      description: "Free yoga session for all ages",
    },
    totalVacancies: 30,
    availableVacancies: 10,
    isRegistrationOpen: true,
  },
  {
    eventId: "EVT-002",
    title: "Kids Art Workshop",
    outlet: "Bishan CC",
    startDate: "20 Apr 2026 - 30 Jun 2026",
    sessionTime: "2:00 PM - 4:00 PM",
    price: { minPrice: 10, maxPrice: 20 },
    productUrl: "https://www.onepa.gov.sg/events/kids-art-workshop",
    share: {
      image: "https://onepa.gov.sg/images/art.jpg",
      description: "Art workshop for children",
    },
    totalVacancies: 20,
    availableVacancies: 5,
    isRegistrationOpen: true,
  },
];

beforeEach(() => {
  vi.clearAllMocks();
  // Clear DEEPSEEK_API_KEY to avoid DeepSeek enrichment path
  delete process.env.DEEPSEEK_API_KEY;
});

describe("scrapeOnePA", () => {
  it("scrapes events successfully and calls upsertEvents with correct shape", async () => {
    // First keyword "event" page 1 returns results, page 2 returns empty
    // Other keywords return empty on page 1
    let callCount = 0;
    mockFetch.mockImplementation(async () => {
      callCount++;
      // First call returns sample data, rest return empty
      if (callCount === 1) {
        return {
          ok: true,
          json: async () => makeOnePAResponse(sampleResults),
        };
      }
      return {
        ok: true,
        json: async () => makeOnePAResponse([]),
      };
    });

    const result = await scrapeOnePA();

    expect(result.found).toBe(2);
    expect(upsertEvents).toHaveBeenCalledTimes(1);

    const insertedEvents = (upsertEvents as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(insertedEvents).toHaveLength(2);

    // Verify first event shape
    const ev1 = insertedEvents[0];
    expect(ev1.title).toBe("Yoga in the Park");
    expect(ev1.source).toBe("onepa");
    expect(ev1.source_id).toBe("EVT-001");
    expect(ev1.start_time).toContain("2026-04-15");
    expect(ev1.start_time).toContain("09:00:00+08:00");
    expect(ev1.end_time).toContain("10:00:00+08:00");
    expect(ev1.is_free).toBe(true); // "Free" in description
    expect(ev1.image_url).toBe("https://onepa.gov.sg/images/yoga.jpg");
    expect(ev1.source_url).toBe("https://www.onepa.gov.sg/events/yoga-in-the-park");
    expect(ev1.ticket_url).toBe(ev1.source_url);
    expect(ev1.description).toContain("Tampines CC");
    expect(ev1.raw_date_text).toBe("15 Apr 2026 9:00 AM - 10:00 AM");
    expect(ev1.is_sold_out).toBe(false);
    expect(Array.isArray(ev1.category)).toBe(true);

    // Verify second event — date range + absolute URL
    const ev2 = insertedEvents[1];
    expect(ev2.title).toBe("Kids Art Workshop");
    expect(ev2.source_id).toBe("EVT-002");
    expect(ev2.start_time).toContain("2026-04-20");
    expect(ev2.end_time).toContain("2026-06-30");
    expect(ev2.source_url).toBe("https://www.onepa.gov.sg/events/kids-art-workshop");
  });

  // PR 6c — extraction_fallback flag retired. The list-API-bottoming-out
  // path no longer stamps a cron-retry marker; the scraper instead calls
  // applyDateAutoFix inline before upsertEvents (mirrors GBTB / NParks /
  // SportsHub).
  it("leaves review_status null when list API has no startDate", async () => {
    const noDateItem = [
      {
        eventId: "EVT-NODATE",
        title: "Mystery Workshop",
        outlet: "Tampines CC",
        startDate: null, // Missing → scraper falls back to today's ISO
        sessionTime: null,
        price: { minPrice: 0, maxPrice: 0 },
        productUrl: "/events/mystery",
        share: { description: "TBD" },
        totalVacancies: 10,
        availableVacancies: 10,
        isRegistrationOpen: true,
      },
    ];

    let callCount = 0;
    mockFetch.mockImplementation(async () => {
      callCount++;
      if (callCount === 1) return { ok: true, json: async () => makeOnePAResponse(noDateItem) };
      // detail-page enrichment fetch returns plain HTML with no inline JSON
      if (callCount === 2) return { ok: true, text: async () => "<html><body></body></html>" };
      return { ok: true, json: async () => makeOnePAResponse([]) };
    });

    await scrapeOnePA();
    const inserted = (upsertEvents as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(inserted[0].review_status ?? null).toBeNull();
  });

  it("leaves review_status null when list API has a usable startDate", async () => {
    let callCount = 0;
    mockFetch.mockImplementation(async () => {
      callCount++;
      if (callCount === 1)
        return { ok: true, json: async () => makeOnePAResponse([sampleResults[0]]) };
      if (callCount === 2) return { ok: true, text: async () => "<html><body></body></html>" };
      return { ok: true, json: async () => makeOnePAResponse([]) };
    });

    await scrapeOnePA();
    const inserted = (upsertEvents as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(inserted[0].review_status ?? null).toBeNull();
  });

  // PR 6c follow-up — verify the scraper actually wires applyDateAutoFix.
  // The retired "extraction_fallback" review_status used to route bottomed-out
  // events to the 5:00 SGT cron; now the scraper itself must call
  // applyDateAutoFix inline so DeepSeek gets a shot during the scrape.
  it("calls applyDateAutoFix exactly once when list API has no startDate", async () => {
    const noDateItem = [
      {
        eventId: "EVT-NODATE-AUTOFIX",
        title: "Mystery Workshop",
        outlet: "Tampines CC",
        startDate: null,
        sessionTime: null,
        price: { minPrice: 0, maxPrice: 0 },
        productUrl: "/events/mystery-autofix",
        share: { description: "TBD" },
        totalVacancies: 10,
        availableVacancies: 10,
        isRegistrationOpen: true,
      },
    ];

    let callCount = 0;
    mockFetch.mockImplementation(async () => {
      callCount++;
      if (callCount === 1) return { ok: true, json: async () => makeOnePAResponse(noDateItem) };
      if (callCount === 2) return { ok: true, text: async () => "<html><body></body></html>" };
      return { ok: true, json: async () => makeOnePAResponse([]) };
    });

    await scrapeOnePA();

    const autoFixMock = applyDateAutoFix as ReturnType<typeof vi.fn>;
    expect(autoFixMock).toHaveBeenCalledTimes(1);
    expect(autoFixMock.mock.calls[0][0].source_id).toBe("EVT-NODATE-AUTOFIX");
    expect(autoFixMock.mock.calls[0][1]).toBe("onepa");
  });

  it("does not call applyDateAutoFix when list API supplies a usable startDate", async () => {
    let callCount = 0;
    mockFetch.mockImplementation(async () => {
      callCount++;
      if (callCount === 1)
        return { ok: true, json: async () => makeOnePAResponse([sampleResults[0]]) };
      if (callCount === 2) return { ok: true, text: async () => "<html><body></body></html>" };
      return { ok: true, json: async () => makeOnePAResponse([]) };
    });

    await scrapeOnePA();

    expect(applyDateAutoFix).not.toHaveBeenCalled();
  });

  // Fix D + A — when the list API has no startDate but the detail page's
  // inline `sessions` JSON yields a real start_time, the event must be
  // removed from the autofix Set so DeepSeek doesn't overwrite the
  // recovered time with a (potentially less accurate) guess. This also
  // prevents double-DeepSeek invocation when a partial recovery sets
  // end_time to a far-future date that would otherwise satisfy the
  // existing `stillMultiDay > 7 days` block AND the autofix loop.
  it("does not call applyDateAutoFix when detail-page sessions extraction recovers start_time", async () => {
    const noDateItem = [
      {
        eventId: "EVT-RECOVERED",
        title: "Recovered Workshop",
        outlet: "Tampines CC",
        startDate: null,
        sessionTime: null,
        price: { minPrice: 0, maxPrice: 0 },
        productUrl: "/events/recovered",
        share: { description: "Recovered via sessions blob" },
        totalVacancies: 10,
        availableVacancies: 10,
        isRegistrationOpen: true,
      },
    ];

    // Detail page HTML embeds inline JSON sessions blob that
    // extractOnepaSessions + parseSessionDate + parseSessionTime can
    // recover a real date+time from.
    const detailHtml = `<html><body><script>
      window.__data = {"sessions":[{"date":"17 Apr 2026","time":"9:00 AM - 10:00 AM"}]};
    </script></body></html>`;

    let firstListServed = false;
    mockFetch.mockImplementation(async (url: string) => {
      const urlStr = String(url);
      // Detail page = anything ending in /events/recovered (no query
      // params from pacesapi/eventsearch).
      if (urlStr.includes("pacesapi/eventsearch")) {
        if (!firstListServed) {
          firstListServed = true;
          return { ok: true, json: async () => makeOnePAResponse(noDateItem) };
        }
        return { ok: true, json: async () => makeOnePAResponse([]) };
      }
      return { ok: true, text: async () => detailHtml };
    });

    await scrapeOnePA();

    expect(applyDateAutoFix).not.toHaveBeenCalled();
  });

  it("returns zeros when no events found", async () => {
    mockFetch.mockResolvedValue({
      ok: true,
      json: async () => makeOnePAResponse([]),
    });

    const result = await scrapeOnePA();

    expect(result).toEqual({ found: 0, created: 0, updated: 0 });
    expect(upsertEvents).not.toHaveBeenCalled();
  });

  it("handles HTTP errors gracefully", async () => {
    mockFetch.mockResolvedValue({
      ok: false,
      status: 500,
    });

    const result = await scrapeOnePA();

    // All keywords fail on first page, so no events collected
    expect(result).toEqual({ found: 0, created: 0, updated: 0 });
    expect(upsertEvents).not.toHaveBeenCalled();
  });

  it("handles network failure gracefully", async () => {
    mockFetch.mockRejectedValue(new Error("Network error"));

    const result = await scrapeOnePA();

    expect(result).toEqual({ found: 0, created: 0, updated: 0 });
    expect(upsertEvents).not.toHaveBeenCalled();
  });

  it("skips junk entries like facility rentals and test events", async () => {
    const junkResults = [
      { eventId: "JUNK-1", title: "Facility Rental - Hall A" },
      { eventId: "JUNK-2", title: "Not Event placeholder" },
      { eventId: "JUNK-3", title: "Test Event 123" },
      { eventId: "JUNK-4", title: "Facility Access Pass" },
      {
        eventId: "GOOD-1",
        title: "Cooking Class",
        startDate: "15 Apr 2026",
        outlet: "Bishan CC",
      },
    ];

    let callCount = 0;
    mockFetch.mockImplementation(async () => {
      callCount++;
      if (callCount === 1) {
        return { ok: true, json: async () => makeOnePAResponse(junkResults) };
      }
      return { ok: true, json: async () => makeOnePAResponse([]) };
    });

    const result = await scrapeOnePA();

    expect(result.found).toBe(1);
    const inserted = (upsertEvents as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(inserted[0].title).toBe("Cooking Class");
  });

  it("deduplicates events across keywords", async () => {
    const sameEvent = [
      {
        eventId: "DEDUP-1",
        title: "Music Night",
        startDate: "20 Apr 2026",
        outlet: "Pasir Ris CC",
      },
    ];

    // Return the same event for every keyword page 1
    mockFetch.mockImplementation(async () => ({
      ok: true,
      json: async () => makeOnePAResponse(sameEvent),
    }));

    const result = await scrapeOnePA();

    // Should only have 1 event despite appearing in multiple keyword results
    expect(result.found).toBe(1);
  });

  it("marks sold-out events correctly", async () => {
    const soldOutResults = [
      {
        eventId: "SOLD-1",
        title: "Popular Concert",
        startDate: "15 Apr 2026",
        totalVacancies: 100,
        availableVacancies: 0,
        isRegistrationOpen: true,
      },
    ];

    let callCount = 0;
    mockFetch.mockImplementation(async () => {
      callCount++;
      if (callCount === 1) {
        return { ok: true, json: async () => makeOnePAResponse(soldOutResults) };
      }
      return { ok: true, json: async () => makeOnePAResponse([]) };
    });

    const result = await scrapeOnePA();
    expect(result.found).toBe(1);
    const inserted = (upsertEvents as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(inserted[0].is_sold_out).toBe(true);
  });

  it("marks sold-out when isRegistrationOpen is false", async () => {
    const closedRegResults = [
      {
        eventId: "CLOSED-1",
        title: "Closed Registration Event",
        startDate: "15 Apr 2026",
        totalVacancies: 50,
        availableVacancies: 20,
        isRegistrationOpen: false,
      },
    ];

    let callCount = 0;
    mockFetch.mockImplementation(async () => {
      callCount++;
      if (callCount === 1) {
        return { ok: true, json: async () => makeOnePAResponse(closedRegResults) };
      }
      return { ok: true, json: async () => makeOnePAResponse([]) };
    });

    const result = await scrapeOnePA();
    expect(result.found).toBe(1);
    const inserted = (upsertEvents as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(inserted[0].is_sold_out).toBe(true);
  });

  it("sets end_time to endDateObj ISO when no session time but has end date", async () => {
    const dateRangeNoSession = [
      {
        eventId: "RANGE-NO-SESSION",
        title: "Long Exhibition",
        startDate: "15 Apr 2026 - 30 Jun 2026",
        // No sessionTime
        outlet: "Art Centre",
      },
    ];

    let callCount = 0;
    mockFetch.mockImplementation(async () => {
      callCount++;
      if (callCount === 1) {
        return { ok: true, json: async () => makeOnePAResponse(dateRangeNoSession) };
      }
      return { ok: true, json: async () => makeOnePAResponse([]) };
    });

    const result = await scrapeOnePA();
    expect(result.found).toBe(1);
    const inserted = (upsertEvents as ReturnType<typeof vi.fn>).mock.calls[0][0];
    // end_time should be set to the end date ISO string (midnight marker)
    expect(inserted[0].end_time).toBeTruthy();
    expect(inserted[0].end_time).toContain("2026-06-30");
  });

  it("enriches multi-day events via detail page recurring schedule", async () => {
    const multiDayResults = [
      {
        eventId: "RECUR-1",
        title: "FitnessX Club (APR - JUN 2026)",
        startDate: "02 Apr 2026 - 25 Jun 2026",
        sessionTime: "7:30 PM - 8:30 PM",
        outlet: "Limbang CC",
        productUrl: "/events/fitnessx-limbang-83682681",
      },
    ];

    let callCount = 0;
    mockFetch.mockImplementation(async (url: string) => {
      callCount++;
      // API search calls
      if (url.includes("pacesapi")) {
        if (callCount === 1) {
          return { ok: true, json: async () => makeOnePAResponse(multiDayResults) };
        }
        return { ok: true, json: async () => makeOnePAResponse([]) };
      }
      // Detail page fetch
      if (url.includes("fitnessx")) {
        return {
          ok: true,
          text: async () =>
            '<meta name="description" content="Date &amp; Time: Every Thursday, April to June 2026 | 7:30 PM - 8:30 PMLocation: Blk 792A" />',
        };
      }
      return { ok: true, json: async () => makeOnePAResponse([]) };
    });

    const result = await scrapeOnePA();
    expect(result.found).toBe(1);
    const inserted = (upsertEvents as ReturnType<typeof vi.fn>).mock.calls[0][0];
    // Should be enriched to next Thursday
    const startDate = new Date(inserted[0].start_time);
    expect(startDate.getDay()).toBe(4); // Thursday
    expect(inserted[0].raw_date_text).toContain("Every Thursday");
    expect(inserted[0].end_time).toContain("2026-06-30");
  });

  it("falls back when detail page has no Date & Time field", async () => {
    const multiDayResults = [
      {
        eventId: "NO-DT-1",
        title: "Long Event No Detail",
        startDate: "02 Apr 2026 - 25 Jun 2026",
        sessionTime: "7:30 PM - 8:30 PM",
        outlet: "Some CC",
        productUrl: "/events/no-detail-123",
      },
    ];

    let callCount = 0;
    mockFetch.mockImplementation(async (url: string) => {
      callCount++;
      if (url.includes("pacesapi")) {
        if (callCount === 1) {
          return { ok: true, json: async () => makeOnePAResponse(multiDayResults) };
        }
        return { ok: true, json: async () => makeOnePAResponse([]) };
      }
      // Detail page with no Date & Time field
      return { ok: true, text: async () => "<html><body>No schedule info</body></html>" };
    });

    const result = await scrapeOnePA();
    expect(result.found).toBe(1);
    const inserted = (upsertEvents as ReturnType<typeof vi.fn>).mock.calls[0][0];
    // Should keep original dates
    expect(inserted[0].start_time).toContain("2026-04-02");
  });

  it("handles detail page fetch failure gracefully", async () => {
    const multiDayResults = [
      {
        eventId: "FAIL-DT-1",
        title: "Detail Fetch Fail Event",
        startDate: "02 Apr 2026 - 25 Jun 2026",
        sessionTime: "7:30 PM - 8:30 PM",
        outlet: "Some CC",
        productUrl: "/events/fail-detail-456",
      },
    ];

    let callCount = 0;
    mockFetch.mockImplementation(async (url: string) => {
      callCount++;
      if (url.includes("pacesapi")) {
        if (callCount === 1) {
          return { ok: true, json: async () => makeOnePAResponse(multiDayResults) };
        }
        return { ok: true, json: async () => makeOnePAResponse([]) };
      }
      // Detail page returns error
      return { ok: false, status: 500 };
    });

    const result = await scrapeOnePA();
    expect(result.found).toBe(1);
    const inserted = (upsertEvents as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(inserted[0].start_time).toContain("2026-04-02");
  });

  // ----------------------------------------------------------------
  // Price extraction from detail page inline JSON. The list API always
  // returns price=0, so the detail page is the only trustworthy signal.
  // ----------------------------------------------------------------
  it("extracts price_min/price_max/currency from detail page inline JSON", async () => {
    const oneEvent = [
      {
        eventId: "PRICE-1",
        title: "Crochet Workshop",
        startDate: "15 May 2026",
        sessionTime: "10:00 AM - 12:00 PM",
        outlet: "Tampines CC",
        productUrl: "/events/crochet-workshop-priced",
      },
    ];

    let callCount = 0;
    mockFetch.mockImplementation(async (url: string) => {
      callCount++;
      if (url.includes("pacesapi")) {
        if (callCount === 1) {
          return { ok: true, json: async () => makeOnePAResponse(oneEvent) };
        }
        return { ok: true, json: async () => makeOnePAResponse([]) };
      }
      return {
        ok: true,
        text: async () =>
          `<html><body><script>window.__INITIAL_STATE__ = {"event":{"minPrice":15,"maxPrice":15}};</script></body></html>`,
      };
    });

    await scrapeOnePA();
    const inserted = (upsertEvents as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(inserted[0].price_min).toBe(15);
    expect(inserted[0].price_max).toBe(15);
    expect(inserted[0].currency).toBe("SGD");
    expect(inserted[0].is_free).toBe(false);
  });

  it("treats minPrice=0,maxPrice=0 in detail JSON as is_free=true (overrides regex)", async () => {
    // Title says "Workshop" — the existing regex would mark this paid. The
    // inline JSON 0/0 should override and flip is_free back to true.
    const oneEvent = [
      {
        eventId: "FREE-1",
        title: "PA Learn Digital Workshop",
        startDate: "15 May 2026",
        sessionTime: "10:00 AM - 11:00 AM",
        outlet: "Grandeur RN",
        productUrl: "/events/free-workshop",
      },
    ];

    let callCount = 0;
    mockFetch.mockImplementation(async (url: string) => {
      callCount++;
      if (url.includes("pacesapi")) {
        if (callCount === 1) {
          return { ok: true, json: async () => makeOnePAResponse(oneEvent) };
        }
        return { ok: true, json: async () => makeOnePAResponse([]) };
      }
      return {
        ok: true,
        text: async () =>
          `<html><body><script>{"event":{"minPrice":0,"maxPrice":0}};</script></body></html>`,
      };
    });

    await scrapeOnePA();
    const inserted = (upsertEvents as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(inserted[0].price_min).toBe(0);
    expect(inserted[0].price_max).toBe(0);
    expect(inserted[0].is_free).toBe(true);
  });

  it("leaves price unset when detail page has no inline JSON pair", async () => {
    const oneEvent = [
      {
        eventId: "NOJSON-1",
        title: "Some Event",
        startDate: "15 May 2026",
        sessionTime: "10:00 AM - 11:00 AM",
        outlet: "X CC",
        productUrl: "/events/no-json",
      },
    ];

    let callCount = 0;
    mockFetch.mockImplementation(async (url: string) => {
      callCount++;
      if (url.includes("pacesapi")) {
        if (callCount === 1) {
          return { ok: true, json: async () => makeOnePAResponse(oneEvent) };
        }
        return { ok: true, json: async () => makeOnePAResponse([]) };
      }
      return { ok: true, text: async () => "<html><body>nothing</body></html>" };
    });

    await scrapeOnePA();
    const inserted = (upsertEvents as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(inserted[0].price_min ?? null).toBeNull();
    expect(inserted[0].price_max ?? null).toBeNull();
  });

  it("extracts price for multi-tier events and returns global min/max", async () => {
    const oneEvent = [
      {
        eventId: "MULTI-TIER-1",
        title: "Concert with Tiers",
        startDate: "15 May 2026",
        sessionTime: "8:00 PM - 10:00 PM",
        outlet: "X CC",
        productUrl: "/events/multi-tier",
      },
    ];

    let callCount = 0;
    mockFetch.mockImplementation(async (url: string) => {
      callCount++;
      if (url.includes("pacesapi")) {
        if (callCount === 1) {
          return { ok: true, json: async () => makeOnePAResponse(oneEvent) };
        }
        return { ok: true, json: async () => makeOnePAResponse([]) };
      }
      // Three ticket tiers in inline JSON
      return {
        ok: true,
        text: async () =>
          `<script>{"tickets":[{"minPrice":5,"maxPrice":5},{"minPrice":10,"maxPrice":10},{"minPrice":40,"maxPrice":40}]};</script>`,
      };
    });

    await scrapeOnePA();
    const inserted = (upsertEvents as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(inserted[0].price_min).toBe(5);
    expect(inserted[0].price_max).toBe(40);
    expect(inserted[0].currency).toBe("SGD");
    expect(inserted[0].is_free).toBe(false);
  });

  it("enriches multi-day events with DeepSeek when API key is set", async () => {
    process.env.DEEPSEEK_API_KEY = "test-deepseek-key";

    const multiDayResults = [
      {
        eventId: "MULTI-1",
        title: "Weekly Tai Chi Class",
        startDate: "1 Apr 2026 - 30 Jun 2026",
        sessionTime: "8:00 AM - 9:00 AM",
        outlet: "Tampines CC",
        share: { description: "Every Saturday morning tai chi" },
      },
    ];

    const mockCallDeepSeek = vi.fn().mockResolvedValue({
      confidence: 90,
      extracted: {
        start_date: "2026-04-04",
        start_time: "08:00",
        end_date: null,
        end_time: null,
      },
    });

    vi.doMock("../../src/lib/deepseek.js", () => ({
      callDeepSeek: mockCallDeepSeek,
    }));

    let callCount = 0;
    mockFetch.mockImplementation(async () => {
      callCount++;
      if (callCount === 1) {
        return { ok: true, json: async () => makeOnePAResponse(multiDayResults) };
      }
      return { ok: true, json: async () => makeOnePAResponse([]) };
    });

    const result = await scrapeOnePA();
    expect(result.found).toBe(1);
    const inserted = (upsertEvents as ReturnType<typeof vi.fn>).mock.calls[0][0];
    // DeepSeek should have been called and updated start_time
    expect(mockCallDeepSeek).toHaveBeenCalledTimes(1);
    expect(inserted[0].start_time).toContain("2026-04-04");

    vi.doUnmock("../../src/lib/deepseek.js");
  });

  it("uses cached DeepSeek answer when deepseek_date_cache hits — no HTTP call", async () => {
    process.env.DEEPSEEK_API_KEY = "test-deepseek-key";

    const multiDayResults = [
      {
        eventId: "CACHE-HIT-1",
        title: "Cached Tai Chi",
        startDate: "1 Apr 2026 - 30 Jun 2026",
        sessionTime: "8:00 AM - 9:00 AM",
        outlet: "Tampines CC",
        share: { description: "Every Saturday morning tai chi" },
      },
    ];

    const mockCallDeepSeek = vi.fn();

    vi.doMock("../../src/lib/deepseek.js", () => ({
      callDeepSeek: mockCallDeepSeek,
    }));

    const cacheModule = await import("../../src/lib/deepseek-cache.js");
    vi.mocked(cacheModule.getCachedDeepSeekDate).mockResolvedValueOnce({
      startTime: "2026-05-01T08:00:00+08:00",
      endTime: null,
      confidence: 90,
      isRecurring: false,
      occurrenceDates: null,
    });

    let callCount = 0;
    mockFetch.mockImplementation(async () => {
      callCount++;
      if (callCount === 1) {
        return { ok: true, json: async () => makeOnePAResponse(multiDayResults) };
      }
      return { ok: true, json: async () => makeOnePAResponse([]) };
    });

    await scrapeOnePA();
    const inserted = (upsertEvents as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(mockCallDeepSeek).not.toHaveBeenCalled();
    expect(inserted[0].start_time).toBe("2026-05-01T08:00:00+08:00");

    vi.doUnmock("../../src/lib/deepseek.js");
  });

  it("writes a confident DeepSeek answer to deepseek_date_cache", async () => {
    process.env.DEEPSEEK_API_KEY = "test-deepseek-key";

    const multiDayResults = [
      {
        eventId: "CACHE-WRITE-1",
        title: "Weekly Yoga",
        startDate: "1 Apr 2026 - 30 Jun 2026",
        sessionTime: "8:00 AM - 9:00 AM",
        outlet: "Tampines CC",
        share: { description: "Every Saturday morning yoga" },
      },
    ];

    const mockCallDeepSeek = vi.fn().mockResolvedValue({
      confidence: 90,
      extracted: {
        start_date: "2026-04-04",
        start_time: "08:00",
        end_date: null,
        end_time: null,
      },
    });

    vi.doMock("../../src/lib/deepseek.js", () => ({
      callDeepSeek: mockCallDeepSeek,
    }));

    let callCount = 0;
    mockFetch.mockImplementation(async () => {
      callCount++;
      if (callCount === 1) {
        return { ok: true, json: async () => makeOnePAResponse(multiDayResults) };
      }
      return { ok: true, json: async () => makeOnePAResponse([]) };
    });

    await scrapeOnePA();
    const cacheModule = await import("../../src/lib/deepseek-cache.js");
    expect(cacheModule.putCachedDeepSeekDate).toHaveBeenCalledWith(
      "onepa",
      expect.stringContaining("Weekly Yoga"),
      expect.objectContaining({
        startTime: "2026-04-04T08:00:00+08:00",
        confidence: 90,
      }),
    );

    vi.doUnmock("../../src/lib/deepseek.js");
  });

  it("does not update event when DeepSeek returns low confidence", async () => {
    process.env.DEEPSEEK_API_KEY = "test-deepseek-key";

    const multiDayResults = [
      {
        eventId: "LOW-CONF-1",
        title: "Monthly Dance Night",
        startDate: "1 Apr 2026 - 30 Jun 2026",
        sessionTime: "7:00 PM - 9:00 PM",
        outlet: "Bishan CC",
      },
    ];

    const mockCallDeepSeek = vi.fn().mockResolvedValue({
      confidence: 50,
      extracted: {
        start_date: "2026-04-05",
        start_time: "19:00",
        end_date: null,
        end_time: null,
      },
    });

    vi.doMock("../../src/lib/deepseek.js", () => ({
      callDeepSeek: mockCallDeepSeek,
    }));

    let callCount = 0;
    mockFetch.mockImplementation(async () => {
      callCount++;
      if (callCount === 1) {
        return { ok: true, json: async () => makeOnePAResponse(multiDayResults) };
      }
      return { ok: true, json: async () => makeOnePAResponse([]) };
    });

    const result = await scrapeOnePA();
    expect(result.found).toBe(1);
    const inserted = (upsertEvents as ReturnType<typeof vi.fn>).mock.calls[0][0];
    // Start time should NOT have been updated to DeepSeek's suggestion
    expect(inserted[0].start_time).toContain("2026-04-01");

    vi.doUnmock("../../src/lib/deepseek.js");
  });

  it("uses fallback date when startDate is null/invalid", async () => {
    const noStartDateResults = [
      {
        eventId: "NO-DATE-1",
        title: "Mystery Event With No Date",
        outlet: "Some CC",
        // No startDate
        sessionTime: "2:00 PM - 3:00 PM",
      },
    ];

    let callCount = 0;
    mockFetch.mockImplementation(async () => {
      callCount++;
      if (callCount === 1) {
        return { ok: true, json: async () => makeOnePAResponse(noStartDateResults) };
      }
      return { ok: true, json: async () => makeOnePAResponse([]) };
    });

    const result = await scrapeOnePA();
    expect(result.found).toBe(1);
    const inserted = (upsertEvents as ReturnType<typeof vi.fn>).mock.calls[0][0];
    // Should have a fallback start_time (today at midnight UTC)
    expect(inserted[0].start_time).toBeTruthy();
    expect(inserted[0].start_time).toContain("T00:00:00.000Z");
  });

  it("DeepSeek enrichment with start_date but no start_time keeps original start_time", async () => {
    process.env.DEEPSEEK_API_KEY = "test-deepseek-key";

    const multiDayResults = [
      {
        eventId: "DS-NOTIME-1",
        title: "Weekend Market Series",
        startDate: "1 Apr 2026 - 30 Jun 2026",
        sessionTime: "10:00 AM - 6:00 PM",
        outlet: "Marina CC",
      },
    ];

    const mockCallDeepSeek = vi.fn().mockResolvedValue({
      confidence: 85,
      extracted: {
        start_date: "2026-04-04",
        start_time: null, // no start_time
        end_date: null,
        end_time: null,
      },
    });

    vi.doMock("../../src/lib/deepseek.js", () => ({
      callDeepSeek: mockCallDeepSeek,
    }));

    let callCount = 0;
    mockFetch.mockImplementation(async () => {
      callCount++;
      if (callCount === 1) {
        return { ok: true, json: async () => makeOnePAResponse(multiDayResults) };
      }
      return { ok: true, json: async () => makeOnePAResponse([]) };
    });

    const result = await scrapeOnePA();
    expect(result.found).toBe(1);
    const inserted = (upsertEvents as ReturnType<typeof vi.fn>).mock.calls[0][0];
    // start_time should remain the original (not updated with DeepSeek's null start_time)
    expect(inserted[0].start_time).toContain("2026-04-01");

    vi.doUnmock("../../src/lib/deepseek.js");
  });

  it("handles DeepSeek error gracefully", async () => {
    process.env.DEEPSEEK_API_KEY = "test-deepseek-key";

    const multiDayResults = [
      {
        eventId: "DS-ERR-1",
        title: "Yoga Retreat Series",
        startDate: "1 Apr 2026 - 30 Jun 2026",
        sessionTime: "6:00 AM - 7:00 AM",
        outlet: "East Coast CC",
      },
    ];

    const mockCallDeepSeek = vi.fn().mockRejectedValue(new Error("DeepSeek API timeout"));

    vi.doMock("../../src/lib/deepseek.js", () => ({
      callDeepSeek: mockCallDeepSeek,
    }));

    let callCount = 0;
    mockFetch.mockImplementation(async () => {
      callCount++;
      if (callCount === 1) {
        return { ok: true, json: async () => makeOnePAResponse(multiDayResults) };
      }
      return { ok: true, json: async () => makeOnePAResponse([]) };
    });

    const result = await scrapeOnePA();
    // Should still succeed despite DeepSeek error
    expect(result.found).toBe(1);
    const inserted = (upsertEvents as ReturnType<typeof vi.fn>).mock.calls[0][0];
    // Start time should remain original
    expect(inserted[0].start_time).toContain("2026-04-01");

    vi.doUnmock("../../src/lib/deepseek.js");
  });

  it("sets is_recurring and _pendingOccurrences when shouldGenerateOccurrences returns true", async () => {
    const recurringResults = [
      {
        eventId: "REC-OCC-1",
        title: "Every Saturday Fitness",
        startDate: "1 Apr 2026 - 30 Jun 2026",
        sessionTime: "9:00 AM - 10:00 AM",
        outlet: "Tampines CC",
      },
    ];

    let callCount = 0;
    mockFetch.mockImplementation(async () => {
      callCount++;
      if (callCount === 1) {
        return { ok: true, json: async () => makeOnePAResponse(recurringResults) };
      }
      return { ok: true, json: async () => makeOnePAResponse([]) };
    });

    mockShouldGenerate.mockReturnValue(true);
    mockParseOccurrenceText.mockReturnValue({
      weekdays: [6], // Saturday
      startTime: "09:00",
      endTime: "10:00",
      startDate: "2026-04-01",
      endDate: "2026-06-30",
    });
    mockGenerateOccurrences.mockReturnValue([
      { date: "2026-04-04", start_time: "09:00", end_time: "10:00" },
      { date: "2026-04-11", start_time: "09:00", end_time: "10:00" },
    ]);

    const result = await scrapeOnePA();
    expect(result.found).toBe(1);
    const inserted = (upsertEvents as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(inserted[0].is_recurring).toBe(true);
    expect(inserted[0].recurrence_pattern).toBeTruthy();
    const pending = (inserted[0] as Record<string, unknown>)._pendingOccurrences as Array<{
      date: string;
      start_time: string | null;
      end_time: string | null;
    }>;
    expect(pending).toBeDefined();
    expect(pending).toHaveLength(2);
    expect(pending[0].date).toBe("2026-04-04");
  });

  it("falls back to event dates when parser returns weekdays but no date range", async () => {
    const recurringResults = [
      {
        eventId: "REC-NODATE-1",
        title: "Weekly Yoga",
        startDate: "1 May 2026 - 30 Jun 2026",
        sessionTime: "Every Thursday, 7:00 PM - 8:00 PM",
        outlet: "Ang Mo Kio CC",
      },
    ];

    let callCount = 0;
    mockFetch.mockImplementation(async () => {
      callCount++;
      if (callCount === 1) {
        return { ok: true, json: async () => makeOnePAResponse(recurringResults) };
      }
      return { ok: true, json: async () => makeOnePAResponse([]) };
    });

    mockShouldGenerate.mockReturnValue(true);
    mockParseOccurrenceText.mockReturnValue({
      weekdays: [4], // Thursday
      startTime: "19:00",
      endTime: "20:00",
      startDate: undefined, // parser couldn't extract date range
      endDate: undefined,
    });
    mockGenerateOccurrences.mockReturnValue([
      { date: "2026-05-07", start_time: "19:00", end_time: "20:00" },
    ]);

    const result = await scrapeOnePA();
    expect(result.found).toBe(1);
    const inserted = (upsertEvents as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(inserted[0].is_recurring).toBe(true);
    // Should still generate occurrences by falling back to event start_time/end_time
    const pending = (inserted[0] as Record<string, unknown>)._pendingOccurrences as Array<{
      date: string;
      start_time: string | null;
      end_time: string | null;
    }>;
    expect(pending).toBeDefined();
    expect(pending).toHaveLength(1);
    // Verify generateOccurrences was called with fallback dates
    expect(mockGenerateOccurrences).toHaveBeenCalled();
  });

  it("does not set is_recurring when shouldGenerateOccurrences returns false", async () => {
    const normalResults = [
      {
        eventId: "NORM-1",
        title: "One-off Workshop",
        startDate: "15 Apr 2026",
        sessionTime: "2:00 PM - 4:00 PM",
        outlet: "Bishan CC",
      },
    ];

    let callCount = 0;
    mockFetch.mockImplementation(async () => {
      callCount++;
      if (callCount === 1) {
        return { ok: true, json: async () => makeOnePAResponse(normalResults) };
      }
      return { ok: true, json: async () => makeOnePAResponse([]) };
    });

    mockShouldGenerate.mockReturnValue(false);

    const result = await scrapeOnePA();
    expect(result.found).toBe(1);
    const inserted = (upsertEvents as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(inserted[0].is_recurring).toBeUndefined();
    expect((inserted[0] as Record<string, unknown>)._pendingOccurrences).toBeUndefined();
  });

  // ----------------------------------------------------------------
  // Detail-page sessions[] override the list-API roll-forward.
  // ----------------------------------------------------------------
  it("overrides start_time/end_time using detail-page sessions object", async () => {
    // List API returns a rolled-forward range — sessions[] should win.
    const listResults = [
      {
        eventId: "SESSIONS-1",
        title: "FitnessX Club Apr-Jun 2026",
        startDate: "08 May 2026 - 25 Jun 2026", // rolled forward
        sessionTime: "7:30 PM - 8:30 PM",
        outlet: "Limbang CC",
        productUrl: "/events/fitnessx-sessions",
      },
    ];

    let callCount = 0;
    mockFetch.mockImplementation(async (url: string) => {
      callCount++;
      if (url.includes("pacesapi")) {
        if (callCount === 1) {
          return { ok: true, json: async () => makeOnePAResponse(listResults) };
        }
        return { ok: true, json: async () => makeOnePAResponse([]) };
      }
      return {
        ok: true,
        text: async () =>
          '<html>...},"sessions":{"$id":"15","day":null,"startDate":null,"date":"02 Apr 2026 - 25 Jun 2026","time":"7:30 PM - 8:30 PM"},"venue":...',
      };
    });

    const result = await scrapeOnePA();
    expect(result.found).toBe(1);
    const inserted = (upsertEvents as ReturnType<typeof vi.fn>).mock.calls[0][0];
    // start_time should be 02 Apr (sessions), NOT 08 May (list API).
    expect(inserted[0].start_time).toContain("2026-04-02");
    expect(inserted[0].end_time).toContain("2026-06-25");
    expect(inserted[0].raw_date_text).toContain("02 Apr 2026 - 25 Jun 2026");
  });

  // ----------------------------------------------------------------
  // Description-driven explicit date list expands occurrences.
  // ----------------------------------------------------------------
  it("expands explicit date list from detail-page description", async () => {
    const listResults = [
      {
        eventId: "EXPLICIT-1",
        title: "Public Speaking Workshop",
        startDate: "09 May 2026 - 06 Jun 2026",
        sessionTime: "2:00 PM - 3:00 PM",
        outlet: "Tanjong Pagar CC",
        productUrl: "/events/public-speaking",
      },
    ];

    let callCount = 0;
    mockFetch.mockImplementation(async (url: string) => {
      callCount++;
      if (url.includes("pacesapi")) {
        if (callCount === 1) {
          return { ok: true, json: async () => makeOnePAResponse(listResults) };
        }
        return { ok: true, json: async () => makeOnePAResponse([]) };
      }
      return {
        ok: true,
        text: async () =>
          '<html>"sessions":{"date":"09 May 2026 - 06 Jun 2026","time":"2:00 PM - 3:00 PM"},...,' +
          '"description":"DATE: 9, 16, 23 May; 6 Jun 2026 (Saturday)<br />TIME: 2 - 3pm","type":"Event"...',
      };
    });

    const result = await scrapeOnePA();
    expect(result.found).toBe(1);
    const inserted = (upsertEvents as ReturnType<typeof vi.fn>).mock.calls[0][0];
    const pending = (inserted[0] as Record<string, unknown>)._pendingOccurrences as Array<{
      date: string;
      start_time: string | null;
      end_time: string | null;
    }>;
    expect(pending).toBeDefined();
    expect(pending.map((p) => p.date)).toEqual([
      "2026-05-09",
      "2026-05-16",
      "2026-05-23",
      "2026-06-06",
    ]);
    expect(pending[0].start_time).toBe("14:00");
    expect(pending[0].end_time).toBe("15:00");
    expect(inserted[0].is_recurring).toBe(true);
  });

  // ----------------------------------------------------------------
  // Description-driven weekday range with exclusions expands occurrences.
  // ----------------------------------------------------------------
  it("expands weekday range with exclusions from detail-page description", async () => {
    const listResults = [
      {
        eventId: "EXCLUDE-1",
        title: "Tampines GreenEmerald Bootcamp",
        startDate: "10 Apr 2026 - 08 May 2026",
        sessionTime: "7:00 PM - 8:00 PM",
        outlet: "Tampines Changkat CC",
        productUrl: "/events/bootcamp-emerald",
      },
    ];

    let callCount = 0;
    mockFetch.mockImplementation(async (url: string) => {
      callCount++;
      if (url.includes("pacesapi")) {
        if (callCount === 1) {
          return { ok: true, json: async () => makeOnePAResponse(listResults) };
        }
        return { ok: true, json: async () => makeOnePAResponse([]) };
      }
      return {
        ok: true,
        text: async () =>
          '<html>"sessions":{"date":"10 Apr 2026 - 08 May 2026","time":"7:00 PM - 8:00 PM"},' +
          '"description":"Every Friday from 10 Apr 2026 to 8 May 2026, excluding 1 May 2026 (Labour Day) | 7pm - 8pm","type":"Event"...',
      };
    });

    const result = await scrapeOnePA();
    expect(result.found).toBe(1);
    const inserted = (upsertEvents as ReturnType<typeof vi.fn>).mock.calls[0][0];
    const pending = (inserted[0] as Record<string, unknown>)._pendingOccurrences as Array<{
      date: string;
      start_time: string | null;
      end_time: string | null;
    }>;
    expect(pending).toBeDefined();
    // Fridays 10 Apr, 17 Apr, 24 Apr, [1 May excluded], 8 May
    expect(pending.map((p) => p.date)).toEqual([
      "2026-04-10",
      "2026-04-17",
      "2026-04-24",
      "2026-05-08",
    ]);
    expect(inserted[0].is_recurring).toBe(true);
  });
});
