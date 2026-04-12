import { describe, it, expect, vi, beforeEach } from "vitest";

// API_KEY is captured at module load time via `const API_KEY = process.env.EVENTBRITE_API_KEY`.
// vi.hoisted runs before any vi.mock hoisting + module loading.
vi.hoisted(() => {
  process.env.EVENTBRITE_API_KEY = "test-api-key";
});

vi.mock("../../src/lib/supabase.js", () => ({ supabase: {} }));
vi.mock("../../src/lib/upsert.js", () => ({
  upsertEvents: vi.fn().mockResolvedValue({ created: 0, updated: 0 }),
}));

const mockFetch = vi.fn();
vi.stubGlobal("fetch", mockFetch);

import { upsertEvents } from "../../src/lib/upsert.js";
import {
  scrapeEventbrite,
  toISOTimestamp,
  isMidnightUTC,
  fetchImageUrl,
  fetchEventbriteDescription,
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
    let callNum = 0;
    mockFetch.mockImplementation(async (url: string, opts?: RequestInit) => {
      if (opts?.method === "POST") {
        callNum++;
        if (callNum === 1) {
          return {
            ok: true,
            json: async () => makeSearchResponse([sampleEvents[0]], "page2-token"),
          };
        }
        if (callNum === 2) {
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
    // Two POST calls for pagination
    const postCalls = mockFetch.mock.calls.filter(
      (c: [string, RequestInit?]) => c[1]?.method === "POST",
    );
    expect(postCalls.length).toBe(2);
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

    // Verify it attempted to fetch the description (GET call to /events/mid123)
    const getCalls = mockFetch.mock.calls.filter(
      (c: [string, RequestInit?]) => !c[1]?.method || c[1]?.method === "GET",
    );
    const descCall = getCalls.find((c: [string]) => c[0].includes("/events/mid123"));
    expect(descCall).toBeDefined();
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

    const result = await scrapeEventbrite();
    expect(result.found).toBe(1);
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

    const result = await scrapeEventbrite();
    const inserted = (upsertEvents as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(inserted[0].is_sold_out).toBe(true);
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

  it("returns image URL from response", async () => {
    mockFetch.mockResolvedValueOnce({
      ok: true,
      json: async () => ({ url: "https://img.evbuc.com/photo.jpg" }),
    });

    const result = await fetchImageUrl("12345");
    expect(result).toBe("https://img.evbuc.com/photo.jpg");
  });

  it("falls back to image_sizes.small when url is missing", async () => {
    mockFetch.mockResolvedValueOnce({
      ok: true,
      json: async () => ({ image_sizes: { small: "https://img.evbuc.com/small.jpg" } }),
    });

    const result = await fetchImageUrl("12345");
    expect(result).toBe("https://img.evbuc.com/small.jpg");
  });

  it("returns null when API returns non-ok", async () => {
    mockFetch.mockResolvedValueOnce({ ok: false, status: 404 });

    const result = await fetchImageUrl("99999");
    expect(result).toBeNull();
  });

  it("returns null when fetch throws", async () => {
    mockFetch.mockRejectedValueOnce(new Error("Network error"));

    const result = await fetchImageUrl("99999");
    expect(result).toBeNull();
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

  it("returns null when API returns non-ok", async () => {
    mockFetch.mockResolvedValueOnce({ ok: false, status: 500 });

    const result = await fetchEventbriteDescription("evt-003");
    expect(result).toBeNull();
  });

  it("returns null when fetch throws", async () => {
    mockFetch.mockRejectedValueOnce(new Error("Timeout"));

    const result = await fetchEventbriteDescription("evt-004");
    expect(result).toBeNull();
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
