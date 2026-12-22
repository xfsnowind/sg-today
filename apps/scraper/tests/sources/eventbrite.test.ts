import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

// API_KEY is captured at module load time via `const API_KEY = process.env.EVENTBRITE_API_KEY`.
// vi.hoisted runs before any vi.mock hoisting + module loading.
vi.hoisted(() => {
  process.env.EVENTBRITE_API_KEY = "test-api-key";
});

const { mockGetCachedDate, mockPutCachedDate } = vi.hoisted(() => ({
  mockGetCachedDate: vi.fn(),
  mockPutCachedDate: vi.fn(),
}));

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
vi.mock("../../src/lib/deepseek-cache.js", () => ({
  getCachedDeepSeekDate: mockGetCachedDate,
  putCachedDeepSeekDate: mockPutCachedDate,
  hashRawText: (s: string, t: string) => `${s}:${t}`,
  CACHE_TTL_DAYS: 30,
}));
vi.mock("../../src/lib/deepseek-stats.js", () => ({
  recordDateCall: vi.fn(),
  recordDateCacheHit: vi.fn(),
  recordPriceCall: vi.fn(),
  recordCategoryCall: vi.fn(),
  // Per-event call log + token accounting for the email digest. callDeepSeek
  // invokes this on every completed request.
  recordCallDetail: vi.fn(),
  CATEGORY_BATCH_SOURCE: "category-batch",
  getStats: vi.fn(),
  resetStats: vi.fn(),
}));

const mockFetch = vi.fn();
vi.stubGlobal("fetch", mockFetch);

import { upsertEvents } from "../../src/lib/upsert.js";
import { drainStructureWarnings } from "../../src/lib/structure-warnings.js";
import {
  scrapeEventbrite,
  toISOTimestamp,
  isMidnightUTC,
  fetchImageUrl,
  fetchEventbriteDescription,
  isSingaporeEvent,
  isSingaporeEventDetail,
  SINGAPORE_PLACE_ID,
} from "../../src/sources/eventbrite.js";

function makeSearchResponse(
  results: Record<string, unknown>[],
  continuation: string | null = null,
): {
  events: { results: Record<string, unknown>[]; pagination: { continuation: string | null } };
} {
  return {
    events: {
      results,
      pagination: { continuation },
    },
  };
}

const sampleEvents = [
  {
    id: "123456789",
    name: "Tech Meetup Singapore",
    summary: "Monthly tech networking event in Singapore",
    start_date: "2026-04-20",
    start_time: "18:30",
    end_date: "2026-04-20",
    end_time: "21:00",
    is_free: false,
    image: { url: "https://img.evbuc.com/tech-meetup.jpg" },
    ticket_availability: {
      is_sold_out: false,
      minimum_ticket_price: { major_value: "15.00" },
      maximum_ticket_price: { major_value: "25.00" },
    },
  },
  {
    id: "987654321",
    name: "Free Yoga Session",
    summary: "Outdoor yoga for beginners",
    start_date: "2026-04-22",
    start_time: "07:00",
    end_date: "2026-04-22",
    end_time: "08:30",
    is_free: true,
    image: { url: "https://img.evbuc.com/yoga.jpg" },
    ticket_availability: {
      is_sold_out: false,
      minimum_ticket_price: null,
      maximum_ticket_price: null,
    },
  },
];

beforeEach(() => {
  vi.clearAllMocks();
  // clearAllMocks wipes the implementations set at declaration time, so the
  // cache defaults (miss / write-ok) are restored per test.
  mockGetCachedDate.mockResolvedValue(null);
  mockPutCachedDate.mockResolvedValue(undefined);
  // Clear DEEPSEEK_API_KEY to avoid DeepSeek enrichment path
  delete process.env.DEEPSEEK_API_KEY;
});

describe("scrapeEventbrite", () => {
  it("scrapes events successfully and calls upsertEvents with correct shape", async () => {
    mockFetch.mockImplementation(async (url: string, opts?: RequestInit) => {
      // Search endpoint (POST)
      if (opts?.method === "POST") {
        return {
          ok: true,
          json: async () => makeSearchResponse(sampleEvents, null),
        };
      }
      // Per-event price fetch (issue: EB ticket_availability is fee-inclusive,
      // we use ticket_classes for cost-only price). Sample event 0 is paid.
      if (typeof url === "string" && url.includes("/events/123456789/")) {
        return {
          ok: true,
          json: async () => ({
            id: "123456789",
            is_free: false,
            ticket_classes: [
              { donation: false, hidden: false, cost: { value: 1500, currency: "SGD" } },
              { donation: false, hidden: false, cost: { value: 2500, currency: "SGD" } },
            ],
          }),
        };
      }
      // Any other GET request (image, description, etc.) — return 404
      return { ok: false, status: 404 };
    });

    const result = await scrapeEventbrite();

    expect(result.found).toBe(2);
    expect(upsertEvents).toHaveBeenCalledTimes(1);

    const inserted = (upsertEvents as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(inserted).toHaveLength(2);

    // Verify first event shape
    const ev1 = inserted[0];
    expect(ev1.title).toBe("Tech Meetup Singapore");
    expect(ev1.source).toBe("eventbrite");
    expect(ev1.source_id).toBe("123456789");
    expect(ev1.start_time).toBeTruthy();
    expect(ev1.end_time).toBeTruthy();
    expect(ev1.is_free).toBe(false);
    expect(ev1.is_sold_out).toBe(false);
    expect(ev1.price_min).toBe(15);
    expect(ev1.price_max).toBe(25);
    expect(ev1.image_url).toBe("https://img.evbuc.com/tech-meetup.jpg");
    expect(ev1.source_url).toContain("eventbrite.sg/e/123456789");
    expect(ev1.ticket_url).toBe(ev1.source_url);
    expect(ev1.description).toContain("tech networking");
    expect(Array.isArray(ev1.category)).toBe(true);

    // Verify second event — free
    const ev2 = inserted[1];
    expect(ev2.title).toBe("Free Yoga Session");
    expect(ev2.is_free).toBe(true);
    expect(ev2.source_id).toBe("987654321");
  });

  it("handles pagination with continuation token", async () => {
    // Paginated per search: the place search pages through its own
    // continuation, then the keyword search starts from page one.
    mockFetch.mockImplementation(async (url: string, opts?: RequestInit) => {
      if (opts?.method === "POST") {
        const search = JSON.parse(String(opts.body)).event_search;
        if (!search.places) return { ok: true, json: async () => makeSearchResponse([], null) };
        if (!search.continuation) {
          return {
            ok: true,
            json: async () => makeSearchResponse([sampleEvents[0]], "page2-token"),
          };
        }
        if (search.continuation === "page2-token") {
          return {
            ok: true,
            json: async () => makeSearchResponse([sampleEvents[1]], null),
          };
        }
      }
      return { ok: false, status: 404 };
    });

    const result = await scrapeEventbrite();

    expect(result.found).toBe(2);
    // Two POST calls for the place search's pagination, one for the keyword search
    const postBodies = mockFetch.mock.calls
      .filter((c: [string, RequestInit?]) => c[1]?.method === "POST")
      .map((c: [string, RequestInit?]) => JSON.parse(String(c[1]!.body)).event_search);
    expect(postBodies.filter((b: { places?: string[] }) => b.places)).toHaveLength(2);
    expect(postBodies.filter((b: { q?: string }) => b.q === "Singapore")).toHaveLength(1);
  });

  it("returns zeros when no events found", async () => {
    mockFetch.mockImplementation(async (url: string, opts?: RequestInit) => {
      if (opts?.method === "POST") {
        return {
          ok: true,
          json: async () => makeSearchResponse([], null),
        };
      }
      return { ok: false, status: 404 };
    });

    const result = await scrapeEventbrite();

    expect(result.found).toBe(0);
    // upsertEvents is still called with empty array in eventbrite
    // Actually looking at the code, it only calls upsertEvents with allEvents
    // which is rawEvents.map, so if rawEvents is empty, allEvents is empty []
    const inserted = (upsertEvents as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(inserted).toHaveLength(0);
  });

  it("sets correct source fields for all events", async () => {
    mockFetch.mockImplementation(async (url: string, opts?: RequestInit) => {
      if (opts?.method === "POST") {
        return {
          ok: true,
          json: async () => makeSearchResponse(sampleEvents, null),
        };
      }
      return { ok: false, status: 404 };
    });

    await scrapeEventbrite();

    const inserted = (upsertEvents as ReturnType<typeof vi.fn>).mock.calls[0][0];
    for (const ev of inserted) {
      expect(ev.source).toBe("eventbrite");
      expect(ev.source_url).toMatch(/eventbrite\.sg\/e\/\d+/);
      expect(ev.ticket_url).toBe(ev.source_url);
      expect(ev.raw_date_text).toBeTruthy();
    }
  });

  it("handles HTTP error from search API", async () => {
    mockFetch.mockImplementation(async (url: string, opts?: RequestInit) => {
      if (opts?.method === "POST") {
        return { ok: false, status: 500 };
      }
      return { ok: false, status: 404 };
    });

    await expect(scrapeEventbrite()).rejects.toThrow("Eventbrite API error: 500");
  });

  it("handles network failure", async () => {
    mockFetch.mockRejectedValue(new Error("Network timeout"));

    await expect(scrapeEventbrite()).rejects.toThrow("Network timeout");
  });

  it("fetches images for events with image_id but no image.url", async () => {
    const eventsWithImageId = [
      {
        id: "111222333",
        name: "Photo Workshop",
        summary: "Learn photography basics",
        start_date: "2026-05-01",
        start_time: "10:00",
        end_date: "2026-05-01",
        end_time: "12:00",
        is_free: false,
        image_id: "IMG-999",
        // No image.url
        ticket_availability: { is_sold_out: false },
      },
    ];

    mockFetch.mockImplementation(async (url: string, opts?: RequestInit) => {
      if (opts?.method === "POST") {
        return {
          ok: true,
          json: async () => makeSearchResponse(eventsWithImageId, null),
        };
      }
      // Media endpoint for image fetch
      if (typeof url === "string" && url.includes("/media/IMG-999")) {
        return {
          ok: true,
          json: async () => ({ url: "https://img.evbuc.com/fetched-image.jpg" }),
        };
      }
      return { ok: false, status: 404 };
    });

    const result = await scrapeEventbrite();

    expect(result.found).toBe(1);
    const inserted = (upsertEvents as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(inserted[0].image_url).toBe("https://img.evbuc.com/fetched-image.jpg");
  });

  it("attempts to enrich midnight-UTC events via description fetch", async () => {
    // To get midnight UTC (T00:00:00.000Z), need SGT 08:00 since toISOTimestamp adds +08:00
    const midnightEvent = [
      {
        id: "mid123",
        name: "Midnight Start Event",
        summary: "An event with no time",
        start_date: "2026-04-20",
        start_time: "08:00",
        end_date: "2026-04-20",
        end_time: "08:00",
        is_free: false,
        image: { url: "https://img.evbuc.com/mid.jpg" },
        ticket_availability: { is_sold_out: false },
      },
    ];

    mockFetch.mockImplementation(async (url: string, opts?: RequestInit) => {
      if (opts?.method === "POST") {
        return {
          ok: true,
          json: async () => makeSearchResponse(midnightEvent, null),
        };
      }
      // Description endpoint — return null description to skip enrichment cleanly
      if (typeof url === "string" && url.includes("/events/mid123")) {
        return {
          ok: true,
          json: async () => ({ description: { text: null } }),
        };
      }
      return { ok: false, status: 404 };
    });

    const result = await scrapeEventbrite();
    expect(result.found).toBe(1);

    // It asked for the description (GET /events/mid123/) ...
    const getCalls = mockFetch.mock.calls.filter(
      (c: [string, RequestInit?]) => !c[1]?.method || c[1]?.method === "GET",
    );
    expect(getCalls.map((c: [string]) => c[0])).toContain(
      "https://www.eventbriteapi.com/v3/events/mid123/?token=test-api-key",
    );
    // ... and, with no description text, left the row as the API gave it.
    const [row] = (upsertEvents as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(row.start_time).toBe("2026-04-20T00:00:00.000Z");
    expect(row.end_time).toBe("2026-04-20T00:00:00.000Z");
    expect(row.raw_date_text).toBe("2026-04-20 08:00");
  });

  it("enriches multi-day recurring events via description fetch", async () => {
    const recurringEvent = [
      {
        id: "rec456",
        name: "Weekly Tuesday Yoga",
        summary: "Yoga class every week",
        start_date: "2026-04-01",
        start_time: "09:00",
        end_date: "2026-06-30",
        end_time: "10:00",
        is_free: true,
        image: { url: "https://img.evbuc.com/yoga.jpg" },
        ticket_availability: { is_sold_out: false },
      },
    ];

    mockFetch.mockImplementation(async (url: string, opts?: RequestInit) => {
      if (opts?.method === "POST") {
        return {
          ok: true,
          json: async () => makeSearchResponse(recurringEvent, null),
        };
      }
      // Description endpoint
      if (typeof url === "string" && url.includes("/events/rec456")) {
        return {
          ok: true,
          json: async () => ({
            description: {
              text: "Every Tuesday, 9am to 10am. Bring your own yoga mat.",
            },
          }),
        };
      }
      return { ok: false, status: 404 };
    });
    // The schedule parser dates "the next Tuesday" by the clock.
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-03-25T04:00:00Z"));

    const result = await scrapeEventbrite();
    vi.useRealTimers();
    expect(result.found).toBe(1);
    // The description's time lands on the series start (the next Tuesday,
    // 31 Mar, is before it), and the excerpt is kept for the audit trail. The
    // end is cut to that first session (#266, open).
    const [row] = (upsertEvents as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(row.start_time).toBe("2026-04-01T01:00:00.000Z");
    expect(row.end_time).toBe("2026-04-01T02:00:00.000Z");
    expect(row.raw_date_text).toBe(
      "2026-04-01 09:00 | desc: Every Tuesday, 9am to 10am. Bring your own yoga mat.",
    );
  });

  // PR 6c — review_status no longer flagged on the EB enrichment fallback.
  // applyOccurrenceAutoFix in lib/upsert.ts handles retry inline.
  it("leaves review_status null when DeepSeek not configured for a multi-day recurring event", async () => {
    delete process.env.DEEPSEEK_API_KEY;

    const recurringEvent = [
      {
        id: "rec789",
        name: "Weekly Tuesday Workshop",
        summary: "Every week",
        start_date: "2026-04-01",
        start_time: "09:00",
        end_date: "2026-06-30",
        end_time: "10:00",
        is_free: true,
        image: { url: "https://img.evbuc.com/w.jpg" },
        ticket_availability: { is_sold_out: false },
      },
    ];

    mockFetch.mockImplementation(async (url: string, opts?: RequestInit) => {
      if (opts?.method === "POST")
        return { ok: true, json: async () => makeSearchResponse(recurringEvent, null) };
      if (typeof url === "string" && url.includes("/events/rec789")) {
        // Description fetched but parser-unfriendly text — no schedule extracted
        return {
          ok: true,
          json: async () => ({
            description: { text: "Join us for a workshop. Limited seats. Sign up via the link." },
          }),
        };
      }
      return { ok: false, status: 404 };
    });

    await scrapeEventbrite();
    const inserted = (upsertEvents as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(inserted[0].review_status ?? null).toBeNull();
  });

  it("leaves review_status null when DeepSeek returns low confidence for a multi-day event", async () => {
    process.env.DEEPSEEK_API_KEY = "test-key";
    const lowConfidence = {
      extracted: {
        start_date: "2026-04-01",
        start_time: "09:00",
        end_date: null,
        end_time: null,
      },
      is_reusable: false,
      confidence: 50, // low → skipped, and too shaky to cache
      rule: null,
    };
    vi.doMock("../../src/lib/deepseek.js", () => ({
      callDeepSeek: vi.fn().mockResolvedValue(lowConfidence),
      callDeepSeekWithFailure: vi.fn().mockResolvedValue({ response: lowConfidence }),
    }));

    const recurringEvent = [
      {
        id: "rec790",
        name: "Friday Yoga (every week)",
        summary: "Recurring",
        start_date: "2026-04-01",
        start_time: "08:00",
        end_date: "2026-06-30",
        end_time: "09:00",
        is_free: true,
        image: { url: "https://img.evbuc.com/y.jpg" },
        ticket_availability: { is_sold_out: false },
      },
    ];

    mockFetch.mockImplementation(async (url: string, opts?: RequestInit) => {
      if (opts?.method === "POST")
        return { ok: true, json: async () => makeSearchResponse(recurringEvent, null) };
      if (typeof url === "string" && url.includes("/events/rec790")) {
        return {
          ok: true,
          json: async () => ({
            description: { text: "Recurring yoga class. Bring a mat. Meet at the park entrance." },
          }),
        };
      }
      return { ok: false, status: 404 };
    });

    // Re-import to pick up the doMock
    vi.resetModules();
    const { scrapeEventbrite: scrape2 } = await import("../../src/sources/eventbrite.js");
    await scrape2();
    const inserted = (upsertEvents as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(inserted[0].review_status ?? null).toBeNull();

    vi.doUnmock("../../src/lib/deepseek.js");
    vi.resetModules();
  });

  it("skips description enrichment when description is too short", async () => {
    const midnightEvent = [
      {
        id: "short789",
        name: "Short Desc Event",
        summary: "Test",
        start_date: "2026-04-20",
        start_time: "08:00",
        end_date: "2026-04-20",
        end_time: "08:00",
        is_free: false,
        image: { url: "https://img.evbuc.com/short.jpg" },
        ticket_availability: { is_sold_out: false },
      },
    ];

    mockFetch.mockImplementation(async (url: string, opts?: RequestInit) => {
      if (opts?.method === "POST") {
        return {
          ok: true,
          json: async () => makeSearchResponse(midnightEvent, null),
        };
      }
      // Description too short
      if (typeof url === "string" && url.includes("/events/short789")) {
        return {
          ok: true,
          json: async () => ({ description: { text: "Short" } }),
        };
      }
      return { ok: false, status: 404 };
    });

    const result = await scrapeEventbrite();
    expect(result.found).toBe(1);
    // raw_date_text should NOT have been enriched
    const inserted = (upsertEvents as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(inserted[0].raw_date_text).not.toContain("desc:");
  });

  it("handles sold-out events correctly (price preserved)", async () => {
    const soldOutEvent = [
      {
        id: "444555666",
        name: "Sold Out Concert",
        summary: "This show is sold out",
        start_date: "2026-05-15",
        start_time: "20:00",
        end_date: "2026-05-15",
        end_time: "23:00",
        is_free: false,
        image: { url: "https://img.evbuc.com/concert.jpg" },
        ticket_availability: {
          is_sold_out: true,
          minimum_ticket_price: { major_value: "50.00" },
          maximum_ticket_price: { major_value: "150.00" },
        },
      },
    ];

    mockFetch.mockImplementation(async (url: string, opts?: RequestInit) => {
      if (opts?.method === "POST") {
        return {
          ok: true,
          json: async () => makeSearchResponse(soldOutEvent, null),
        };
      }
      return { ok: false, status: 404 };
    });

    await scrapeEventbrite();
    const inserted = (upsertEvents as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(inserted[0].is_sold_out).toBe(true);
    // ticket_availability.is_sold_out is a real upstream answer, so the row
    // records that it was checked — the web only badges "Sold out" when
    // is_sold_out_known is true (migration 20260903000000 backfilled
    // eventbrite rows to true for exactly this reason; new rows got false).
    expect(inserted[0].is_sold_out_known).toBe(true);
  });

  // The search often omits ticket_availability; `?? false` there is a guess,
  // not an observation, and must not be recorded as a checked "available".
  it("marks sold-out state unknown when the search omits ticket_availability", async () => {
    const noAvailability = [
      {
        id: "444555777",
        name: "Gallery Talk",
        summary: "An evening talk",
        start_date: "2026-05-15",
        start_time: "19:00",
        end_date: "2026-05-15",
        end_time: "21:00",
        is_free: false,
        image: { url: "https://img.evbuc.com/talk.jpg" },
      },
    ];

    mockFetch.mockImplementation(async (url: string, opts?: RequestInit) => {
      if (opts?.method === "POST") {
        return { ok: true, json: async () => makeSearchResponse(noAvailability, null) };
      }
      return { ok: false, status: 404 };
    });

    await scrapeEventbrite();
    const inserted = (upsertEvents as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(inserted[0].is_sold_out).toBe(false);
    expect(inserted[0].is_sold_out_known).toBe(false);
  });

  // Pre-migration schema: an unknown column fails the whole upsert request.
  it("does not send is_sold_out_known when ON_SALE_COLUMN is off", async () => {
    process.env.ON_SALE_COLUMN = "0";
    try {
      mockFetch.mockImplementation(async (url: string, opts?: RequestInit) => {
        if (opts?.method === "POST") {
          return {
            ok: true,
            json: async () =>
              makeSearchResponse(
                [
                  {
                    id: "444555888",
                    name: "Flagged Off",
                    summary: "x",
                    start_date: "2026-05-15",
                    start_time: "19:00",
                    end_date: "2026-05-15",
                    end_time: "21:00",
                    is_free: true,
                    ticket_availability: { is_sold_out: false },
                  },
                ],
                null,
              ),
          };
        }
        return { ok: false, status: 404 };
      });

      await scrapeEventbrite();
      const inserted = (upsertEvents as ReturnType<typeof vi.fn>).mock.calls[0][0];
      expect(inserted[0]).not.toHaveProperty("is_sold_out_known");
    } finally {
      delete process.env.ON_SALE_COLUMN;
    }
  });

  it("enriches midnight-UTC event via DeepSeek when parser fails", async () => {
    process.env.DEEPSEEK_API_KEY = "test-deepseek-key";

    // 08:00 SGT = midnight UTC
    const midnightEvent = [
      {
        id: "ds-enrich-1",
        name: "Mystery Night Show",
        summary:
          "A mysterious show with no clear schedule info that is longer than twenty characters",
        start_date: "2026-05-10",
        start_time: "08:00",
        end_date: "2026-05-10",
        end_time: "08:00",
        is_free: false,
        image: { url: "https://img.evbuc.com/mystery.jpg" },
        ticket_availability: { is_sold_out: false },
      },
    ];

    const mockCallDeepSeek = vi.fn().mockResolvedValue({
      confidence: 95,
      extracted: {
        start_date: "2026-05-10",
        start_time: "19:30",
        end_date: null,
        end_time: null,
      },
    });

    vi.doMock("../../src/lib/deepseek.js", () => ({
      callDeepSeek: mockCallDeepSeek,
      callDeepSeekWithFailure: async (...a: unknown[]) => ({
        response: await mockCallDeepSeek(...a),
      }),
    }));

    mockFetch.mockImplementation(async (url: string, opts?: RequestInit) => {
      if (opts?.method === "POST") {
        return {
          ok: true,
          json: async () => makeSearchResponse(midnightEvent, null),
        };
      }
      // Description endpoint - return a long enough but unparseable description
      if (typeof url === "string" && url.includes("/events/ds-enrich-1")) {
        return {
          ok: true,
          json: async () => ({
            description: {
              text: "Join us for an evening of mystery and excitement. The show starts when the sun goes down. Location: Downtown Theatre, Singapore. Doors open early for VIP guests.",
            },
          }),
        };
      }
      return { ok: false, status: 404 };
    });

    const result = await scrapeEventbrite();
    expect(result.found).toBe(1);

    const inserted = (upsertEvents as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(mockCallDeepSeek).toHaveBeenCalledTimes(1);
    // DeepSeek should have enriched the start_time
    expect(inserted[0].start_time).toContain("2026-05-10");
    expect(inserted[0].start_time).toContain("11:30:00.000Z"); // 19:30 SGT = 11:30 UTC
    expect(inserted[0].review_status).toBe("auto_resolved");
    expect(inserted[0].deepseek_response).toBeTruthy();
    expect(inserted[0].raw_date_text).toContain("desc:");

    vi.doUnmock("../../src/lib/deepseek.js");
  });

  it("enriches via DeepSeek with both start and end date/time", async () => {
    process.env.DEEPSEEK_API_KEY = "test-deepseek-key";

    const midnightEvent = [
      {
        id: "ds-both-1",
        name: "Weekend Workshop",
        summary:
          "A weekend long workshop with specific times that exceed twenty characters in description",
        start_date: "2026-06-01",
        start_time: "08:00",
        end_date: "2026-06-01",
        end_time: "08:00",
        is_free: false,
        image: { url: "https://img.evbuc.com/workshop.jpg" },
        ticket_availability: { is_sold_out: false },
      },
    ];

    const mockCallDeepSeek = vi.fn().mockResolvedValue({
      confidence: 92,
      extracted: {
        start_date: "2026-06-01",
        start_time: "10:00",
        end_date: "2026-06-02",
        end_time: "17:00",
      },
    });

    vi.doMock("../../src/lib/deepseek.js", () => ({
      callDeepSeek: mockCallDeepSeek,
      callDeepSeekWithFailure: async (...a: unknown[]) => ({
        response: await mockCallDeepSeek(...a),
      }),
    }));

    mockFetch.mockImplementation(async (url: string, opts?: RequestInit) => {
      if (opts?.method === "POST") {
        return {
          ok: true,
          json: async () => makeSearchResponse(midnightEvent, null),
        };
      }
      if (typeof url === "string" && url.includes("/events/ds-both-1")) {
        return {
          ok: true,
          json: async () => ({
            description: {
              text: "Saturday and Sunday workshop. Bring your laptop and lunch. Registration required. Venue details to be confirmed upon registration.",
            },
          }),
        };
      }
      return { ok: false, status: 404 };
    });

    const result = await scrapeEventbrite();
    expect(result.found).toBe(1);

    const inserted = (upsertEvents as ReturnType<typeof vi.fn>).mock.calls[0][0];
    // Both start and end should be set by DeepSeek
    expect(inserted[0].start_time).toContain("2026-06-01");
    expect(inserted[0].end_time).toContain("2026-06-02");

    vi.doUnmock("../../src/lib/deepseek.js");
  });

  it("DeepSeek enrichment with start_date but no start_time keeps original start_time", async () => {
    process.env.DEEPSEEK_API_KEY = "test-deepseek-key";

    const midnightEvent = [
      {
        id: "ds-notime-1",
        name: "Date Only Event",
        summary:
          "An event where DeepSeek finds the date but not the time for the enrichment process",
        start_date: "2026-05-20",
        start_time: "08:00",
        end_date: "2026-05-20",
        end_time: "08:00",
        is_free: false,
        image: { url: "https://img.evbuc.com/dateonly.jpg" },
        ticket_availability: { is_sold_out: false },
      },
    ];

    const mockCallDeepSeek = vi.fn().mockResolvedValue({
      confidence: 88,
      extracted: {
        start_date: "2026-05-20",
        start_time: null, // No time extracted
        end_date: null,
        end_time: null,
      },
    });

    vi.doMock("../../src/lib/deepseek.js", () => ({
      callDeepSeek: mockCallDeepSeek,
      callDeepSeekWithFailure: async (...a: unknown[]) => ({
        response: await mockCallDeepSeek(...a),
      }),
    }));

    mockFetch.mockImplementation(async (url: string, opts?: RequestInit) => {
      if (opts?.method === "POST") {
        return {
          ok: true,
          json: async () => makeSearchResponse(midnightEvent, null),
        };
      }
      if (typeof url === "string" && url.includes("/events/ds-notime-1")) {
        return {
          ok: true,
          json: async () => ({
            description: {
              text: "Come join us for a special day event in May. Details will be announced closer to the date. Location: Singapore Convention Centre.",
            },
          }),
        };
      }
      return { ok: false, status: 404 };
    });

    const result = await scrapeEventbrite();
    expect(result.found).toBe(1);
    const inserted = (upsertEvents as ReturnType<typeof vi.fn>).mock.calls[0][0];
    // start_time should remain midnight UTC (the original) since DeepSeek had no time
    expect(inserted[0].start_time).toBe("2026-05-20T00:00:00.000Z");
    expect(inserted[0].review_status).toBe("auto_resolved");

    vi.doUnmock("../../src/lib/deepseek.js");
  });

  it("handles DeepSeek failure gracefully during enrichment", async () => {
    process.env.DEEPSEEK_API_KEY = "test-deepseek-key";

    const midnightEvent = [
      {
        id: "ds-fail-1",
        name: "Failing DeepSeek Event",
        summary: "An event where DeepSeek will throw an error during enrichment process",
        start_date: "2026-05-20",
        start_time: "08:00",
        end_date: "2026-05-20",
        end_time: "08:00",
        is_free: false,
        image: { url: "https://img.evbuc.com/fail.jpg" },
        ticket_availability: { is_sold_out: false },
      },
    ];

    const mockCallDeepSeek = vi.fn().mockRejectedValue(new Error("DeepSeek API error"));

    vi.doMock("../../src/lib/deepseek.js", () => ({
      callDeepSeek: mockCallDeepSeek,
      callDeepSeekWithFailure: async (...a: unknown[]) => ({
        response: await mockCallDeepSeek(...a),
      }),
    }));

    mockFetch.mockImplementation(async (url: string, opts?: RequestInit) => {
      if (opts?.method === "POST") {
        return {
          ok: true,
          json: async () => makeSearchResponse(midnightEvent, null),
        };
      }
      if (typeof url === "string" && url.includes("/events/ds-fail-1")) {
        return {
          ok: true,
          json: async () => ({
            description: {
              text: "This is a long enough description for the event that should trigger DeepSeek enrichment attempt but DeepSeek will fail with an API error.",
            },
          }),
        };
      }
      return { ok: false, status: 404 };
    });

    const result = await scrapeEventbrite();
    // Should succeed despite DeepSeek error
    expect(result.found).toBe(1);
    const inserted = (upsertEvents as ReturnType<typeof vi.fn>).mock.calls[0][0];
    // PR 6c — DeepSeek threw; the per-cron review_status flag is gone.
    // applyOccurrenceAutoFix (in upsertEvents) handles retry inline.
    expect(inserted[0].review_status ?? null).toBeNull();

    vi.doUnmock("../../src/lib/deepseek.js");
  });

  it("skips DeepSeek enrichment when no API key is set", async () => {
    delete process.env.DEEPSEEK_API_KEY;

    const midnightEvent = [
      {
        id: "no-key-1",
        name: "No Key Event",
        summary: "An event that would need DeepSeek but API key is not available for enrichment",
        start_date: "2026-05-25",
        start_time: "08:00",
        end_date: "2026-05-25",
        end_time: "08:00",
        is_free: false,
        image: { url: "https://img.evbuc.com/nokey.jpg" },
        ticket_availability: { is_sold_out: false },
      },
    ];

    mockFetch.mockImplementation(async (url: string, opts?: RequestInit) => {
      if (opts?.method === "POST") {
        return {
          ok: true,
          json: async () => makeSearchResponse(midnightEvent, null),
        };
      }
      if (typeof url === "string" && url.includes("/events/no-key-1")) {
        return {
          ok: true,
          json: async () => ({
            description: {
              text: "This event has a long description but no DeepSeek key. The parser will fail and since there is no API key, DeepSeek enrichment will be skipped entirely.",
            },
          }),
        };
      }
      return { ok: false, status: 404 };
    });

    const result = await scrapeEventbrite();
    expect(result.found).toBe(1);
    const inserted = (upsertEvents as ReturnType<typeof vi.fn>).mock.calls[0][0];
    // PR 6c — needs enrichment but no API key. The cron-driven retry flag
    // is gone; applyOccurrenceAutoFix in upsertEvents handles the retry.
    expect(inserted[0].review_status ?? null).toBeNull();
  });

  it("does not update event when DeepSeek returns low confidence", async () => {
    process.env.DEEPSEEK_API_KEY = "test-deepseek-key";

    const midnightEvent = [
      {
        id: "ds-low-1",
        name: "Low Confidence Event",
        summary: "An event where DeepSeek will return low confidence in its date extraction result",
        start_date: "2026-05-15",
        start_time: "08:00",
        end_date: "2026-05-15",
        end_time: "08:00",
        is_free: false,
        image: { url: "https://img.evbuc.com/low.jpg" },
        ticket_availability: { is_sold_out: false },
      },
    ];

    const mockCallDeepSeek = vi.fn().mockResolvedValue({
      confidence: 40,
      extracted: {
        start_date: "2026-05-15",
        start_time: "20:00",
        end_date: null,
        end_time: null,
      },
    });

    vi.doMock("../../src/lib/deepseek.js", () => ({
      callDeepSeek: mockCallDeepSeek,
      callDeepSeekWithFailure: async (...a: unknown[]) => ({
        response: await mockCallDeepSeek(...a),
      }),
    }));

    mockFetch.mockImplementation(async (url: string, opts?: RequestInit) => {
      if (opts?.method === "POST") {
        return {
          ok: true,
          json: async () => makeSearchResponse(midnightEvent, null),
        };
      }
      if (typeof url === "string" && url.includes("/events/ds-low-1")) {
        return {
          ok: true,
          json: async () => ({
            description: {
              text: "Some vague event description that the AI is not confident about parsing, with unclear timing information and ambiguous date references throughout the text.",
            },
          }),
        };
      }
      return { ok: false, status: 404 };
    });

    const result = await scrapeEventbrite();
    expect(result.found).toBe(1);
    const inserted = (upsertEvents as ReturnType<typeof vi.fn>).mock.calls[0][0];
    // PR 6c — DeepSeek confidence < 80; scraper keeps the midnight
    // start_time but no longer stamps the cron-driven retry flag.
    expect(inserted[0].review_status ?? null).toBeNull();
    // Start time should remain midnight UTC
    expect(inserted[0].start_time).toBe("2026-05-15T00:00:00.000Z");

    vi.doUnmock("../../src/lib/deepseek.js");
  });

  it("handles midnight-UTC event with no end_time (daysDiff ternary else branch)", async () => {
    // This event is midnight UTC (08:00 SGT) and has NO end_date,
    // so end_time will be null and daysDiff defaults to 0
    const noEndEvent = [
      {
        id: "no-end-1",
        name: "Open-Ended Gathering",
        summary:
          "A gathering with no defined end time or date that is long enough for description enrichment",
        start_date: "2026-06-10",
        start_time: "08:00",
        // No end_date or end_time
        is_free: true,
        image: { url: "https://img.evbuc.com/open.jpg" },
        ticket_availability: { is_sold_out: false },
      },
    ];

    mockFetch.mockImplementation(async (url: string, opts?: RequestInit) => {
      if (opts?.method === "POST") {
        return {
          ok: true,
          json: async () => makeSearchResponse(noEndEvent, null),
        };
      }
      // Description endpoint
      if (typeof url === "string" && url.includes("/events/no-end-1")) {
        return {
          ok: true,
          json: async () => ({
            description: { text: null },
          }),
        };
      }
      return { ok: false, status: 404 };
    });

    const result = await scrapeEventbrite();
    expect(result.found).toBe(1);
    const inserted = (upsertEvents as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(inserted[0].end_time).toBeNull();
  });

  it("converts non-SGT event times using the event timezone", async () => {
    // A Singapore-located event whose organiser timezone is "Australia/Sydney"
    // (real shape: "Let's Meditate Singapore", Sahaja Yoga, venue country SG).
    // 13:00 AEST (UTC+10) = 03:00 UTC
    const aestEvent = [
      {
        id: "au-evt-1",
        name: "Let's Meditate Singapore",
        summary: "Guided meditation for Singapore beginners",
        start_date: "2026-05-06",
        start_time: "13:00",
        end_date: "2026-05-06",
        end_time: "15:00",
        timezone: "Australia/Sydney",
        primary_venue: { address: { country: "SG" } },
        is_free: false,
        image: { url: "https://img.evbuc.com/sydney.jpg" },
        ticket_availability: { is_sold_out: false },
      },
    ];

    mockFetch.mockImplementation(async (url: string, opts?: RequestInit) => {
      if (opts?.method === "POST") {
        return {
          ok: true,
          json: async () => makeSearchResponse(aestEvent, null),
        };
      }
      return { ok: false, status: 404 };
    });

    const result = await scrapeEventbrite();
    expect(result.found).toBe(1);

    const inserted = (upsertEvents as ReturnType<typeof vi.fn>).mock.calls[0][0];
    // 13:00 AEST = 03:00 UTC
    expect(inserted[0].start_time).toBe("2026-05-06T03:00:00.000Z");
    // 15:00 AEST = 05:00 UTC
    expect(inserted[0].end_time).toBe("2026-05-06T05:00:00.000Z");
  });

  it("drops an event located in Sydney (deliberate change, 2026-10-02)", async () => {
    // Until 2026-10-02 this exact fixture was kept and only time-converted
    // (0ba5fa20). It is now dropped: `q: "Singapore"` is a keyword match, and
    // overseas rows were a third of every CI run. See isSingaporeEvent.
    const sydneyEvent = {
      id: "au-evt-2",
      name: "Sydney Tech Talk",
      summary: "A tech talk in Sydney, Australia",
      start_date: "2026-05-06",
      start_time: "13:00",
      end_date: "2026-05-06",
      end_time: "15:00",
      timezone: "Australia/Sydney",
      is_free: false,
    };
    mockFetch.mockImplementation(async (_url: string, opts?: RequestInit) => {
      if (opts?.method === "POST") {
        return { ok: true, json: async () => makeSearchResponse([sydneyEvent], null) };
      }
      return { ok: false, status: 404 };
    });

    const result = await scrapeEventbrite();
    expect(result.found).toBe(0);
  });

  it("does not set start date before API start_date for recurring events", async () => {
    // parseRecurringSchedule may return a date earlier than the API's start_date
    // (e.g., "every Tuesday" resolves to next Tuesday from today, but the series
    // actually starts in May). The enrichment logic should clamp to the API date.
    const recurringEvent = [
      {
        id: "clamp-rec-1",
        name: "Free Lunchtime Meditation: Simply Meditate (May 2026)",
        summary: "Weekly meditation session every Tuesday in May",
        start_date: "2026-05-05",
        start_time: "04:30",
        end_date: "2026-05-26",
        end_time: "05:00",
        is_free: true,
        image: { url: "https://img.evbuc.com/meditate.jpg" },
        ticket_availability: { is_sold_out: false },
      },
    ];

    mockFetch.mockImplementation(async (url: string, opts?: RequestInit) => {
      if (opts?.method === "POST") {
        return {
          ok: true,
          json: async () => makeSearchResponse(recurringEvent, null),
        };
      }
      // Description endpoint — use "Tuesday: 12:30pm to 1:00pm" format
      // (colon-separated day:time) so the parser picks it up cleanly
      if (typeof url === "string" && url.includes("/events/clamp-rec-1")) {
        return {
          ok: true,
          json: async () => ({
            description: {
              text: "Every Tuesday: 12:30pm to 1:00pm\nSuitable for beginners. Bring your own mat if you prefer.",
            },
          }),
        };
      }
      return { ok: false, status: 404 };
    });

    const result = await scrapeEventbrite();
    expect(result.found).toBe(1);

    const inserted = (upsertEvents as ReturnType<typeof vi.fn>).mock.calls[0][0];
    // The parser would return the next Tuesday from today (2026-04-21), but
    // the API says the series starts on 2026-05-05. The clamping should
    // ensure the start date is not before the API's start_date.
    const startISO = inserted[0].start_time;
    // Start date in UTC could be May 4 (since 2026-05-05T04:30:00+08:00 = 2026-05-04T20:30Z)
    // but the enriched date should NOT be before 2026-05-05 in SGT
    // 12:30 SGT on 2026-05-05 = 2026-05-05T04:30:00Z
    expect(new Date(startISO).getTime()).toBeGreaterThanOrEqual(
      new Date("2026-05-05T04:30:00.000Z").getTime(),
    );
  });

  it("identifies multi-day recurring events from description matching RECURRING_PATTERN", async () => {
    const recurringDescEvent = [
      {
        id: "rec-desc-1",
        name: "Painting Class",
        summary: "Learn to paint every Saturday at our studio in Singapore",
        start_date: "2026-04-01",
        start_time: "10:00",
        end_date: "2026-06-30",
        end_time: "12:00",
        is_free: false,
        image: { url: "https://img.evbuc.com/paint.jpg" },
        ticket_availability: { is_sold_out: false },
      },
    ];

    mockFetch.mockImplementation(async (url: string, opts?: RequestInit) => {
      if (opts?.method === "POST") {
        return {
          ok: true,
          json: async () => makeSearchResponse(recurringDescEvent, null),
        };
      }
      // Description fetch
      if (typeof url === "string" && url.includes("/events/rec-desc-1")) {
        return {
          ok: true,
          json: async () => ({
            description: {
              text: "Join our painting class every Saturday from 10am to 12pm. All materials provided. Suitable for beginners and intermediate painters.",
            },
          }),
        };
      }
      return { ok: false, status: 404 };
    });

    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-03-25T04:00:00Z"));
    const result = await scrapeEventbrite();
    vi.useRealTimers();
    expect(result.found).toBe(1);

    // The event is multi-day with "every" in its summary, so its description
    // was read ...
    const getUrls = mockFetch.mock.calls
      .filter((c: [string, RequestInit?]) => !c[1]?.method || c[1]?.method === "GET")
      .map((c: [string]) => c[0]);
    expect(getUrls).toContain(
      "https://www.eventbriteapi.com/v3/events/rec-desc-1/?token=test-api-key",
    );
    // ... but "every Saturday from 10am to 12pm" is not a schedule the parsers
    // read, and with DeepSeek off the row keeps the API's start and end.
    const [row] = (upsertEvents as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(row.start_time).toBe("2026-04-01T02:00:00.000Z");
    expect(row.end_time).toBe("2026-06-30T04:00:00.000Z");
    expect(row.raw_date_text).toBe("2026-04-01 10:00");
  });

  // #344: the ToS purge runs right after the scrape and deletes every row with
  // `end_time < now`, so an end written on the start day of a "10pm - 2am"
  // session deleted the row in the 03:00 SGT run of the day it happened.
  describe("a description session past midnight", () => {
    // The daily scrape runs at 03:00 SGT. This one is on a Friday.
    const RUN = new Date("2027-01-08T03:00:00+08:00");

    async function enrichedRow(description: string) {
      const party = {
        id: "ovn1",
        name: "Friday Night Social",
        summary: "Every Friday night",
        start_date: "2027-01-01",
        start_time: "22:00",
        end_date: "2027-03-27",
        end_time: "02:00",
        is_free: true,
        ticket_availability: { is_sold_out: false },
      };
      mockFetch.mockImplementation(async (url: string, opts?: RequestInit) => {
        if (opts?.method === "POST") {
          return { ok: true, json: async () => makeSearchResponse([party], null) };
        }
        if (typeof url === "string" && url.includes("/events/ovn1/")) {
          return { ok: true, json: async () => ({ description: { text: description } }) };
        }
        return { ok: false, status: 404 };
      });
      vi.useFakeTimers({ now: RUN, toFake: ["Date"] });
      try {
        await scrapeEventbrite();
      } finally {
        vi.useRealTimers();
      }
      const [row] = (upsertEvents as ReturnType<typeof vi.fn>).mock.calls[0][0];
      return row;
    }

    it("ends a weekly session on the day after it starts", async () => {
      const row = await enrichedRow(
        "Every Friday, 10pm - 2am. Free entry before 11pm, DJ all night.",
      );
      // Fri 8 Jan 22:00 SGT to Sat 9 Jan 02:00 SGT, after the run that stores it.
      expect(row.start_time).toBe("2027-01-08T14:00:00.000Z");
      expect(row.end_time).toBe("2027-01-08T18:00:00.000Z");
      expect(Date.parse(row.end_time)).toBeGreaterThan(RUN.getTime());
    });

    it("ends the last dated session on the day after that session starts", async () => {
      const row = await enrichedRow(
        "Join us on 8 Jan 2027, 10pm - 2am and again on 15 Jan 2027, 10pm - 2am.",
      );
      // Fri 8 Jan 22:00 SGT to the last session's end, Sat 16 Jan 02:00 SGT.
      expect(row.start_time).toBe("2027-01-08T14:00:00.000Z");
      expect(row.end_time).toBe("2027-01-15T18:00:00.000Z");
    });
  });

  // ----------------------------------------------------------------
  // Price extraction. The destination/search API does NOT return
  // ticket_availability by default, so the scraper must either:
  //   (a) ask for it via expand=ticket_availability, or
  //   (b) fall back to /v3/events/{id}/?expand=ticket_availability for
  //       paid events where the search response had no price.
  // We do both.
  // ----------------------------------------------------------------
  describe("price extraction", () => {
    it("requests ticket_availability via expand on the search API", async () => {
      mockFetch.mockImplementation(async (url: string, opts?: RequestInit) => {
        if (opts?.method === "POST") {
          return { ok: true, json: async () => makeSearchResponse([], null) };
        }
        return { ok: false, status: 404 };
      });

      await scrapeEventbrite();

      // The search call must include expand=ticket_availability somewhere —
      // either in the URL query string or in the JSON body — so the response
      // carries minimum_ticket_price / maximum_ticket_price out of the box.
      const postCall = mockFetch.mock.calls.find(
        (c: [string, RequestInit?]) => c[1]?.method === "POST",
      );
      expect(postCall).toBeDefined();
      const [postUrl, postOpts] = postCall as [string, RequestInit];
      const bodyStr = typeof postOpts.body === "string" ? postOpts.body : "";
      const seenInUrl = postUrl.includes("expand=ticket_availability");
      const seenInBody = bodyStr.includes("ticket_availability");
      expect(seenInUrl || seenInBody).toBe(true);
    });

    it("extracts cost-only price + currency via per-event ticket_classes endpoint", async () => {
      // Issue: EB's ticket_availability.minimum_ticket_price is fee-inclusive
      // (see fetchEventbritePrice doc). The user-visible cost lives in
      // ticket_classes[].cost.value (cents). This test pins that contract.
      const ev = [
        {
          id: "cur-1",
          name: "Concert",
          summary: "A concert",
          start_date: "2026-05-15",
          start_time: "20:00",
          end_date: "2026-05-15",
          end_time: "23:00",
          is_free: false,
          image: { url: "https://img.evbuc.com/c.jpg" },
          ticket_availability: { is_sold_out: false },
        },
      ];

      mockFetch.mockImplementation(async (url: string, opts?: RequestInit) => {
        if (opts?.method === "POST") {
          return { ok: true, json: async () => makeSearchResponse(ev, null) };
        }
        if (typeof url === "string" && url.includes("/events/cur-1/")) {
          return {
            ok: true,
            json: async () => ({
              id: "cur-1",
              is_free: false,
              ticket_classes: [
                { donation: false, hidden: false, cost: { value: 5000, currency: "SGD" } },
                { donation: false, hidden: false, cost: { value: 15000, currency: "SGD" } },
              ],
            }),
          };
        }
        return { ok: false, status: 404 };
      });

      await scrapeEventbrite();
      const inserted = (upsertEvents as ReturnType<typeof vi.fn>).mock.calls[0][0];
      expect(inserted[0].currency).toBe("SGD");
      expect(inserted[0].price_min).toBe(50);
      expect(inserted[0].price_max).toBe(150);
    });

    it("uses per-event ticket_classes endpoint for paid events (cost.value/100)", async () => {
      // After the fee-inclusive bug fix, EVERY paid event triggers a
      // per-event fetch (search-API price is fee-inclusive and unsafe).
      // This test pins that ticket_classes[].cost.value is the canonical
      // numeric source.
      const paidNoPrice = [
        {
          id: "paid-no-price-1",
          name: "Hidden Price Workshop",
          summary: "Paid workshop, price hidden in search",
          start_date: "2026-06-01",
          start_time: "10:00",
          end_date: "2026-06-01",
          end_time: "12:00",
          is_free: false,
          image: { url: "https://img.evbuc.com/w.jpg" },
        },
      ];

      mockFetch.mockImplementation(async (url: string, opts?: RequestInit) => {
        if (opts?.method === "POST") {
          return { ok: true, json: async () => makeSearchResponse(paidNoPrice, null) };
        }
        // Per-event API — returns ticket_classes
        if (typeof url === "string" && url.includes("/events/paid-no-price-1/")) {
          return {
            ok: true,
            json: async () => ({
              id: "paid-no-price-1",
              is_free: false,
              ticket_classes: [
                { donation: false, hidden: false, cost: { value: 3000, currency: "SGD" } },
                { donation: false, hidden: false, cost: { value: 6000, currency: "SGD" } },
              ],
            }),
          };
        }
        return { ok: false, status: 404 };
      });

      await scrapeEventbrite();
      const inserted = (upsertEvents as ReturnType<typeof vi.fn>).mock.calls[0][0];
      expect(inserted[0].price_min).toBe(30);
      expect(inserted[0].price_max).toBe(60);
      expect(inserted[0].currency).toBe("SGD");
    });

    it("does NOT enrich free events with the per-event API (saves quota)", async () => {
      const freeNoPrice = [
        {
          id: "free-1",
          name: "Free Talk",
          summary: "A free talk",
          start_date: "2026-06-01",
          start_time: "10:00",
          end_date: "2026-06-01",
          end_time: "11:00",
          is_free: true,
          image: { url: "https://img.evbuc.com/t.jpg" },
        },
      ];

      mockFetch.mockImplementation(async (url: string, opts?: RequestInit) => {
        if (opts?.method === "POST") {
          return { ok: true, json: async () => makeSearchResponse(freeNoPrice, null) };
        }
        return { ok: false, status: 404 };
      });

      await scrapeEventbrite();
      // No per-event /events/free-1 fetch should fire — free events skip enrichment
      const enrichCall = mockFetch.mock.calls.find((c: [string, RequestInit?]) =>
        c[0].includes("/events/free-1/"),
      );
      expect(enrichCall).toBeUndefined();

      const inserted = (upsertEvents as ReturnType<typeof vi.fn>).mock.calls[0][0];
      expect(inserted[0].is_free).toBe(true);
    });

    // 2026-05-02 audit: 53 eventbrite events had EB API min=0 max=0 currency=USD
    // is_free=true but DB stored is_free=false. Search-API didn't surface
    // is_free correctly, scraper defaulted to false. Per-event API enrichment
    // must lift is_free=true when the canonical API confirms it.
    it("lifts is_free=true from per-event API when search-API misses it", async () => {
      const looksPaid = [
        {
          id: "secretly-free-1",
          name: "Online Seminar",
          summary: "Search API didn't say is_free=true",
          start_date: "2026-06-01",
          start_time: "10:00",
          end_date: "2026-06-01",
          end_time: "11:00",
          is_free: false, // search API got it wrong
          image: { url: "https://img.evbuc.com/x.jpg" },
        },
      ];

      mockFetch.mockImplementation(async (url: string, opts?: RequestInit) => {
        if (opts?.method === "POST") {
          return { ok: true, json: async () => makeSearchResponse(looksPaid, null) };
        }
        if (typeof url === "string" && url.includes("/events/secretly-free-1/")) {
          return {
            ok: true,
            json: async () => ({
              id: "secretly-free-1",
              is_free: true,
              // No ticket_classes (or all donation/zero) — handler should
              // still surface isFree=true via the apiIsFree fallback.
              ticket_classes: [],
            }),
          };
        }
        return { ok: false, status: 404 };
      });

      await scrapeEventbrite();
      const inserted = (upsertEvents as ReturnType<typeof vi.fn>).mock.calls[0][0];
      expect(inserted[0].is_free).toBe(true);
    });

    // After the fee-inclusive bug fix: paid events ALWAYS trigger a
    // per-event ticket_classes fetch, even when search-API exposed a price.
    // Reason: search-API price is fee-inclusive (cost + EB service fee)
    // and unsafe — see fetchEventbritePrice docstring.
    it("ALWAYS re-enriches paid events via per-event fetch (search price is fee-inclusive)", async () => {
      const paidWithSearchPrice = [
        {
          id: "fee-inclusive-1",
          name: "Function Room Rental",
          summary: "Has price already in search but fee-inclusive",
          start_date: "2026-06-01",
          start_time: "10:00",
          end_date: "2026-06-01",
          end_time: "12:00",
          is_free: false,
          image: { url: "https://img.evbuc.com/w.jpg" },
          ticket_availability: {
            // fee-inclusive: $524.99 = $500 cost + $24.99 EB service fee
            minimum_ticket_price: { major_value: "524.99", currency: "SGD" },
            maximum_ticket_price: { major_value: "1258.46", currency: "SGD" },
          },
        },
      ];

      mockFetch.mockImplementation(async (url: string, opts?: RequestInit) => {
        if (opts?.method === "POST") {
          return { ok: true, json: async () => makeSearchResponse(paidWithSearchPrice, null) };
        }
        if (typeof url === "string" && url.includes("/events/fee-inclusive-1/")) {
          // ticket_classes returns cost-only ($500 / $1200)
          return {
            ok: true,
            json: async () => ({
              id: "fee-inclusive-1",
              is_free: false,
              ticket_classes: [
                { donation: false, hidden: false, cost: { value: 50000, currency: "SGD" } },
                { donation: false, hidden: false, cost: { value: 120000, currency: "SGD" } },
              ],
            }),
          };
        }
        return { ok: false, status: 404 };
      });

      await scrapeEventbrite();
      // Per-event call MUST have fired
      const enrichCall = mockFetch.mock.calls.find((c: [string, RequestInit?]) =>
        c[0].includes("/events/fee-inclusive-1/"),
      );
      expect(enrichCall).toBeDefined();
      // And the persisted price is cost-only, not fee-inclusive
      const inserted = (upsertEvents as ReturnType<typeof vi.fn>).mock.calls[0][0];
      expect(inserted[0].price_min).toBe(500);
      expect(inserted[0].price_max).toBe(1200);
    });

    it("filters out donation, hidden, and zero-cost ticket_classes", async () => {
      const ev = [
        {
          id: "filter-1",
          name: "Mixed Tickets",
          summary: "Has donation + hidden + paid + free RSVP tickets",
          start_date: "2026-06-01",
          start_time: "10:00",
          end_date: "2026-06-01",
          end_time: "12:00",
          is_free: false,
          image: { url: "https://img.evbuc.com/m.jpg" },
        },
      ];

      mockFetch.mockImplementation(async (url: string, opts?: RequestInit) => {
        if (opts?.method === "POST") {
          return { ok: true, json: async () => makeSearchResponse(ev, null) };
        }
        if (typeof url === "string" && url.includes("/events/filter-1/")) {
          return {
            ok: true,
            json: async () => ({
              id: "filter-1",
              is_free: false,
              ticket_classes: [
                { donation: true, hidden: false, cost: { value: 0, currency: "SGD" } },
                { donation: false, hidden: true, cost: { value: 99999, currency: "SGD" } },
                { donation: false, hidden: false, cost: { value: 0, currency: "SGD" } }, // free RSVP
                { donation: false, hidden: false, cost: { value: 2500, currency: "SGD" } },
                { donation: false, hidden: false, cost: { value: 7500, currency: "SGD" } },
              ],
            }),
          };
        }
        return { ok: false, status: 404 };
      });

      await scrapeEventbrite();
      const inserted = (upsertEvents as ReturnType<typeof vi.fn>).mock.calls[0][0];
      // Only the two paid-real tickets (25, 75) count
      expect(inserted[0].price_min).toBe(25);
      expect(inserted[0].price_max).toBe(75);
    });
  });
});

// The real occurrence path: a multi-day run whose title reads as recurring
// gets its description fetched (events/{id}/), the schedule in it lands in
// raw_date_text, and the classifier, text parser and generator take it from
// there. The search answers `results`; each events/{id}/ GET answers
// `descriptions[id]`; anything else is a 404.
function serveWithDescriptions(
  results: Record<string, unknown>[],
  descriptions: Record<string, string>,
) {
  mockFetch.mockImplementation(async (url: string, opts?: RequestInit) => {
    if (opts?.method === "POST") {
      return { ok: true, json: async () => makeSearchResponse(results, null) };
    }
    const id = /\/v3\/events\/([^/]+)\/\?/.exec(url)?.[1];
    if (id && !url.includes("expand=ticket_classes") && descriptions[id] !== undefined) {
      return { ok: true, json: async () => ({ description: { text: descriptions[id] } }) };
    }
    return { ok: false, status: 404 };
  });
}

function pendingDates(row: Record<string, unknown>): string[] {
  return ((row._pendingOccurrences ?? []) as { date: string }[]).map((o) => o.date);
}

describe("scrapeEventbrite occurrence integration", () => {
  // The schedule parser dates "the next session" by the clock: pin it before
  // each run.
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  // #266, open: the description pass runs parseRecurringSchedule first, and a
  // schedule with no dates in it sets end_time to the FIRST session, so the
  // occurrence window below is one day long. The three runs here pin that.
  // With the end left at the API's, the old mocked-parser versions of these
  // tests expected 13 Saturdays, 51 days (9 Jan - 28 Feb) and 6 nights (4-9 Jan);
  // the two cases after them pin those windows on a schedule with no end.
  it("marks a weekly run recurring but, its end cut to the first session, gives it no sessions (#266, open)", async () => {
    serveWithDescriptions(
      [
        {
          id: "occ-rec-1",
          name: "Every Saturday Morning Run",
          summary: "Weekly running group every Saturday",
          start_date: "2026-04-01",
          start_time: "07:00",
          end_date: "2026-06-30",
          end_time: "08:30",
          is_free: true,
          image: { url: "https://img.evbuc.com/run.jpg" },
          ticket_availability: { is_sold_out: false },
        },
      ],
      { "occ-rec-1": "Every Saturday, 7am to 8.30am. Meet at the park entrance." },
    );
    vi.setSystemTime(new Date("2026-03-25T04:00:00Z"));

    const result = await scrapeEventbrite();
    expect(result.found).toBe(1);
    const [row] = (upsertEvents as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(row.is_recurring).toBe(true);
    expect(row.raw_date_text).toBe(
      "2026-04-01 07:00 | desc: Every Saturday, 7am to 8.30am. Meet at the park entrance.",
    );
    expect(row.recurrence_pattern).toBe(row.raw_date_text);
    // 07:00-08:30 SGT on 1 Apr, the series start; the 30 Jun end is gone.
    expect(row.start_time).toBe("2026-03-31T23:00:00.000Z");
    expect(row.end_time).toBe("2026-04-01T00:30:00.000Z");
    // No Saturday between 1 Apr and 1 Apr.
    expect(pendingDates(row)).toEqual([]);
  });

  it("gives a daily run one session, its end cut to the first (#266, open)", async () => {
    // 07:00 SGT on 9 Jan is 23:00 UTC on 8 Jan. The occurrence window still
    // takes the SGT day of start and end, which is now 9 Jan for both.
    serveWithDescriptions(
      [
        {
          id: "occ-dawn-1",
          name: "Daily Dawn Run",
          summary: "Run at dawn every day",
          start_date: "2027-01-09",
          start_time: "07:00",
          end_date: "2027-02-28",
          end_time: "07:30",
          is_free: true,
          image: { url: "https://img.evbuc.com/dawn.jpg" },
          ticket_availability: { is_sold_out: false },
        },
      ],
      { "occ-dawn-1": "Every Monday to Sunday, 7am to 7.30am. All levels welcome." },
    );
    vi.setSystemTime(new Date("2027-01-01T04:00:00Z"));

    await scrapeEventbrite();

    const [row] = (upsertEvents as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(row.start_time).toBe("2027-01-08T23:00:00.000Z");
    expect(row.end_time).toBe("2027-01-08T23:30:00.000Z");
    expect(pendingDates(row)).toEqual(["2027-01-09"]);
  });

  it("gives a nightly run one night, its end cut to the first (#266, open)", async () => {
    // Nightly 21:00 to 02:00 SGT, 4-10 Jan. The cut ends it at 02:00 after the
    // first night. Until #344 that end was 02:00 on the START day, five hours
    // before the first show, and no night was generated.
    serveWithDescriptions(
      [
        {
          id: "occ-night-1",
          name: "Nightly Late Show",
          summary: "A late show every night",
          start_date: "2027-01-04",
          start_time: "21:00",
          end_date: "2027-01-10",
          end_time: "02:00",
          is_free: true,
          image: { url: "https://img.evbuc.com/night.jpg" },
          ticket_availability: { is_sold_out: false },
        },
      ],
      { "occ-night-1": "Every Monday to Sunday, 9pm to 2am." },
    );
    vi.setSystemTime(new Date("2027-01-01T04:00:00Z"));

    await scrapeEventbrite();

    const [row] = (upsertEvents as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(row.start_time).toBe("2027-01-04T13:00:00.000Z");
    expect(row.end_time).toBe("2027-01-04T18:00:00.000Z");
    expect(row.is_recurring).toBe(true);
    expect(pendingDates(row)).toEqual(["2027-01-04"]);
  });

  // A schedule with a start and no end leaves end_time as the API gave it, so
  // the occurrence window runs from the SGT day of the start to the SGT day the
  // last session starts (`lastSessionDate`).
  it("bounds a daily run whose schedule gives no end by the SGT days of the API's start and end", async () => {
    // 07:00 SGT on 9 Jan is 23:00 UTC on 8 Jan; 07:30 SGT on 28 Feb is 23:30
    // UTC on 27 Feb. Reading either day in UTC loses a session.
    serveWithDescriptions(
      [
        {
          id: "occ-dawn-2",
          name: "Daily Dawn Run",
          summary: "Run at dawn every day",
          start_date: "2027-01-09",
          start_time: "07:00",
          end_date: "2027-02-28",
          end_time: "07:30",
          is_free: true,
          image: { url: "https://img.evbuc.com/dawn.jpg" },
          ticket_availability: { is_sold_out: false },
        },
      ],
      { "occ-dawn-2": "Mon - Sun, 7am. All levels welcome, meet at the park entrance." },
    );
    vi.setSystemTime(new Date("2027-01-01T04:00:00Z"));

    await scrapeEventbrite();

    const [row] = (upsertEvents as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(row.start_time).toBe("2027-01-08T23:00:00.000Z");
    expect(row.end_time).toBe("2027-02-27T23:30:00.000Z");
    const dates = pendingDates(row);
    expect(dates[0]).toBe("2027-01-09");
    expect(dates.at(-1)).toBe("2027-02-28");
    expect(dates).toHaveLength(51);
  });

  it("ends a nightly run whose schedule gives no end on the SGT day its last night starts", async () => {
    // 21:00 SGT nightly, the API's end 02:00 SGT on 10 Jan: the last night
    // starts on 9 Jan, so 4-9 Jan is 6 nights, not 7.
    serveWithDescriptions(
      [
        {
          id: "occ-night-2",
          name: "Nightly Late Show",
          summary: "A late show every night",
          start_date: "2027-01-04",
          start_time: "21:00",
          end_date: "2027-01-10",
          end_time: "02:00",
          is_free: true,
          image: { url: "https://img.evbuc.com/night.jpg" },
          ticket_availability: { is_sold_out: false },
        },
      ],
      { "occ-night-2": "Every Monday to Sunday, 9pm till late. Doors open at 8.30pm." },
    );
    vi.setSystemTime(new Date("2027-01-01T04:00:00Z"));

    await scrapeEventbrite();

    const [row] = (upsertEvents as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(row.start_time).toBe("2027-01-04T13:00:00.000Z");
    expect(row.end_time).toBe("2027-01-09T18:00:00.000Z");
    expect(pendingDates(row)).toEqual([
      "2027-01-04",
      "2027-01-05",
      "2027-01-06",
      "2027-01-07",
      "2027-01-08",
      "2027-01-09",
    ]);
  });

  it("does not set is_recurring for a single evening", async () => {
    serveWithDescriptions(
      [
        {
          id: "occ-single-1",
          name: "One-time Gala Dinner",
          summary: "Annual gala dinner",
          start_date: "2026-05-20",
          start_time: "19:00",
          end_date: "2026-05-20",
          end_time: "23:00",
          is_free: false,
          image: { url: "https://img.evbuc.com/gala.jpg" },
          ticket_availability: { is_sold_out: false },
        },
      ],
      {},
    );

    const result = await scrapeEventbrite();
    expect(result.found).toBe(1);
    const inserted = (upsertEvents as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(inserted[0].is_recurring).toBeUndefined();
    expect((inserted[0] as Record<string, unknown>)._pendingOccurrences).toBeUndefined();
  });
});

describe("toISOTimestamp", () => {
  it("converts SGT evening time to UTC", () => {
    // 18:30 SGT = 10:30 UTC
    expect(toISOTimestamp("2026-04-20", "18:30")).toBe("2026-04-20T10:30:00.000Z");
  });

  it("converts SGT 08:00 to midnight UTC", () => {
    // 08:00 SGT = 00:00 UTC
    expect(toISOTimestamp("2026-04-20", "08:00")).toBe("2026-04-20T00:00:00.000Z");
  });

  it("converts SGT midnight to previous day UTC", () => {
    // 00:00 SGT = 16:00 UTC previous day
    expect(toISOTimestamp("2026-04-20", "00:00")).toBe("2026-04-19T16:00:00.000Z");
  });

  it("converts AEST time correctly when timezone is provided", () => {
    // 13:00 AEST (UTC+10) = 03:00 UTC
    const result = toISOTimestamp("2026-05-06", "13:00", "Australia/Sydney");
    expect(result).toBe("2026-05-06T03:00:00.000Z");
  });

  it("converts ADT time correctly when timezone is provided", () => {
    // 09:00 ADT (UTC-3) = 12:00 UTC
    const result = toISOTimestamp("2026-06-03", "09:00", "America/Halifax");
    expect(result).toBe("2026-06-03T12:00:00.000Z");
  });

  it("defaults to SGT when no timezone provided", () => {
    // 13:00 SGT (UTC+8) = 05:00 UTC
    const result = toISOTimestamp("2026-05-06", "13:00");
    expect(result).toBe("2026-05-06T05:00:00.000Z");
  });

  it("defaults to SGT when Asia/Singapore timezone is explicitly provided", () => {
    // 13:00 SGT (UTC+8) = 05:00 UTC — same as no timezone
    const result = toISOTimestamp("2026-05-06", "13:00", "Asia/Singapore");
    expect(result).toBe("2026-05-06T05:00:00.000Z");
  });

  it("converts ICT (Bangkok UTC+7) to UTC", () => {
    // 18:00 Bangkok (UTC+7) = 11:00 UTC
    const result = toISOTimestamp("2026-04-25", "18:00", "Asia/Bangkok");
    expect(result).toBe("2026-04-25T11:00:00.000Z");
  });

  it("converts AEST (Sydney UTC+10) to UTC for the audit case", () => {
    // 13:00 Sydney (UTC+10) = 03:00 UTC
    const result = toISOTimestamp("2026-05-06", "13:00", "Australia/Sydney");
    expect(result).toBe("2026-05-06T03:00:00.000Z");
  });

  it("matches SGT pure +08:00 path when timezone is Asia/Singapore", () => {
    // 20:10 SGT = 12:10 UTC
    const result = toISOTimestamp("2026-05-18", "20:10", "Asia/Singapore");
    expect(result).toBe("2026-05-18T12:10:00.000Z");
  });

  it("falls back to SGT when timezone is empty string", () => {
    // 20:10 SGT = 12:10 UTC
    const result = toISOTimestamp("2026-05-18", "20:10", "");
    expect(result).toBe("2026-05-18T12:10:00.000Z");
  });

  it("converts US Eastern winter (EST, UTC-5) to UTC", () => {
    // 09:00 New York 2026-01-15 (EST, UTC-5) = 14:00 UTC
    const result = toISOTimestamp("2026-01-15", "09:00", "America/New_York");
    expect(result).toBe("2026-01-15T14:00:00.000Z");
  });

  it("converts US Eastern summer (EDT, UTC-4) to UTC across DST boundary", () => {
    // 09:00 New York 2026-07-15 (EDT, UTC-4) = 13:00 UTC
    const result = toISOTimestamp("2026-07-15", "09:00", "America/New_York");
    expect(result).toBe("2026-07-15T13:00:00.000Z");
  });
});

describe("isMidnightUTC", () => {
  it("returns true for midnight UTC timestamp", () => {
    expect(isMidnightUTC("2026-04-20T00:00:00.000Z")).toBe(true);
  });

  it("returns false for non-midnight UTC timestamp", () => {
    expect(isMidnightUTC("2026-04-20T10:30:00.000Z")).toBe(false);
  });

  it("returns false for afternoon UTC timestamp", () => {
    expect(isMidnightUTC("2026-04-19T16:00:00.000Z")).toBe(false);
  });
});

describe("fetchImageUrl", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("falls back to bare url when no image_sizes provided", async () => {
    mockFetch.mockResolvedValueOnce({
      ok: true,
      json: async () => ({ url: "https://img.evbuc.com/photo.jpg" }),
    });

    const result = await fetchImageUrl("12345");
    expect(result).toBe("https://img.evbuc.com/photo.jpg");
  });

  it("prefers image_sizes.large over the full-resolution url", async () => {
    mockFetch.mockResolvedValueOnce({
      ok: true,
      json: async () => ({
        url: "https://img.evbuc.com/original-w-8028.jpg",
        image_sizes: {
          large: "https://img.evbuc.com/large-w-1024.jpg",
          medium: "https://img.evbuc.com/medium-w-640.jpg",
          small: "https://img.evbuc.com/small-w-320.jpg",
        },
      }),
    });

    const result = await fetchImageUrl("12345");
    expect(result).toBe("https://img.evbuc.com/large-w-1024.jpg");
  });

  it("falls back to medium then small if large absent", async () => {
    mockFetch.mockResolvedValueOnce({
      ok: true,
      json: async () => ({
        image_sizes: {
          medium: "https://img.evbuc.com/medium-w-640.jpg",
          small: "https://img.evbuc.com/small-w-320.jpg",
        },
      }),
    });

    const result = await fetchImageUrl("12345");
    expect(result).toBe("https://img.evbuc.com/medium-w-640.jpg");
  });

  it("falls back to image_sizes.small when only small is provided", async () => {
    mockFetch.mockResolvedValueOnce({
      ok: true,
      json: async () => ({ image_sizes: { small: "https://img.evbuc.com/small.jpg" } }),
    });

    const result = await fetchImageUrl("12345");
    expect(result).toBe("https://img.evbuc.com/small.jpg");
  });

  // #289: a failed request rejects with the failure the run records, named by
  // its url without the `?token=` that carries the API key.
  it("rejects with the status when API returns non-ok", async () => {
    mockFetch.mockResolvedValueOnce({ ok: false, status: 404 });

    await expect(fetchImageUrl("99999")).rejects.toMatchObject({
      failure: {
        source: "eventbrite",
        url: "https://www.eventbriteapi.com/v3/media/99999/",
        status: 404,
      },
    });
  });

  it("rejects with the error when fetch throws", async () => {
    mockFetch.mockRejectedValueOnce(new Error("Network error"));

    await expect(fetchImageUrl("99999")).rejects.toMatchObject({
      failure: {
        source: "eventbrite",
        url: "https://www.eventbriteapi.com/v3/media/99999/",
        error: "Network error",
      },
    });
  });

  it("returns null when response has neither url nor image_sizes", async () => {
    mockFetch.mockResolvedValueOnce({
      ok: true,
      json: async () => ({}),
    });

    const result = await fetchImageUrl("12345");
    expect(result).toBeNull();
  });

  it("accepts numeric imageId", async () => {
    mockFetch.mockResolvedValueOnce({
      ok: true,
      json: async () => ({ url: "https://img.evbuc.com/num.jpg" }),
    });

    const result = await fetchImageUrl(12345);
    expect(result).toBe("https://img.evbuc.com/num.jpg");
    expect(mockFetch.mock.calls[0][0]).toContain("/media/12345/");
  });
});

describe("fetchEventbriteDescription", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("returns description text from API", async () => {
    mockFetch.mockResolvedValueOnce({
      ok: true,
      json: async () => ({ description: { text: "A wonderful event about art and music." } }),
    });

    const result = await fetchEventbriteDescription("evt-001");
    expect(result).toBe("A wonderful event about art and music.");
  });

  it("returns null when description.text is missing", async () => {
    mockFetch.mockResolvedValueOnce({
      ok: true,
      json: async () => ({ description: {} }),
    });

    const result = await fetchEventbriteDescription("evt-002");
    expect(result).toBeNull();
  });

  it("rejects with the status when API returns non-ok", async () => {
    mockFetch.mockResolvedValueOnce({ ok: false, status: 500 });

    await expect(fetchEventbriteDescription("evt-003")).rejects.toMatchObject({
      failure: {
        source: "eventbrite",
        url: "https://www.eventbriteapi.com/v3/events/evt-003/",
        status: 500,
      },
    });
  });

  it("rejects with the error when fetch throws", async () => {
    mockFetch.mockRejectedValueOnce(new Error("Timeout"));

    await expect(fetchEventbriteDescription("evt-004")).rejects.toMatchObject({
      failure: {
        source: "eventbrite",
        url: "https://www.eventbriteapi.com/v3/events/evt-004/",
        error: "Timeout",
      },
    });
  });

  it("calls the correct API URL with token", async () => {
    mockFetch.mockResolvedValueOnce({
      ok: true,
      json: async () => ({ description: { text: "test" } }),
    });

    await fetchEventbriteDescription("evt-005");
    const calledUrl = mockFetch.mock.calls[0][0];
    expect(calledUrl).toContain("/events/evt-005/");
    expect(calledUrl).toContain("token=test-api-key");
  });
});

describe("title-based end_date fix", () => {
  it("extracts end_date from title when API end_date equals start_date", async () => {
    // Simulates: "Aquatic Movement Teacher Training (22-25 June 2026)"
    // API returns end_date = start_date (collapsed)
    const event = {
      id: "multi-day-1",
      name: "Aquatic Movement Teacher Training Singapore — Foundation (22-25 June 2026)",
      start_date: "2026-06-22",
      end_date: "2026-06-22",
      start_time: "04:00",
      end_time: "13:00",
      timezone: "Asia/Singapore",
      primary_venue: { address: { country: "SG" } },
      image_id: null,
      summary: "4-day training",
      ticket_availability: {},
      tag_name: null,
    };

    mockFetch
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          events: {
            results: [event],
            pagination: { has_more_items: false },
          },
        }),
      })
      // The keyword search, which runs second.
      .mockResolvedValueOnce({ ok: true, json: async () => makeSearchResponse([], null) });

    await scrapeEventbrite();

    const inserted = (upsertEvents as ReturnType<typeof vi.fn>).mock.calls[0]?.[0];
    expect(inserted).toBeDefined();
    expect(inserted.length).toBe(1);

    // End time should be Jun 25, not Jun 22
    const endDate = new Date(inserted[0].end_time);
    const endSGT = endDate.toLocaleDateString("en-CA", { timeZone: "Asia/Singapore" });
    expect(endSGT).toBe("2026-06-25");
  });
});

describe("eventbrite DeepSeek answer cache", () => {
  /**
   * 2026-09-05: two calls for "Professional Business Networking Session with
   * BNI Ambitious Singapore" (992 + 1,267 tokens, both logged `resolved`), and
   * the events show up in NO section of the digest. The cache write sat inside
   * the `confidence >= 80 && start_date` branch, so an answer that named no
   * usable time was thrown away and re-bought on the next scrape — and on
   * every scrape after that.
   */
  it("remembers a confident 'no usable time' answer instead of re-buying it", async () => {
    process.env.DEEPSEEK_API_KEY = "test-key";
    const noTime = {
      extracted: { start_date: null, start_time: null, end_date: null, end_time: null },
      is_reusable: false,
      confidence: 95,
      rule: null,
    };
    vi.doMock("../../src/lib/deepseek.js", () => ({
      callDeepSeek: vi.fn().mockResolvedValue(noTime),
      callDeepSeekWithFailure: vi.fn().mockResolvedValue({ response: noTime }),
    }));

    const midnightEvent = [
      {
        id: "no-time-1",
        name: "Professional Business Networking Session with BNI Ambitious Singapore",
        summary: "A networking session whose description never names a clock time at all",
        start_date: "2026-09-10",
        start_time: "08:00",
        end_date: "2026-09-10",
        end_time: "08:00",
        is_free: false,
        image: { url: "https://img.evbuc.com/bni.jpg" },
        ticket_availability: { is_sold_out: false },
      },
    ];

    mockFetch.mockImplementation(async (url: string, opts?: RequestInit) => {
      if (opts?.method === "POST") {
        return { ok: true, json: async () => makeSearchResponse(midnightEvent, null) };
      }
      if (typeof url === "string" && url.includes("/events/no-time-1")) {
        return {
          ok: true,
          json: async () => ({
            description: {
              text: "Join us for a productive networking session with local business owners. Bring plenty of business cards and an appetite for referrals.",
            },
          }),
        };
      }
      return { ok: false, status: 404 };
    });

    await scrapeEventbrite();

    expect(mockPutCachedDate).toHaveBeenCalledWith("eventbrite", expect.any(String), {
      startTime: null,
      endTime: null,
      confidence: 95,
    });

    vi.doUnmock("../../src/lib/deepseek.js");
  });

  it("spends no call when the cache already holds that no-time answer", async () => {
    process.env.DEEPSEEK_API_KEY = "test-key";
    // ONE spy behind both entry points. Asserting only on
    // `callDeepSeekWithFailure` would pass vacuously against any code that
    // still went through `callDeepSeek` — verified: this case passed against
    // the unfixed source for exactly that reason.
    const askedDeepSeek = vi.fn().mockResolvedValue({ response: null });
    vi.doMock("../../src/lib/deepseek.js", () => ({
      callDeepSeek: askedDeepSeek,
      callDeepSeekWithFailure: askedDeepSeek,
    }));
    mockGetCachedDate.mockResolvedValue({
      startTime: null,
      endTime: null,
      confidence: 95,
      isRecurring: false,
      occurrenceDates: null,
    });

    const midnightEvent = [
      {
        id: "no-time-2",
        name: "Professional Business Networking Session with BNI Ambitious Singapore",
        summary: "The same series, one week later, same description, same missing clock time",
        start_date: "2026-09-17",
        start_time: "08:00",
        end_date: "2026-09-17",
        end_time: "08:00",
        is_free: false,
        image: { url: "https://img.evbuc.com/bni.jpg" },
        ticket_availability: { is_sold_out: false },
      },
    ];

    mockFetch.mockImplementation(async (url: string, opts?: RequestInit) => {
      if (opts?.method === "POST") {
        return { ok: true, json: async () => makeSearchResponse(midnightEvent, null) };
      }
      if (typeof url === "string" && url.includes("/events/no-time-2")) {
        return {
          ok: true,
          json: async () => ({
            description: {
              text: "Join us for a productive networking session with local business owners. Bring plenty of business cards and an appetite for referrals.",
            },
          }),
        };
      }
      return { ok: false, status: 404 };
    });

    await scrapeEventbrite();

    expect(askedDeepSeek).not.toHaveBeenCalled();
    // Nothing new to store, either — the row is already there.
    expect(mockPutCachedDate).not.toHaveBeenCalled();

    vi.doUnmock("../../src/lib/deepseek.js");
  });
});

/**
 * The 70-79 band — the hole sistic's `fetchDetailTime` had (470d8199), here
 * too: this path applies at 80, the cache floor was 80, so a 75 was billed,
 * discarded, left no row, and was bought again on every scrape. Stored before
 * the gate now, and the cached copy gated exactly like a fresh one.
 */
describe("eventbrite DeepSeek answer cache — the 70-79 band", () => {
  const borderline = {
    extracted: { start_date: "2026-09-10", start_time: "19:00", end_date: null, end_time: null },
    is_reusable: false,
    confidence: 75,
    rule: null,
  };
  const midnightEvent = [
    {
      id: "borderline-1",
      name: "Rooftop Sundowner Social",
      summary: "An evening social whose description hints at a time but never states it plainly",
      start_date: "2026-09-10",
      start_time: "08:00",
      end_date: "2026-09-10",
      end_time: "08:00",
      is_free: false,
      image: { url: "https://img.evbuc.com/sundowner.jpg" },
      ticket_availability: { is_sold_out: false },
    },
  ];

  function serve() {
    mockFetch.mockImplementation(async (url: string, opts?: RequestInit) => {
      if (opts?.method === "POST") {
        return { ok: true, json: async () => makeSearchResponse(midnightEvent, null) };
      }
      if (typeof url === "string" && url.includes("/events/borderline-1")) {
        return {
          ok: true,
          json: async () => ({
            description: {
              text: "Catch the sunset with us on the rooftop. Drinks flow as the sun goes down over the bay, music until late.",
            },
          }),
        };
      }
      return { ok: false, status: 404 };
    });
  }

  async function startOf(): Promise<string> {
    const { upsertEvents } = await import("../../src/lib/upsert.js");
    const rows = vi.mocked(upsertEvents).mock.calls[0][0] as Array<Record<string, unknown>>;
    return rows.find((e) => e.source_id === "borderline-1")!.start_time as string;
  }

  it("stores a 75 it does not apply, and asks with sistic-style applyFloor", async () => {
    process.env.DEEPSEEK_API_KEY = "test-key";
    const asked = vi.fn().mockResolvedValue({ response: borderline });
    vi.doMock("../../src/lib/deepseek.js", () => ({
      callDeepSeek: asked,
      callDeepSeekWithFailure: asked,
    }));
    serve();

    await scrapeEventbrite();

    expect(asked).toHaveBeenCalledWith(
      "eventbrite",
      expect.any(String),
      expect.objectContaining({ title: "Rooftop Sundowner Social", applyFloor: 80 }),
    );
    expect(mockPutCachedDate).toHaveBeenCalledWith("eventbrite", expect.any(String), {
      startTime: "2026-09-10T11:00:00.000Z",
      endTime: null,
      confidence: 75,
    });
    // Not applied: the API's own start stands.
    expect(await startOf()).toBe("2026-09-10T00:00:00.000Z");

    vi.doUnmock("../../src/lib/deepseek.js");
  });

  it("a cached 75 spends no call and is still not applied", async () => {
    process.env.DEEPSEEK_API_KEY = "test-key";
    const asked = vi.fn().mockResolvedValue({ response: borderline });
    vi.doMock("../../src/lib/deepseek.js", () => ({
      callDeepSeek: asked,
      callDeepSeekWithFailure: asked,
    }));
    mockGetCachedDate.mockResolvedValue({
      startTime: "2026-09-10T11:00:00+00:00",
      endTime: null,
      confidence: 75,
      isRecurring: false,
      occurrenceDates: null,
    });
    serve();

    await scrapeEventbrite();

    expect(asked).not.toHaveBeenCalled();
    expect(mockPutCachedDate).not.toHaveBeenCalled();
    expect(await startOf()).toBe("2026-09-10T00:00:00.000Z");

    vi.doUnmock("../../src/lib/deepseek.js");
  });

  it("a cached 85 is still applied (old behaviour)", async () => {
    process.env.DEEPSEEK_API_KEY = "test-key";
    const asked = vi.fn().mockResolvedValue({ response: borderline });
    vi.doMock("../../src/lib/deepseek.js", () => ({
      callDeepSeek: asked,
      callDeepSeekWithFailure: asked,
    }));
    mockGetCachedDate.mockResolvedValue({
      startTime: "2026-09-10T11:00:00+00:00",
      endTime: null,
      confidence: 85,
      isRecurring: false,
      occurrenceDates: null,
    });
    serve();

    await scrapeEventbrite();

    expect(asked).not.toHaveBeenCalled();
    expect(await startOf()).toBe("2026-09-10T11:00:00.000Z");

    vi.doUnmock("../../src/lib/deepseek.js");
  });
});

/**
 * Whatever DeepSeek fixes here has to show up in the digest.
 *
 * 2026-09-05: subject line "6 auto-fixed", table listing six sportshub rows —
 * and, further down the same email, two eventbrite date calls marked
 * `resolved`. Those two events appear in no section of the digest at all,
 * because `recordDateAutoResolved` had a single caller in `lib/inline-autofix.ts`
 * and eventbrite reaches DeepSeek by its own path. The live table holds 29
 * eventbrite rows at `review_status = auto_resolved`, none of which was ever
 * reported.
 */
describe("eventbrite date fixes reach the digest", () => {
  it("reports a fresh DeepSeek resolution", async () => {
    process.env.DEEPSEEK_API_KEY = "test-key";
    const answer = {
      confidence: 95,
      extracted: {
        start_date: "2026-05-10",
        start_time: "19:30",
        end_date: null,
        end_time: null,
      },
    };
    vi.doMock("../../src/lib/deepseek.js", () => ({
      callDeepSeek: vi.fn().mockResolvedValue(answer),
      callDeepSeekWithFailure: vi.fn().mockResolvedValue({ response: answer }),
    }));

    const midnightEvent = [
      {
        id: "report-1",
        name: "Mystery Night Show",
        summary: "A mysterious show with no clear schedule info that is longer than twenty chars",
        start_date: "2026-05-10",
        start_time: "08:00",
        end_date: "2026-05-10",
        end_time: "08:00",
        is_free: false,
        image: { url: "https://img.evbuc.com/mystery.jpg" },
        ticket_availability: { is_sold_out: false },
      },
    ];

    mockFetch.mockImplementation(async (url: string, opts?: RequestInit) => {
      if (opts?.method === "POST") {
        return { ok: true, json: async () => makeSearchResponse(midnightEvent, null) };
      }
      if (typeof url === "string" && url.includes("/events/report-1")) {
        return {
          ok: true,
          json: async () => ({
            description: {
              text: "Join us for an evening of mystery and excitement. The show starts when the sun goes down, doors open early for VIP guests.",
            },
          }),
        };
      }
      return { ok: false, status: 404 };
    });

    const { drainAutoFix, resetAutoFixBuffer } = await import("../../src/lib/autofix-buffer.js");
    resetAutoFixBuffer();
    await scrapeEventbrite();
    const drained = drainAutoFix();

    expect(drained.date.autoResolved).toEqual([
      expect.objectContaining({ title: "Mystery Night Show", source: "eventbrite" }),
    ]);

    vi.doUnmock("../../src/lib/deepseek.js");
  });
});

// Shapes below are copied from live /destination/search/ responses (2026-10-02
// sweep of 4,966 events). `q: "Singapore"` is a keyword match, not a location
// filter, and from the CI runner's egress it returned overseas online courses
// (SimpliAxis SAFe trainings in America/Toronto) that rendered as 9pm–2am SGT
// rows on the weekend page.
const SG_LOCATIONS = [
  { type: "continent", id: "102191569", name: "Asia" },
  { type: "country", id: "85632605", name: "Singapore" },
  { type: "region", id: "85677041", name: "Central Singapore" },
  { type: "locality", id: "102032341", name: "Singapore" },
];
const JB_LOCATIONS = [
  { type: "continent", id: "102191569", name: "Asia" },
  { type: "country", id: "85632509", name: "Malaysia" },
];

describe("isSingaporeEvent", () => {
  it("keeps an event whose search `locations` country is Singapore", () => {
    expect(isSingaporeEvent({ timezone: "Asia/Singapore", locations: SG_LOCATIONS })).toBe(true);
  });

  it("trusts a Singapore location over a wrong organiser timezone", () => {
    // Teacher 2026 conference at Suntec, organiser timezone Asia/Calcutta.
    expect(isSingaporeEvent({ timezone: "Asia/Calcutta", locations: SG_LOCATIONS })).toBe(true);
  });

  it("drops a physical event located outside Singapore", () => {
    // TECHSPO Johor Bahru 2027 — matched the keyword, venue is in Malaysia.
    expect(
      isSingaporeEvent({
        timezone: "Asia/Kuala_Lumpur",
        locations: JB_LOCATIONS,
        primary_venue: { address: { country: "MY" } },
      }),
    ).toBe(false);
  });

  it("falls back to the venue country when `locations` is empty", () => {
    // Pulau Hantu intertidal tour: locations [], venue SG, timezone Asia/Jakarta.
    // A locations-or-timezone rule alone would drop it.
    expect(
      isSingaporeEvent({
        timezone: "Asia/Jakarta",
        locations: [],
        primary_venue: { address: { country: "SG" } },
      }),
    ).toBe(true);
  });

  it("drops a venue-only event whose venue is abroad", () => {
    expect(
      isSingaporeEvent({
        timezone: "America/Chicago",
        locations: [],
        primary_venue: { address: { country: "US" } },
      }),
    ).toBe(false);
  });

  it("drops an online event with no location in an overseas timezone", () => {
    // SimpliAxis SAFe POPM training: online, locations [], America/Toronto.
    expect(
      isSingaporeEvent({ timezone: "America/Toronto", is_online_event: true, locations: [] }),
    ).toBe(false);
  });

  it("keeps an online event with no location in the Singapore timezone", () => {
    // Singapore Hospice Council webinars carry no location at all.
    expect(
      isSingaporeEvent({ timezone: "Asia/Singapore", is_online_event: true, locations: [] }),
    ).toBe(true);
  });

  it("keeps an event with no location and no timezone (same default as toISOTimestamp)", () => {
    expect(isSingaporeEvent({})).toBe(true);
  });
});

describe("scrapeEventbrite location filter", () => {
  const sgEvent = {
    ...sampleEvents[0],
    id: "sg-1",
    timezone: "Asia/Singapore",
    locations: SG_LOCATIONS,
  };
  const safeTraining = {
    ...sampleEvents[0],
    id: "safe-1",
    name: "AI-Empowered SAFe® 6.0 Product Owner/Product Manager(POPM-30-Sep,1-2-Oct,26",
    start_date: "2026-09-30",
    start_time: "09:00",
    end_date: "2026-10-02",
    end_time: "14:00",
    timezone: "America/Toronto",
    is_online_event: true,
    locations: [],
  };
  const jbExpo = {
    ...sampleEvents[0],
    id: "jb-1",
    name: "TECHSPO Johor Bahru 2027 Technology Expo",
    timezone: "Asia/Kuala_Lumpur",
    locations: JB_LOCATIONS,
  };

  it("upserts only Singapore events and excludes the dropped ones from `found`", async () => {
    mockFetch.mockImplementation(async (_url: string, opts?: RequestInit) => {
      if (opts?.method === "POST") {
        return {
          ok: true,
          json: async () => makeSearchResponse([sgEvent, safeTraining, jbExpo], null),
        };
      }
      return { ok: false, status: 404 };
    });

    const result = await scrapeEventbrite();

    const upserted = vi.mocked(upsertEvents).mock.calls[0][0];
    expect(upserted.map((e) => e.source_id)).toEqual(["sg-1"]);
    expect(result.found).toBe(1);
  });

  it("asks the search API for primary_venue in the request body", async () => {
    // A URL `?expand=` is ignored by /destination/search/; only the body key
    // returns primary_venue, which the venue-country fallback depends on.
    mockFetch.mockImplementation(async (_url: string, opts?: RequestInit) => {
      if (opts?.method === "POST") {
        return { ok: true, json: async () => makeSearchResponse([sgEvent], null) };
      }
      return { ok: false, status: 404 };
    });

    await scrapeEventbrite();

    const post = mockFetch.mock.calls.find((c: [string, RequestInit?]) => c[1]?.method === "POST");
    const body = JSON.parse(String(post![1]!.body));
    expect(body["expand.destination_event"]).toContain("primary_venue");
  });

  it("records a structure warning when no result carries any location signal", async () => {
    // If Eventbrite stops returning `locations` and `primary_venue`, the filter
    // silently degrades to timezone-only — that must reach the digest.
    drainStructureWarnings();
    mockFetch.mockImplementation(async (_url: string, opts?: RequestInit) => {
      if (opts?.method === "POST") {
        return {
          ok: true,
          json: async () =>
            makeSearchResponse(
              [{ ...sgEvent, locations: undefined, primary_venue: undefined }],
              null,
            ),
        };
      }
      return { ok: false, status: 404 };
    });

    await scrapeEventbrite();

    // Both searches lose their locations, so the place-search check fires too.
    const warnings = drainStructureWarnings().filter((w) => w.source === "eventbrite");
    expect(warnings.map((w) => w.selector).sort()).toEqual([
      `event_search.places=${SINGAPORE_PLACE_ID}`,
      "locations|primary_venue",
    ]);
  });

  it("does not warn when results carry locations", async () => {
    drainStructureWarnings();
    mockFetch.mockImplementation(async (_url: string, opts?: RequestInit) => {
      if (opts?.method === "POST") {
        return { ok: true, json: async () => makeSearchResponse([sgEvent, safeTraining], null) };
      }
      return { ok: false, status: 404 };
    });

    await scrapeEventbrite();

    expect(drainStructureWarnings().filter((w) => w.source === "eventbrite")).toEqual([]);
  });

  it("pages up to 5 search pages (was 3) per search so dropped rows don't eat the budget", async () => {
    // Deliberate change: every run hit the old 3-page cap at exactly 150
    // results, a third of which were overseas rows this filter now discards.
    // Since 2026-12-01 there are two searches (place + keyword), 5 pages each.
    mockFetch.mockImplementation(async (_url: string, opts?: RequestInit) => {
      if (opts?.method === "POST") {
        return { ok: true, json: async () => makeSearchResponse([sgEvent], "next") };
      }
      return { ok: false, status: 404 };
    });

    await scrapeEventbrite();

    const postBodies = mockFetch.mock.calls
      .filter((c: [string, RequestInit?]) => c[1]?.method === "POST")
      .map((c: [string, RequestInit?]) => JSON.parse(String(c[1]!.body)).event_search);
    expect(postBodies.filter((b: { places?: string[] }) => b.places)).toHaveLength(5);
    expect(postBodies.filter((b: { q?: string }) => b.q === "Singapore")).toHaveLength(5);
  });
});

describe("scrapeEventbrite Singapore place search", () => {
  // 2026-12-01 digest: "none of 250 search results carried a location". From
  // the CI runner (US egress) the `q: "Singapore"` keyword search returned
  // online webinars and overseas courses only — every one of the 53 rows it
  // kept had no venue, while the same request from a Singapore IP returned
  // physical events at The Clifford Pier etc. `q` is a keyword, and the result
  // set is geolocated by the caller's IP. `places` is an explicit filter that
  // ignores the IP (a US place id from a Singapore IP returns only US events).
  const physical = {
    ...sampleEvents[0],
    id: "phys-1",
    name: "Sunset Walk at Marina Bay",
    timezone: "Asia/Singapore",
    locations: SG_LOCATIONS,
    primary_venue: { address: { country: "SG" } },
  };
  const webinar = {
    ...sampleEvents[0],
    id: "web-1",
    name: "BNI Venus Online Zoom Networking",
    timezone: "Asia/Singapore",
    is_online_event: true,
    locations: [],
    primary_venue: null,
  };

  type SearchBody = { event_search: { places?: string[]; q?: string } };
  function routeSearch(place: unknown[], keyword: unknown[]): void {
    mockFetch.mockImplementation(async (_url: string, opts?: RequestInit) => {
      if (opts?.method === "POST") {
        const body = JSON.parse(String(opts.body)) as SearchBody;
        const results = body.event_search.places ? place : keyword;
        return { ok: true, json: async () => makeSearchResponse(results as never[], null) };
      }
      return { ok: false, status: 404 };
    });
  }
  function postBodies(): SearchBody[] {
    return mockFetch.mock.calls
      .filter((c: [string, RequestInit?]) => c[1]?.method === "POST")
      .map((c: [string, RequestInit?]) => JSON.parse(String(c[1]!.body)) as SearchBody);
  }

  it("runs a search scoped to Singapore's place id, with no keyword", async () => {
    routeSearch([physical], [webinar]);

    await scrapeEventbrite();

    const placeBodies = postBodies().filter((b) => b.event_search.places);
    expect(placeBodies.length).toBeGreaterThan(0);
    expect(placeBodies[0].event_search.places).toEqual([SINGAPORE_PLACE_ID]);
    expect(placeBodies[0].event_search.q).toBeUndefined();
  });

  it("keeps the keyword search, which is where online Singapore events come from", async () => {
    // The place search returns no online events (0 of 50 on 2026-12-01), and
    // the 2026-10-02 filter deliberately keeps online events in the Singapore
    // timezone — so dropping the keyword search would orphan those rows.
    routeSearch([physical], [webinar]);

    await scrapeEventbrite();

    expect(postBodies().some((b) => b.event_search.q === "Singapore")).toBe(true);
  });

  it("upserts the physical events only the place search returns, alongside the online ones", async () => {
    routeSearch([physical], [webinar]);

    const result = await scrapeEventbrite();

    const ids = vi.mocked(upsertEvents).mock.calls[0][0].map((e) => e.source_id);
    expect(ids.sort()).toEqual(["phys-1", "web-1"]);
    expect(result.found).toBe(2);
  });

  it("upserts an event both searches return once", async () => {
    routeSearch([physical], [physical, webinar]);

    await scrapeEventbrite();

    const ids = vi.mocked(upsertEvents).mock.calls[0][0].map((e) => e.source_id);
    expect(ids.filter((id) => id === "phys-1")).toHaveLength(1);
  });

  it("warns when the place search finds nothing located in Singapore", async () => {
    // Singapore has ~1,900 live Eventbrite events; a place search with none of
    // them is the filter breaking, not a quiet day.
    drainStructureWarnings();
    routeSearch([], [webinar]);

    await scrapeEventbrite();

    const warnings = drainStructureWarnings().filter((w) => w.source === "eventbrite");
    expect(warnings).toContainEqual(
      expect.objectContaining({ selector: `event_search.places=${SINGAPORE_PLACE_ID}` }),
    );
  });

  it("does not warn when the place search returns located events and the keyword search none", async () => {
    // The CI shape after the fix: online keyword results never carry a
    // location, and that is no longer a degrade because the place search does.
    drainStructureWarnings();
    routeSearch([physical], [webinar]);

    await scrapeEventbrite();

    expect(drainStructureWarnings().filter((w) => w.source === "eventbrite")).toEqual([]);
  });
});

describe("isSingaporeEventDetail", () => {
  // The /v3/events/{id}/?expand=venue shape, used by the one-off retirement
  // script for rows already in the DB. It has no `locations`, so the venue
  // country and start.timezone carry the same decision as the search filter.
  it("drops an online overseas training (live 1998861680093)", () => {
    expect(
      isSingaporeEventDetail({
        online_event: true,
        start: { timezone: "America/Toronto" },
        venue: null,
      }),
    ).toBe(false);
  });

  it("drops a physical event in the US (live 1997503334244)", () => {
    expect(
      isSingaporeEventDetail({
        online_event: false,
        start: { timezone: "America/Chicago" },
        venue: { address: { country: "US" } },
      }),
    ).toBe(false);
  });

  it("keeps a Singapore venue under a wrong organiser timezone (live 1992107164154)", () => {
    expect(
      isSingaporeEventDetail({
        online_event: false,
        start: { timezone: "Asia/Calcutta" },
        venue: { address: { country: "SG" } },
      }),
    ).toBe(true);
  });

  it("keeps an online event in the Singapore timezone", () => {
    expect(
      isSingaporeEventDetail({ online_event: true, start: { timezone: "Asia/Singapore" } }),
    ).toBe(true);
  });
});
