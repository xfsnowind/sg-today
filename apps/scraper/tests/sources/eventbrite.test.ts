import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { deepseekLedger, type DeepSeekLedger } from "../helpers/deepseek-ledger.js";

// API_KEY is captured at module load time via `const API_KEY = process.env.EVENTBRITE_API_KEY`.
// vi.hoisted runs before any vi.mock hoisting + module loading.
vi.hoisted(() => {
  process.env.EVENTBRITE_API_KEY = "test-api-key";
});

// Everything the source calls runs for real, over the in-memory database; only
// the write of the scraped rows is stood in for.
const db = await vi.hoisted(async () => {
  const { fakeSupabase } = await import("../helpers/supabase-fake.js");
  return fakeSupabase({
    schema: { deepseek_date_cache: { unique: [["source", "raw_text_hash"]] } },
  });
});
vi.mock("../../src/lib/store/supabase.js", () => ({ supabase: db.client }));
vi.mock("../../src/lib/store/upsert.js", () => ({
  upsertEvents: vi.fn().mockResolvedValue({ created: 0, updated: 0 }),
  upsertOccurrences: vi.fn().mockResolvedValue({ created: 0 }),
}));

const mockFetch = vi.fn();
vi.stubGlobal("fetch", mockFetch);

import { LLM_API_URL } from "@sg-today/types";
import { upsertEvents } from "../../src/lib/store/upsert.js";
import { drainAutoFix, resetAutoFixBuffer } from "../../src/lib/autofix/autofix-buffer.js";
import { _resetDeepSeekThrottle } from "../../src/lib/deepseek/deepseek.js";
import { drainStructureWarnings } from "../../src/lib/health/structure-warnings.js";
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
  db.reset();
  // No DeepSeek, except in the cases that stub it.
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
    // The next Tuesday, 31 Mar, is before the series start, so the first
    // session is 7 Apr. The last is 30 Jun. The excerpt is kept for the audit
    // trail.
    const [row] = (upsertEvents as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(row.start_time).toBe("2026-04-07T01:00:00.000Z");
    expect(row.end_time).toBe("2026-06-30T02:00:00.000Z");
    expect(row.raw_date_text).toBe(
      "2026-04-01 09:00 | desc: Every Tuesday, 9am to 10am. Bring your own yoga mat.",
    );
  });

  // PR 6c — review_status no longer flagged on the EB enrichment fallback.
  // applyOccurrenceAutoFix in lib/store/upsert.ts handles retry inline.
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

    // The parser dates "every Tuesday" by the clock: the next one is 21 April,
    // before the API's series start of 5 May.
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-04-20T04:00:00Z"));
    const result = await scrapeEventbrite();
    vi.useRealTimers();
    expect(result.found).toBe(1);

    // 12:30 SGT on 5 May to 13:00 SGT on 26 May, the last Tuesday of the series.
    const [row] = (upsertEvents as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(row.start_time).toBe("2026-05-05T04:30:00.000Z");
    expect(row.end_time).toBe("2026-05-26T05:00:00.000Z");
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

  // A schedule names the next session only. Its end was stored as the end of the
  // run, so these runs had one session or none (#612).
  it("gives a weekly run each Saturday, from the first one to the last one of the run", async () => {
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
    // The series starts on Wednesday 1 Apr and ends on Tuesday 30 Jun.
    expect(row.start_time).toBe("2026-04-03T23:00:00.000Z");
    expect(row.end_time).toBe("2026-06-27T00:30:00.000Z");
    const dates = pendingDates(row);
    expect(dates[0]).toBe("2026-04-04");
    expect(dates.at(-1)).toBe("2026-06-27");
    expect(dates).toHaveLength(13);
  });

  it("gives a daily run each day of it", async () => {
    // 07:00 SGT on 9 Jan is 23:00 UTC on 8 Jan. The window takes the SGT days.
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
    expect(row.end_time).toBe("2027-02-27T23:30:00.000Z");
    const dates = pendingDates(row);
    expect(dates[0]).toBe("2027-01-09");
    expect(dates.at(-1)).toBe("2027-02-28");
    expect(dates).toHaveLength(51);
  });

  it("gives a nightly run each night, the last one ending at 2am on the run's last day", async () => {
    // Nightly 21:00 to 02:00 SGT, 4-10 Jan: the last night starts on 9 Jan.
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
    expect(row.end_time).toBe("2027-01-09T18:00:00.000Z");
    expect(row.is_recurring).toBe(true);
    expect(pendingDates(row)).toEqual([
      "2027-01-04",
      "2027-01-05",
      "2027-01-06",
      "2027-01-07",
      "2027-01-08",
      "2027-01-09",
    ]);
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

  it("gives no end to an event the API lists with no clock when its schedule names only the start (#551)", async () => {
    serveWithDescriptions(
      [
        {
          id: "occ-clockless-1",
          name: "Sunday Sundowner",
          summary: "Drinks by the bay",
          start_date: "2026-05-10",
          start_time: "08:00",
          end_date: "2026-05-10",
          end_time: "08:00",
          is_free: true,
          ticket_availability: { is_sold_out: false },
        },
      ],
      { "occ-clockless-1": "Every Sunday, 7pm. Meet us at the bar by the bay." },
    );
    vi.setSystemTime(new Date("2026-05-08T19:00:00Z"));

    await scrapeEventbrite();

    const [row] = vi.mocked(upsertEvents).mock.calls[0][0];
    expect(row.start_time).toBe("2026-05-10T11:00:00.000Z");
    expect(row.end_time).toBeNull();
    expect(row._pendingOccurrences).toEqual([
      { date: "2026-05-10", start_time: "19:00", end_time: null },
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

/**
 * #612: a described schedule gives an event all sessions of its listing's run, but only when
 * all of it is read. Otherwise the event keeps what it had: the next session, or less.
 * The listing is a class from Tue 1 Dec to Wed 30 Dec 2026, scraped on Mon 7 Dec.
 */
describe("a described schedule over the listing's run", () => {
  afterEach(() => void vi.useRealTimers());

  async function stored(
    description: string,
    listed: Record<string, unknown> = {},
    now = "2026-12-07T03:00",
  ) {
    const pottery = {
      id: "run-612",
      name: "Pottery Class",
      // A description is asked for when the title or the summary sounds recurring.
      summary: "Learn to throw on the wheel every Saturday",
      start_date: "2026-12-01",
      start_time: "10:00",
      end_date: "2026-12-30",
      end_time: "12:00",
      is_free: true,
      ticket_availability: { is_sold_out: false },
      ...listed,
    };
    serveWithDescriptions([pottery], { "run-612": description });
    vi.useFakeTimers({ now: new Date(`${now}+08:00`), toFake: ["Date"] });
    await scrapeEventbrite();
    const [row] = vi.mocked(upsertEvents).mock.calls[0][0];
    const sgt = (iso: string | null | undefined) =>
      iso
        ? new Date(Date.parse(iso) + 8 * 3_600_000).toISOString().slice(0, 16).replace("T", " ")
        : null;
    return {
      start: sgt(row.start_time),
      end: sgt(row.end_time),
      sessions: (row._pendingOccurrences ?? []).map(
        ({ date, start_time, end_time }) => `${date} ${start_time}-${end_time ?? ""}`,
      ),
    };
  }

  const NEXT_SATURDAY = {
    start: "2026-12-12 10:00",
    end: "2026-12-12 12:00",
    sessions: ["2026-12-12 10:00-12:00"],
  };
  const TO_JANUARY = { start_date: "2026-12-05", end_date: "2027-01-30" };

  it.each([
    [
      "every weekday at its own time",
      "Fridays 7pm - 9pm, Sundays 10am - 12pm",
      {
        start: "2026-12-11 19:00",
        end: "2026-12-27 12:00",
        sessions: [
          "2026-12-11 19:00-21:00",
          "2026-12-13 10:00-12:00",
          "2026-12-18 19:00-21:00",
          "2026-12-20 10:00-12:00",
          "2026-12-25 19:00-21:00",
          "2026-12-27 10:00-12:00",
        ],
      },
    ],
    [
      "both times of one day",
      "Every Saturday, 10am - 12pm & 2pm - 4pm",
      {
        start: "2026-12-12 10:00",
        end: "2026-12-26 16:00",
        sessions: [
          "2026-12-12 10:00-12:00",
          "2026-12-12 14:00-16:00",
          "2026-12-19 10:00-12:00",
          "2026-12-19 14:00-16:00",
          "2026-12-26 10:00-12:00",
          "2026-12-26 14:00-16:00",
        ],
      },
    ],
    [
      "a session without an end on another line",
      "Every Saturday, 10am - 12pm\nEvery Sunday, 3pm",
      {
        start: "2026-12-12 10:00",
        end: "2026-12-30 12:00",
        sessions: [
          "2026-12-12 10:00-12:00",
          "2026-12-13 15:00-",
          "2026-12-19 10:00-12:00",
          "2026-12-20 15:00-",
          "2026-12-26 10:00-12:00",
          "2026-12-27 15:00-",
        ],
      },
    ],
    [
      "the listing's closing time where the description has none",
      "Every Saturday, 10am. Bring your own apron.",
      {
        start: "2026-12-12 10:00",
        end: "2026-12-26 12:00",
        sessions: ["2026-12-12 10:00-12:00", "2026-12-19 10:00-12:00", "2026-12-26 10:00-12:00"],
      },
    ],
  ])("has %s, each week", async (_, description, expected) => {
    expect(await stored(description)).toEqual(expected);
  });

  it("has Monday to Friday in the evening and Saturday in the morning", async () => {
    const row = await stored("Mon - Fri: 6.30pm - 9.30pm, Sat: 10am - 1pm", {
      end_date: "2026-12-13",
    });

    expect(row).toEqual({
      start: "2026-12-07 18:30",
      end: "2026-12-12 13:00",
      sessions: [
        "2026-12-07 18:30-21:30",
        "2026-12-08 18:30-21:30",
        "2026-12-09 18:30-21:30",
        "2026-12-10 18:30-21:30",
        "2026-12-11 18:30-21:30",
        "2026-12-12 10:00-13:00",
      ],
    });
  });

  // It was stored on the first day of the run, a Tuesday, at the time of its Saturday.
  it("starts with the first session when the run has not begun", async () => {
    const row = await stored(
      "Every Saturday, 7pm - 9pm. All materials provided.",
      {},
      "2026-11-25T03:00",
    );

    expect(row).toEqual({
      start: "2026-12-05 19:00",
      end: "2026-12-26 21:00",
      sessions: [
        "2026-12-05 19:00-21:00",
        "2026-12-12 19:00-21:00",
        "2026-12-19 19:00-21:00",
        "2026-12-26 19:00-21:00",
      ],
    });
  });

  // The expected rows are what the event had before #612, right or not.
  it.each([
    [
      "Every first Saturday of the month, 10am - 12pm",
      { start: "2026-12-07 10:00", end: "2026-12-07 12:00", sessions: [] },
    ],
    [
      "Every 2nd Friday of the month: 7pm - 9pm",
      { start: "2026-12-07 19:00", end: "2026-12-07 21:00", sessions: [] },
    ],
    ["We meet on the 1st and 3rd Saturday, 10am - 12pm", NEXT_SATURDAY],
    ["Every 1st & 3rd Sat, 10am - 12pm", NEXT_SATURDAY],
    ["Fortnightly on Saturdays, 10am - 12pm", NEXT_SATURDAY],
    [
      "10am - 7pm, closed on Mondays. Free admission.",
      { start: "2026-12-08 10:00", end: "2026-12-08 19:00", sessions: [] },
    ],
    [
      "Open 10am to 7pm. Closed Monday and Tuesday.",
      { start: "2026-12-09 10:00", end: "2026-12-09 19:00", sessions: [] },
    ],
    ["Box office\n\nEvery Saturday, 10am - 12pm", NEXT_SATURDAY],
    ["5 Dec 2026 - 19 Dec 2026\nEvery Saturday, 10am - 12pm", NEXT_SATURDAY],
    [
      "Fri-Sun & PH: 10am - 8pm",
      {
        start: "2026-12-11 10:00",
        end: "2026-12-11 20:00",
        sessions: ["2026-12-11 10:00-20:00"],
      },
    ],
  ])("keeps what it had when not all of it is read: %s", async (description, expected) => {
    expect(await stored(description)).toEqual(expected);
  });

  it.each([
    "We meet fortnightly.",
    "A second group meets at 3pm.",
    "The studio rests over Christmas.",
    "Not on the last Sat.",
    "Starts in January.",
    "Ends in October.",
    "Teachers alternate.",
    "Closed when it rains.",
    "No class when it rains.",
    "隔周上课",
  ])("keeps what it had when another sentence can change the schedule: %s", async (sentence) => {
    expect(await stored(`Every Saturday, 10am - 12pm. ${sentence}`)).toEqual(NEXT_SATURDAY);
  });

  it.each([
    "Monthly Pottery Circle",
    "Fortnightly Pottery Circle",
    "Bi-weekly Pottery Circle",
    "Pottery on Alternate Saturdays",
    "Pottery Every Other Saturday",
    "Pottery Every Two Weeks",
    "Pottery on the Second Saturday",
    "Pottery except on Public Holidays",
    "Pottery excluding Boxing Day",
    "Pottery (Closed 26 Dec)",
  ])("keeps what it had when the title says that it is not on every week: %s", async (name) => {
    expect(await stored("Saturdays, 10am - 12pm", { name })).toEqual(NEXT_SATURDAY);
  });

  // #266: these can be the ends of a course. The Saturdays between them are not lost.
  it("keeps the range when a weekly event names only its first and last day", async () => {
    const row = await stored("Sat, 12 Dec 2026, 10am - 12pm & Thu, 24 Dec 2026, 10am - 12pm", {
      start_date: "2026-12-12",
      end_date: "2026-12-24",
    });

    expect(row).toEqual({ start: "2026-12-12 10:00", end: "2026-12-24 12:00", sessions: [] });
  });

  it("has the two dates of a weekday, also when they are the ends of its run", async () => {
    const row = await stored("Saturday (12 Dec, 19 Dec): 10am - 12pm", {
      start_date: "2026-12-12",
      end_date: "2026-12-19",
    });

    expect(row).toEqual({
      start: "2026-12-12 10:00",
      end: "2026-12-19 12:00",
      sessions: ["2026-12-12 10:00-12:00", "2026-12-19 10:00-12:00"],
    });
  });

  it("keeps what it had when all of its dates are over", async () => {
    const row = await stored("Every Saturday (28 Nov, 5 Dec): 10am - 12pm", {
      start_date: "2026-11-28",
    });

    expect(row).toEqual({
      start: "2026-12-12 10:00",
      end: "2026-12-12 12:00",
      sessions: ["2026-11-28 10:00-12:00", "2026-12-05 10:00-12:00"],
    });
  });

  // The API sends no closing time, and with it no last day.
  it("keeps what it had when the listing has no last day", async () => {
    const row = await stored("Saturday (12 Dec, 19 Dec): 10am - 12pm", {
      start_date: "2026-12-12",
      start_time: "08:00",
      end_date: "2026-12-12",
      end_time: null,
    });

    expect(row).toEqual({ start: "2026-12-12 10:00", end: "2026-12-12 12:00", sessions: [] });
  });

  // `parseListedSessions` reads these (#266), and goes by the days that the API names.
  it("keeps the dates that it had when they are the ends of its run", async () => {
    const row = await stored(
      "5 Dec 2026, 10pm - 2am & 12 Dec 2026, 10pm - 2am & 26 Dec 2026, 10pm - 2am",
      {
        name: "Pottery Nights, Dec 2026",
        summary: "Learn to throw on the wheel",
        start_date: "2026-12-05",
        start_time: "22:00",
        end_date: "2026-12-26",
        end_time: "02:00",
      },
    );

    expect(row).toEqual({
      start: "2026-12-12 22:00",
      end: "2026-12-27 02:00",
      sessions: ["2026-12-05 22:00-02:00", "2026-12-12 22:00-02:00", "2026-12-26 22:00-02:00"],
    });
  });

  it("is no series when its description names one date", async () => {
    const oneDay = { start_date: "2026-12-12", start_time: "08:00", end_date: "2026-12-12" };

    expect(await stored("Saturday (12 Dec): 11am - 1pm", { ...oneDay, end_time: "08:00" })).toEqual(
      { start: "2026-12-12 11:00", end: "2026-12-12 13:00", sessions: [] },
    );
  });

  // The daily purge deletes an eventbrite row by its end_time. With the next session's
  // there, the row went with the sessions of 19 and 26 Dec.
  it("ends with the last date its description lists, not with the next one", async () => {
    const row = await stored(
      "Every Saturday (5 Dec, 12 Dec, 19 Dec, 26 Dec): 10AM - 12PM",
      TO_JANUARY,
    );

    expect(row).toEqual({
      start: "2026-12-12 10:00",
      end: "2026-12-26 12:00",
      sessions: [
        "2026-12-05 10:00-12:00",
        "2026-12-12 10:00-12:00",
        "2026-12-19 10:00-12:00",
        "2026-12-26 10:00-12:00",
      ],
    });
  });

  it("puts listed dates in order, each in the year of the run", async () => {
    const row = await stored(
      "Every Sunday (3 Jan): 3PM - 5PM, Every Saturday (12 Dec, 2 Jan): 10AM - 12PM",
      TO_JANUARY,
    );

    expect(row).toEqual({
      start: "2026-12-12 10:00",
      end: "2027-01-03 17:00",
      sessions: ["2026-12-12 10:00-12:00", "2027-01-02 10:00-12:00", "2027-01-03 15:00-17:00"],
    });
  });

  it("takes the year from a run that is more than half a year ahead", async () => {
    const row = await stored("Saturday (7 Aug, 14 Aug): 10am - 12pm", {
      start_date: "2027-08-01",
      end_date: "2027-08-31",
    });

    expect(row).toEqual({
      start: "2027-08-07 10:00",
      end: "2027-08-14 12:00",
      sessions: ["2027-08-07 10:00-12:00", "2027-08-14 10:00-12:00"],
    });
  });

  // `raw_date_text` keeps the first 120 characters, so these dates are not in it.
  it("reads dates that stand further on, and takes none outside the run", async () => {
    const row = await stored(
      `${"We throw, trim and glaze, and you take your own bowl home with you. ".repeat(2)}
      28 Nov 2026, 10am - 12pm & 12 Dec 2026, 10am - 12pm & 9 Jan 2027, 10am - 12pm`,
    );

    expect(row).toEqual(NEXT_SATURDAY);
  });

  const LISTED_WITHOUT_TIMES = { start_date: "2026-12-05", start_time: "08:00", end_time: "08:00" };
  const TEN_O_CLOCK = ["2026-12-12 10:00-", "2026-12-19 10:00-", "2026-12-26 10:00-"];

  it.each([
    [
      "the last one has no end",
      "Every Saturday (12 Dec, 19 Dec): 10AM - 12PM, Every Sunday (27 Dec): 3PM",
      TO_JANUARY,
      {
        start: "2026-12-12 10:00",
        end: "2027-01-30 12:00",
        sessions: ["2026-12-12 10:00-12:00", "2026-12-19 10:00-12:00", "2026-12-27 15:00-"],
      },
    ],
    [
      "the listing has 08:00 for no time",
      "Every Saturday, 10am",
      { ...LISTED_WITHOUT_TIMES, end_date: "2026-12-31" },
      { start: "2026-12-12 10:00", end: "2026-12-31 08:00", sessions: TEN_O_CLOCK },
    ],
    [
      "that 08:00 is on the day of the last one",
      "Every Saturday, 10am",
      { ...LISTED_WITHOUT_TIMES, end_date: "2026-12-26" },
      { start: "2026-12-12 10:00", end: null, sessions: TEN_O_CLOCK },
    ],
  ])("never ends before its last session starts: %s", async (_, description, listed, expected) => {
    expect(await stored(description, listed)).toEqual(expected);
  });

  it.each(["Every Saturday, 10pm - 2am", "Every Saturday, 10pm. Bring your friends."])(
    "has no session on the day after its last night: %s",
    async (description) => {
      const night = { start_date: "2026-12-04", start_time: "00:30", end_time: "02:00" };
      const row = await stored(
        description,
        { ...night, end_date: "2026-12-26" },
        "2026-12-26T03:00",
      );

      expect(row).toEqual({ start: "2026-12-04 00:30", end: "2026-12-26 02:00", sessions: [] });
    },
  );

  // Each of these listings starts eight hours before the described session, like one in UTC.
  it("does not take a listing of 10am to 12pm for one in UTC", async () => {
    const row = await stored("Every Saturday, 6pm. Bring your own apron.");

    expect(row).toEqual({
      start: "2026-12-12 18:00",
      end: "2026-12-30 12:00",
      sessions: ["2026-12-12 18:00-", "2026-12-19 18:00-", "2026-12-26 18:00-"],
    });
  });

  it("has no session on the day that begins as the run ends at 00:00", async () => {
    const row = await stored("Every Wednesday, 6pm - 9pm", { end_time: "00:00" });

    expect(row).toEqual({
      start: "2026-12-09 18:00",
      end: "2026-12-23 21:00",
      sessions: ["2026-12-09 18:00-21:00", "2026-12-16 18:00-21:00", "2026-12-23 18:00-21:00"],
    });
  });

  // "Simply Meditate": 04:30 to 05:00 is 12:30 to 13:00 SGT, given in UTC.
  it.each(["Every Tuesday: 12:30pm to 1:00pm", "Every Tuesday, 12:30pm. Bring your own mat."])(
    "keeps the last session of a listing in UTC: %s",
    async (description) => {
      const utc = { start_date: "2026-12-01", start_time: "04:30", end_time: "05:00" };
      const row = await stored(description, { ...utc, end_date: "2026-12-29" }, "2026-12-23T03:00");

      expect(row).toEqual({
        start: "2026-12-29 12:30",
        end: "2026-12-29 13:00",
        sessions: ["2026-12-29 12:30-13:00"],
      });
    },
  );
});

/**
 * #581: a schedule names its next session by the clock, so in the last days of a run
 * "Every Saturday" was a Saturday after the run, and an event that was over came back as
 * one still to come. The listing here is a class from Mon 1 Jun to Tue 30 Jun 2026.
 */
describe("a described session after the listing's last day", () => {
  afterEach(() => void vi.useRealTimers());

  const sgt = (iso: string | null | undefined) =>
    iso && new Date(Date.parse(iso) + 8 * 3_600_000).toISOString().slice(0, 16);

  async function stored(now: string, description: string, listed: Record<string, unknown> = {}) {
    const painting = {
      id: "run-1",
      name: "Weekly Painting Class",
      summary: "Learn to paint",
      start_date: "2026-06-01",
      start_time: "10:00",
      end_date: "2026-06-30",
      end_time: "12:00",
      is_free: true,
      ticket_availability: { is_sold_out: false },
      ...listed,
    };
    serveWithDescriptions([painting], { "run-1": `${description}. All materials provided.` });
    vi.useFakeTimers({ now: new Date(`${now}+08:00`), toFake: ["Date"] });
    await scrapeEventbrite();
    const [row] = vi.mocked(upsertEvents).mock.calls[0][0];
    return {
      start: sgt(row.start_time),
      end: sgt(row.end_time),
      sessions: (row._pendingOccurrences ?? []).map((o) => `${o.date} ${o.start_time}`),
      read: row.raw_date_text?.includes("desc:"),
    };
  }

  const NIGHTS = { start_time: "22:00", end_date: "2026-06-27", end_time: "02:00" };
  const ONE_DAY = { start_date: "2026-05-10", start_time: "08:00", end_date: "2026-05-10" };

  it.each([
    ["a Saturday", "2026-06-29T03:00", "Every Saturday, 7pm - 9pm", {}],
    ["a morning that is still the last day in UTC", "2026-06-30T03:00", "Every Wednesday, 7am", {}],
    [
      "the day the run ends at 00:00",
      "2026-06-29T03:00",
      "Every Tuesday, 7pm - 9pm",
      { end_time: "00:00" },
    ],
    [
      "the night of the day the last night ends",
      "2026-06-27T01:00",
      "Every Saturday, 10pm - 2am",
      NIGHTS,
    ],
    [
      "the week after an event of one day",
      "2026-05-10T03:00",
      "Every Saturday, 7pm - 9pm",
      { ...ONE_DAY, end_time: "08:00" },
    ],
    [
      "a date it names for a later run",
      "2026-06-29T03:00",
      "20 Jun 2026, 7pm and 11 Jul 2026, 7pm",
      {},
    ],
  ])("is not stored: %s", async (_, now, description, listed) => {
    const api = { start_date: "2026-06-01", start_time: "10:00", end_date: "2026-06-30" };
    const { start_date, start_time, end_date, end_time } = { ...api, end_time: "12:00", ...listed };

    expect(await stored(now, description, listed)).toEqual({
      start: `${start_date}T${start_time}`,
      end: `${end_date}T${end_time}`,
      sessions: [],
      read: false,
    });
  });

  it.each([
    [
      "the last Saturday",
      "2026-06-26T03:00",
      "Every Saturday, 7pm - 9pm",
      {},
      ["2026-06-27T19:00", "2026-06-27T21:00"],
    ],
    [
      "one on the last day, on that day",
      "2026-06-30T03:00",
      "Every Tuesday, 7pm - 9pm",
      {},
      ["2026-06-30T19:00", "2026-06-30T21:00"],
    ],
    [
      "one on the last day that is still the day before in UTC",
      "2026-06-30T03:00",
      "Every Tuesday, 7am - 8am",
      {},
      ["2026-06-30T07:00", "2026-06-30T08:00"],
    ],
    [
      "the evening before a run ends at 00:00",
      "2026-06-29T03:00",
      "Every Monday, 7pm - 9pm",
      { end_time: "00:00" },
      ["2026-06-29T19:00", "2026-06-29T21:00"],
    ],
    [
      "the night whose 2am ends the run",
      "2026-06-26T03:00",
      "Every Friday, 10pm - 2am",
      NIGHTS,
      ["2026-06-26T22:00", "2026-06-27T02:00"],
    ],
    [
      "one on the only day of an event the API gives no closing time",
      "2026-05-10T03:00",
      "Every Sunday, 7pm - 9pm",
      { ...ONE_DAY, end_time: null },
      ["2026-05-10T19:00", "2026-05-10T21:00"],
    ],
    [
      "one on the last day of a run listed without times",
      "2026-06-30T03:00",
      "Every Tuesday, 7pm - 9pm",
      { start_time: "00:00", end_time: "00:00" },
      ["2026-06-30T19:00", "2026-06-30T21:00"],
    ],
    [
      "one on the only day",
      "2026-05-10T03:00",
      "Every Sunday, 7pm - 9pm",
      { ...ONE_DAY, end_time: "08:00" },
      ["2026-05-10T19:00", "2026-05-10T21:00"],
    ],
  ])(
    "is the next one while the run lasts: %s",
    async (_, now, description, listed, [start, end]) => {
      expect(await stored(now, description, listed)).toEqual({
        start,
        end,
        sessions: [start.replace("T", " ")],
        read: true,
      });
    },
  );

  it("is stored when the listing gives no last day", async () => {
    const row = await stored("2026-06-29T03:00", "Every Saturday, 7pm - 9pm", {
      start_time: "08:00",
      end_date: undefined,
    });

    expect(row).toMatchObject({ start: "2026-07-04T19:00", end: "2026-07-04T21:00" });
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

  /** The end stored for a training that the API lists on 22 June 2026, 9am to 5pm. */
  async function endOf(name: string) {
    const training = {
      id: "cohort-1",
      name,
      summary: "A training day",
      start_date: "2026-06-22",
      start_time: "09:00",
      end_date: "2026-06-22",
      end_time: "17:00",
      is_free: true,
      ticket_availability: { is_sold_out: false },
    };
    serveWithDescriptions([training], {});
    await scrapeEventbrite();
    return vi.mocked(upsertEvents).mock.calls[0][0][0].end_time;
  }

  // #582: a reunion of last year's cohort ended a year before it started, so it was
  // over the moment it was listed.
  it.each([
    ["last year's cohort", "Teacher Training Reunion (22-25 June 2025 cohort)"],
    ["the days before", "Teacher Training Reunion (18-21 June 2026 cohort)"],
    ["days that end on the listed one", "Teacher Training (20-22 June 2026)"],
  ])("keeps the API's end when the title names %s", async (_, name) => {
    expect(await endOf(name)).toBe("2026-06-22T09:00:00.000Z");
  });

  // #611: the day was put into a date as it stood, which threw and lost every event of the run.
  it.each(["Training (25-35 June 2026)", "Networking, Ages 30-45 June 2026"])(
    "keeps the API's end when the title names a day the month does not have: %s",
    async (name) => {
      expect(await endOf(name)).toBe("2026-06-22T09:00:00.000Z");
    },
  );

  it.each([
    ["the day after", "Teacher Training (22-23 June 2026)", "2026-06-23T09:00:00.000Z"],
    ["a range that starts later", "Teacher Training (24-25 June 2026)", "2026-06-25T09:00:00.000Z"],
    ["a range next year", "Teacher Training (4-8 January 2027)", "2027-01-08T09:00:00.000Z"],
  ])("ends on the last day that the title names: %s", async (_, name, end) => {
    expect(await endOf(name)).toBe(end);
  });
});

/**
 * A description the parsers cannot read goes to DeepSeek. The real deepseek,
 * answer-policy, cache and stats modules run: DeepSeek is stubbed at `fetch`
 * and `deepseek_date_cache` lives in the PostgREST fake, so a second scrape
 * finds what the first one stored.
 */
describe("a description only DeepSeek can read", () => {
  // The prompt carries the event's title, the API's times and this text.
  const DESCRIPTION =
    "Join us for an evening of mystery and excitement. The show starts when the sun goes down. Location: Downtown Theatre, Singapore. Doors open early for VIP guests.";
  // 08:00 SGT is midnight UTC, the API's placeholder for "no time".
  const API_START = "2026-05-10T00:00:00.000Z";
  const show = {
    id: "ds-1",
    name: "Mystery Night Show",
    summary: "A mysterious show with no clear schedule info that is longer than twenty characters",
    start_date: "2026-05-10",
    start_time: "08:00",
    end_date: "2026-05-10",
    end_time: "08:00",
    is_free: false,
    image: { url: "https://img.evbuc.com/mystery.jpg" },
    ticket_availability: { is_sold_out: false },
  };

  function answer(
    confidence: number,
    extracted: Partial<Record<"start_date" | "start_time" | "end_date" | "end_time", string>>,
  ) {
    return {
      extracted: {
        start_date: null,
        start_time: null,
        end_date: null,
        end_time: null,
        ...extracted,
      },
      is_reusable: false,
      confidence,
      rule: null,
    };
  }

  let asked: number;
  let deepseek: DeepSeekLedger;

  /** One scrape of a listing that holds `event`; `reply` is DeepSeek's answer, or its HTTP status. */
  async function scrape(
    reply: ReturnType<typeof answer> | number,
    event = show,
    description = DESCRIPTION,
  ) {
    vi.mocked(upsertEvents).mockClear();
    mockFetch.mockImplementation(async (url: string, opts?: RequestInit) => {
      if (url === LLM_API_URL) {
        asked++;
        if (typeof reply === "number") return new Response("{}", { status: reply });
        return Response.json({
          choices: [{ finish_reason: "stop", message: { content: JSON.stringify(reply) } }],
        });
      }
      if (opts?.method === "POST") return Response.json(makeSearchResponse([event], null));
      if (url.includes(`/events/${event.id}/`)) {
        return Response.json({ description: { text: description } });
      }
      return new Response("", { status: 404 });
    });
    expect(await scrapeEventbrite()).toMatchObject({ found: 1 });
    return vi.mocked(upsertEvents).mock.calls[0][0][0];
  }

  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-03-25T04:00:00Z"));
    vi.stubEnv("DEEPSEEK_API_KEY", "test-key");
    vi.stubEnv("DEEPSEEK_MIN_INTERVAL_MS", "0");
    vi.stubEnv("DEEPSEEK_RETRY_BASE_MS", "1");
    vi.stubEnv("SKIP_DEEPSEEK", "");
    _resetDeepSeekThrottle();
    deepseek = await deepseekLedger();
    resetAutoFixBuffer();
    asked = 0;
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
  });

  /**
   * Whatever DeepSeek fixes here has to show up in the digest.
   *
   * 2026-09-05: subject line "6 auto-fixed", table listing six sportshub rows —
   * and, further down the same email, two eventbrite date calls marked
   * `resolved`. Those two events appear in no section of the digest at all,
   * because `recordDateAutoResolved` had a single caller in `lib/autofix/inline-autofix.ts`
   * and eventbrite reaches DeepSeek by its own path. The live table holds 29
   * eventbrite rows at `review_status = auto_resolved`, none of which was ever
   * reported.
   */
  it("takes the start it reads, keeps the evidence and reports the fix to the digest", async () => {
    const reply = answer(95, { start_date: "2026-05-10", start_time: "19:30" });

    const row = await scrape(reply);

    expect(asked).toBe(1);
    expect(row.start_time).toBe("2026-05-10T11:30:00.000Z");
    expect(row.review_status).toBe("auto_resolved");
    expect(row.deepseek_response).toEqual(reply);
    expect(row.raw_date_text).toBe(`2026-05-10 08:00 | desc: ${DESCRIPTION.slice(0, 120)}`.trim());
    expect(drainAutoFix().date.autoResolved).toEqual([
      {
        title: "Mystery Night Show",
        source: "eventbrite",
        time: "2026-05-10T11:30:00.000Z",
        ruleSaved: false,
      },
    ]);
  });

  it("takes both the start and the end when it reads both", async () => {
    const row = await scrape(
      answer(92, {
        start_date: "2026-05-10",
        start_time: "10:00",
        end_date: "2026-05-11",
        end_time: "17:00",
      }),
    );

    expect(row.start_time).toBe("2026-05-10T02:00:00.000Z");
    expect(row.end_time).toBe("2026-05-11T09:00:00.000Z");
  });

  /**
   * #551: the API gives an event with no clock one instant for both times. A 7pm
   * start read here left that 08:00 as the end, 11 hours before it, and
   * `isEventOver` read the event as over from 08:00 of its own day.
   */
  it.each([
    ["drops the 08:00 end before a start of 7pm", { start_time: "19:00" }, {}, null],
    ["drops the 08:00 end of a start that really is 8am", { start_time: "08:00" }, {}, null],
    [
      "keeps the last day of a run",
      { start_time: "19:00" },
      { end_date: "2026-05-12" },
      "2026-05-12T00:00:00.000Z",
    ],
    [
      "keeps an end the API gives a clock",
      { start_time: "19:00" },
      { end_time: "22:00" },
      "2026-05-10T14:00:00.000Z",
    ],
    [
      "leaves an end with a clock alone, even one before the start it reads",
      { start_time: "19:00" },
      { end_time: "10:00" },
      "2026-05-10T02:00:00.000Z",
    ],
    [
      "keeps the API's 2am end of a night that starts at 10pm",
      { start_time: "22:00" },
      { end_date: "2026-05-11", end_time: "02:00" },
      "2026-05-10T18:00:00.000Z",
    ],
    [
      "keeps an 08:00 end that it reads after a 6am start",
      { start_time: "06:00", end_date: "2026-05-10", end_time: "08:00" },
      {},
      API_START,
    ],
    [
      "reads an end of 26:00, which is no time, as no end",
      { start_time: "22:00", end_date: "2026-05-10", end_time: "26:00" },
      {},
      null,
    ],
    [
      "keeps the API's 2am end next to an end of 26:00",
      { start_time: "22:00", end_date: "2026-05-10", end_time: "26:00" },
      { end_date: "2026-05-11", end_time: "02:00" },
      "2026-05-10T18:00:00.000Z",
    ],
    [
      "drops the 08:00 end of a run when the start is on its last day",
      { start_time: "19:00" },
      { start_date: "2026-05-08" },
      null,
    ],
    [
      "keeps the last day of a run when the end it reads is the 08:00 of the first",
      { start_time: "22:00", end_date: "2026-05-10", end_time: "08:00" },
      { end_date: "2026-05-31" },
      "2026-05-31T00:00:00.000Z",
    ],
  ])("%s, bought or from the cache", async (_, read, listed, end_time) => {
    const reply = answer(95, { start_date: "2026-05-10", ...read });
    const expected = { start_time: toISOTimestamp("2026-05-10", read.start_time), end_time };

    expect(await scrape(reply, { ...show, ...listed })).toMatchObject(expected);
    expect(await scrape(reply, { ...show, ...listed })).toMatchObject(expected);
    expect(asked).toBe(1);
  });

  it("drops the 08:00 end that an answer cached before #551 carries", async () => {
    const reply = answer(95, { start_date: "2026-05-10", start_time: "19:00" });
    await scrape(reply);
    db.rows("deepseek_date_cache")[0].end_time = "2026-05-10T00:00:00+00:00";

    const row = await scrape(reply);

    expect(asked).toBe(1);
    expect(row.start_time).toBe("2026-05-10T11:00:00.000Z");
    expect(row.end_time).toBeNull();
  });

  /** #581. The show is on 10 May only, so 11 May is no day of it, however sure the answer is. */
  it.each([
    ["the day after", {}, { start_date: "2026-05-11", start_time: "19:00" }],
    [
      "the evening of the day the night ends",
      { end_date: "2026-05-11", end_time: "02:00" },
      { start_date: "2026-05-11", start_time: "22:00" },
    ],
    [
      "the week after, with an end",
      { end_time: "22:00" },
      {
        start_date: "2026-05-17",
        start_time: "19:00",
        end_date: "2026-05-17",
        end_time: "22:00",
      },
    ],
    [
      "the day after, with an end of 26:00, which is no time",
      {},
      { start_date: "2026-05-11", start_time: "19:00", end_date: "2026-05-11", end_time: "26:00" },
    ],
  ])("leaves the row as the API gave it when it reads %s", async (_, listed, read) => {
    const event = { ...show, ...listed };
    const asListed = {
      start_time: API_START,
      end_time: toISOTimestamp(event.end_date, event.end_time),
      raw_date_text: "2026-05-10 08:00",
    };

    const bought = await scrape(answer(95, read), event);
    expect(bought).toMatchObject(asListed);
    expect(bought.review_status).toBeUndefined();
    // The call log calls a 95 "resolved", so the digest says that it was not used.
    expect(drainAutoFix().date).toMatchObject({
      autoResolved: [],
      needsReview: [{ title: show.name, source: "eventbrite", confidence: 95 }],
    });

    const cached = await scrape(answer(95, read), event);
    expect(cached).toMatchObject(asListed);
    expect(cached.review_status).toBeUndefined();
    expect(drainAutoFix().date).toMatchObject({ autoResolved: [], needsReview: [] });
    expect(asked).toBe(1);
    expect(deepseek.stats().date_cache_hits_by_source).toEqual({ eventbrite: 1 });
  });

  // ActiveSG's Year-End Fiesta was listed on 27 Jan 2027, and its description says 27 Dec.
  it("still takes a day before the one that the API lists", async () => {
    const row = await scrape(answer(88, { start_date: "2026-04-10", start_time: "08:00" }));

    expect(row.start_time).toBe("2026-04-10T00:00:00.000Z");
    expect(row.review_status).toBe("auto_resolved");
  });

  it("keeps the API's start_time when it reads a date without a time", async () => {
    const row = await scrape(answer(88, { start_date: "2026-05-10" }));

    expect(row.start_time).toBe(API_START);
    expect(row.review_status).toBe("auto_resolved");
  });

  // PR 6c — the row keeps what the API gave it and carries no retry flag:
  // the occurrence backstop in upsertEvents asks again after the write.
  it.each([
    ["is unsure", answer(40, { start_date: "2026-05-10", start_time: "20:00" }), show],
    [
      "is unsure of a multi-day run",
      answer(50, { start_date: "2026-05-10", start_time: "09:00" }),
      {
        ...show,
        name: "Friday Yoga (every week)",
        start_time: "09:00",
        end_date: "2026-08-30",
        end_time: "10:00",
      },
    ],
    ["answers HTTP 500", 500, show],
  ])("leaves the row as the API gave it when DeepSeek %s", async (_, reply, event) => {
    const row = await scrape(reply, event);

    expect(asked).toBeGreaterThan(0);
    expect(row.start_time).toBe(toISOTimestamp(event.start_date, event.start_time));
    expect(row.end_time).toBe(toISOTimestamp(event.end_date, event.end_time));
    expect(row.review_status ?? null).toBeNull();
    expect(drainAutoFix().date.autoResolved).toEqual([]);
  });

  it("leaves the row as the API gave it when no API key is set", async () => {
    vi.stubEnv("DEEPSEEK_API_KEY", "");

    const row = await scrape(answer(95, { start_date: "2026-05-10", start_time: "19:30" }));

    expect(asked).toBe(0);
    expect(row.start_time).toBe(API_START);
    expect(row.review_status ?? null).toBeNull();
  });

  /**
   * 2026-09-05: two calls for "Professional Business Networking Session with
   * BNI Ambitious Singapore" (992 + 1,267 tokens, both logged `resolved`), and
   * the events show up in NO section of the digest. The cache write sat inside
   * the `confidence >= 80 && start_date` branch, so an answer that named no
   * usable time was thrown away and re-bought on the next scrape — and on
   * every scrape after that.
   *
   * The 70-79 band is the hole sistic's `fetchDetailTime` had (470d8199), here
   * too: this path applies at 80, the cache floor was 80, so a 75 was billed,
   * discarded, left no row, and was bought again on every scrape. The cached
   * copy is gated exactly like a fresh one, and reaches the digest like one.
   */
  it.each([
    [
      "a confident 'no usable time'",
      {
        reply: answer(95, {}),
        event: {
          ...show,
          id: "no-time-1",
          name: "Professional Business Networking Session with BNI Ambitious Singapore",
          summary: "A networking session whose description never names a clock time at all",
          start_date: "2026-09-10",
          end_date: "2026-09-10",
          image: { url: "https://img.evbuc.com/bni.jpg" },
        },
        description:
          "Join us for a productive networking session with local business owners. Bring plenty of business cards and an appetite for referrals.",
        start_time: "2026-09-10T00:00:00.000Z",
        end_time: "2026-09-10T00:00:00.000Z",
        review_status: null,
      },
    ],
    [
      "a 75, below the bar and not applied",
      {
        reply: answer(75, { start_date: "2026-05-10", start_time: "19:00" }),
        start_time: API_START,
        end_time: API_START,
        review_status: null,
      },
    ],
    [
      "an 85, applied from the cache as well",
      {
        reply: answer(85, { start_date: "2026-05-10", start_time: "19:00" }),
        start_time: "2026-05-10T11:00:00.000Z",
        review_status: "auto_resolved",
      },
    ],
    [
      "an 85 that names the end too",
      {
        reply: answer(85, {
          start_date: "2026-05-10",
          start_time: "19:00",
          end_date: "2026-05-10",
          end_time: "22:00",
        }),
        start_time: "2026-05-10T11:00:00.000Z",
        end_time: "2026-05-10T14:00:00.000Z",
        review_status: "auto_resolved",
      },
    ],
  ])("pays once for %s, and reads it the same way next time", async (_, c) => {
    const { reply, event, description, ...expected } = c;
    const read = async () => {
      const row = await scrape(reply, event, description);
      const { start_time, end_time, raw_date_text, review_status = null } = row;
      return { start_time, end_time, raw_date_text, review_status, digest: drainAutoFix().date };
    };

    const bought = await read();
    expect(bought).toMatchObject(expected);
    expect(asked).toBe(1);

    expect(await read()).toEqual(bought);
    expect(asked).toBe(1);
    expect(deepseek.stats().date_cache_hits_by_source).toEqual({ eventbrite: 1 });
  });

  // A discarded answer reaches no digest section, so the call log's label is
  // the only report of it and must use this path's own bar.
  it("logs a 75 as low-confidence, not as resolved", async () => {
    await scrape(answer(75, { start_date: "2026-05-10", start_time: "19:00" }));

    expect(deepseek.calls().map((c) => [c.title, c.outcome])).toEqual([
      ["Mystery Night Show", "low-confidence"],
    ]);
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
