import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("../../src/lib/supabase.js", () => ({ supabase: {} }));
vi.mock("../../src/lib/upsert.js", () => ({
  upsertEvents: vi.fn().mockResolvedValue({ created: 0, updated: 0 }),
}));

const mockFetch = vi.fn();
vi.stubGlobal("fetch", mockFetch);

import { upsertEvents } from "../../src/lib/upsert.js";
import { scrapeSistic } from "../../src/sources/sistic.js";

function makeListResponse(
  events: Record<string, unknown>[],
  totalRecords?: number,
): { total_records: number; data: Record<string, unknown>[] } {
  return {
    total_records: totalRecords ?? events.length,
    data: events,
  };
}

function makeDetailResponse(opts?: {
  eventDate?: string | null;
  eventDateNotes?: string | null;
}): Record<string, unknown> {
  return {
    event_date: opts?.eventDate ?? null,
    event_date_notes: opts?.eventDateNotes ?? null,
    publish_end_date_time: null,
  };
}

const sampleEvents = [
  {
    id: "SIS001",
    title: "Les Miserables",
    alias: "les-miserables",
    start_date: "Wed, 15 Apr 2026",
    end_date: "Sun, 30 Jun 2026",
    event_date: "Wed, 15 Apr - Sun, 30 Jun 2026",
    venue_name: "Sands Theatre",
    primary_genre: "Musical",
    min_price: "68.00",
    max_price: "288.00",
    thumb_image: "https://static.sistic.com.sg/les-mis-thumb.jpg",
    tag_name: "musical",
    price: "From $68",
  },
  {
    id: "SIS002",
    title: "Free Community Concert",
    alias: "free-community-concert",
    start_date: "Sat, 25 Apr 2026",
    end_date: "Sat, 25 Apr 2026",
    event_date: "Sat, 25 Apr 2026",
    venue_name: "Esplanade Outdoor Theatre",
    primary_genre: "Concert",
    min_price: "0",
    max_price: null,
    thumb_image: "https://static.sistic.com.sg/community-concert-thumb.jpg",
    tag_name: null,
    price: "Free",
  },
];

beforeEach(() => {
  vi.clearAllMocks();
  // Clear DEEPSEEK_API_KEY to avoid DeepSeek enrichment path
  delete process.env.DEEPSEEK_API_KEY;
});

describe("scrapeSistic", () => {
  it("scrapes events successfully and calls upsertEvents with correct shape", async () => {
    mockFetch.mockImplementation(async (url: string) => {
      const urlStr = String(url);
      // List API
      if (urlStr.includes("/api/events")) {
        if (urlStr.includes("first=0")) {
          return {
            ok: true,
            json: async () => makeListResponse(sampleEvents, 2),
          };
        }
        // No more pages
        return {
          ok: true,
          json: async () => makeListResponse([], 2),
        };
      }
      // Detail API — return times for midnight-UTC events
      if (urlStr.includes("/api/event-detail")) {
        if (urlStr.includes("les-miserables")) {
          return {
            ok: true,
            json: async () =>
              makeDetailResponse({
                eventDate: "Wed, 15 Apr 2026, 7.30pm",
                eventDateNotes: null,
              }),
          };
        }
        if (urlStr.includes("free-community-concert")) {
          return {
            ok: true,
            json: async () =>
              makeDetailResponse({
                eventDate: "Sat, 25 Apr 2026, 6pm",
                eventDateNotes: null,
              }),
          };
        }
        return { ok: true, json: async () => makeDetailResponse() };
      }
      return { ok: false, status: 404 };
    });

    const result = await scrapeSistic();

    expect(result.found).toBeGreaterThanOrEqual(1);
    expect(upsertEvents).toHaveBeenCalledTimes(1);

    const inserted = (upsertEvents as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(inserted.length).toBeGreaterThanOrEqual(1);

    // Find our events in the inserted list
    const ev1 = inserted.find((e: Record<string, unknown>) => e.source_id === "les-miserables");
    expect(ev1).toBeDefined();
    expect(ev1.title).toBe("Les Miserables");
    expect(ev1.source).toBe("sistic");
    expect(ev1.source_id).toBe("les-miserables");
    expect(ev1.start_time).toContain("2026-04-15");
    expect(ev1.end_time).toContain("2026-06-30");
    expect(ev1.is_free).toBe(false);
    expect(ev1.is_sold_out).toBe(false);
    expect(ev1.price_min).toBe(68);
    expect(ev1.price_max).toBe(288);
    expect(ev1.image_url).toBe("https://static.sistic.com.sg/les-mis-thumb.jpg");
    expect(ev1.source_url).toBe("https://www.sistic.com.sg/events/les-miserables");
    expect(ev1.ticket_url).toBe(ev1.source_url);
    expect(ev1.description).toBe("Sands Theatre");
    expect(ev1.raw_date_text).toBe("Wed, 15 Apr - Sun, 30 Jun 2026");
    expect(Array.isArray(ev1.category)).toBe(true);

    // Verify free event
    const ev2 = inserted.find(
      (e: Record<string, unknown>) => e.source_id === "free-community-concert",
    );
    if (ev2) {
      expect(ev2.is_free).toBe(true);
    }
  });

  it("returns zeros when no events found", async () => {
    mockFetch.mockImplementation(async (url: string) => {
      if (String(url).includes("/api/events")) {
        return {
          ok: true,
          json: async () => makeListResponse([], 0),
        };
      }
      return { ok: false, status: 404 };
    });

    const result = await scrapeSistic();

    expect(result).toEqual({ found: 0, created: 0, updated: 0 });
    expect(upsertEvents).not.toHaveBeenCalled();
  });

  it("handles HTTP error gracefully", async () => {
    mockFetch.mockResolvedValue({
      ok: false,
      status: 500,
    });

    const result = await scrapeSistic();

    expect(result).toEqual({ found: 0, created: 0, updated: 0 });
    expect(upsertEvents).not.toHaveBeenCalled();
  });

  it("handles network failure gracefully", async () => {
    mockFetch.mockRejectedValue(new Error("ENOTFOUND"));

    const result = await scrapeSistic();

    expect(result).toEqual({ found: 0, created: 0, updated: 0 });
    expect(upsertEvents).not.toHaveBeenCalled();
  });

  it("paginates through multiple pages", async () => {
    const page1Events = Array.from({ length: 30 }, (_, i) => ({
      id: `P1-${i}`,
      title: `Event P1-${i}`,
      alias: `event-p1-${i}`,
      start_date: "1 Apr 2026",
      end_date: "30 Apr 2026",
      event_date: "1 Apr - 30 Apr 2026",
      venue_name: "Venue",
      primary_genre: "Concert",
      min_price: "10",
      max_price: "50",
      thumb_image: null,
      tag_name: null,
      price: "From $10",
    }));

    const page2Events = [
      {
        id: "P2-0",
        title: "Event P2-0",
        alias: "event-p2-0",
        start_date: "1 May 2026",
        end_date: "31 May 2026",
        event_date: "1 May - 31 May 2026",
        venue_name: "Venue",
        primary_genre: "Concert",
        min_price: "10",
        max_price: "50",
        thumb_image: null,
        tag_name: null,
        price: "From $10",
      },
    ];

    mockFetch.mockImplementation(async (url: string) => {
      const urlStr = String(url);
      if (urlStr.includes("/api/events")) {
        if (urlStr.includes("first=0")) {
          return { ok: true, json: async () => makeListResponse(page1Events, 31) };
        }
        if (urlStr.includes("first=30")) {
          return { ok: true, json: async () => makeListResponse(page2Events, 31) };
        }
        return { ok: true, json: async () => makeListResponse([], 31) };
      }
      // Detail API — return generic response
      if (urlStr.includes("/api/event-detail")) {
        return {
          ok: true,
          json: async () => makeDetailResponse({ eventDate: "1 Apr 2026, 8pm" }),
        };
      }
      return { ok: false, status: 404 };
    });

    const result = await scrapeSistic();

    expect(result.found).toBe(31);
  });

  it("deduplicates events by alias", async () => {
    const duplicateEvents = [sampleEvents[0], sampleEvents[0]];

    mockFetch.mockImplementation(async (url: string) => {
      const urlStr = String(url);
      if (urlStr.includes("/api/events")) {
        if (urlStr.includes("first=0")) {
          return { ok: true, json: async () => makeListResponse(duplicateEvents, 2) };
        }
        return { ok: true, json: async () => makeListResponse([], 2) };
      }
      if (urlStr.includes("/api/event-detail")) {
        return {
          ok: true,
          json: async () => makeDetailResponse({ eventDate: "Wed, 15 Apr 2026, 7.30pm" }),
        };
      }
      return { ok: false, status: 404 };
    });

    const result = await scrapeSistic();

    // Only 1 unique event despite 2 in API response
    expect(result.found).toBe(1);
  });

  it("enriches midnight-UTC events with detail API times", async () => {
    // Event with date but no time in event_date field -> midnight UTC
    const midnightEvent = [
      {
        id: "MID001",
        title: "Evening Show",
        alias: "evening-show",
        start_date: "15 May 2026",
        end_date: "15 May 2026",
        event_date: "15 May 2026", // No time info -> midnight
        venue_name: "Theatre",
        primary_genre: "Theatre",
        min_price: "30",
        max_price: "100",
        thumb_image: null,
        tag_name: null,
        price: "From $30",
      },
    ];

    mockFetch.mockImplementation(async (url: string) => {
      const urlStr = String(url);
      if (urlStr.includes("/api/events")) {
        if (urlStr.includes("first=0")) {
          return { ok: true, json: async () => makeListResponse(midnightEvent, 1) };
        }
        return { ok: true, json: async () => makeListResponse([], 1) };
      }
      if (urlStr.includes("/api/event-detail")) {
        return {
          ok: true,
          json: async () =>
            makeDetailResponse({
              eventDate: "Fri, 15 May 2026, 8pm",
            }),
        };
      }
      return { ok: false, status: 404 };
    });

    const result = await scrapeSistic();

    expect(result.found).toBe(1);
    const inserted = (upsertEvents as ReturnType<typeof vi.fn>).mock.calls[0][0];
    const ev = inserted[0];
    // Should be enriched from midnight to 20:00
    expect(ev.start_time).toContain("20:00:00+08:00");
  });

  it("filters out expired events with end_time in the past", async () => {
    const expiredEvent = [
      {
        id: "EXP001",
        title: "Past Show",
        alias: "past-show",
        start_date: "1 Jan 2020",
        end_date: "15 Jan 2020",
        event_date: "1 Jan - 15 Jan 2020",
        venue_name: "Old Theatre",
        primary_genre: "Concert",
        min_price: null,
        max_price: null,
        thumb_image: null,
        tag_name: null,
        price: null,
      },
    ];

    mockFetch.mockImplementation(async (url: string) => {
      const urlStr = String(url);
      if (urlStr.includes("/api/events")) {
        if (urlStr.includes("first=0")) {
          return { ok: true, json: async () => makeListResponse(expiredEvent, 1) };
        }
        return { ok: true, json: async () => makeListResponse([], 1) };
      }
      if (urlStr.includes("/api/event-detail")) {
        return { ok: true, json: async () => makeDetailResponse() };
      }
      return { ok: false, status: 404 };
    });

    const result = await scrapeSistic();

    // Expired events should be filtered out
    expect(result.found).toBe(0);
  });
});
