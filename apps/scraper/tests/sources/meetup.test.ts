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
vi.mock("../../src/lib/categorize.js", () => ({
  categorizeEvent: vi.fn().mockReturnValue("community"),
}));

const mockFetch = vi.fn();
vi.stubGlobal("fetch", mockFetch);

import { upsertEvents } from "../../src/lib/upsert.js";
import {
  drainStructureWarnings,
  resetStructureWarnings,
} from "../../src/lib/structure-warnings.js";
import {
  scrapeMeetup,
  buildImageUrl,
  normalizeEvent,
  enrichOnlineEventTimezones,
} from "../../src/sources/meetup.js";
import type { MeetupEventNode } from "../../src/sources/meetup.js";
import type { EventInsert, ScraperEvent } from "@sg-today/types";

function makeMeetupNode(overrides: Record<string, unknown> = {}) {
  return {
    id: "evt-001",
    title: "Singapore Tech Meetup",
    description: "Monthly gathering for tech enthusiasts in Singapore.",
    dateTime: "2026-04-20T19:00:00+08:00",
    endTime: "2026-04-20T21:00:00+08:00",
    eventUrl: "https://www.meetup.com/sg-tech/events/evt-001/",
    eventType: "PHYSICAL",
    rsvps: { totalCount: 42 },
    group: { name: "SG Tech", urlname: "sg-tech" },
    venue: { name: "Hub Singapore", address: "21 Tampines Ave", city: "Singapore", country: "SG" },
    feeSettings: null,
    featuredEventPhoto: {
      id: "photo123",
      baseUrl: "https://secure.meetupstatic.com/photos",
    },
    ...overrides,
  };
}

function makeGqlResponse(nodes: unknown[], hasNextPage = false, endCursor: string | null = null) {
  return {
    data: {
      recommendedEvents: {
        pageInfo: { hasNextPage, endCursor },
        edges: nodes.map((node) => ({ node })),
      },
    },
  };
}

describe("scrapeMeetup", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("scrapes events from GraphQL API with multiple results", async () => {
    const node1 = makeMeetupNode();
    const node2 = makeMeetupNode({
      id: "evt-002",
      title: "Hiking Group",
      description: "Weekend hike at MacRitchie Reservoir.",
      dateTime: "2026-04-21T08:00:00+08:00",
      endTime: "2026-04-21T12:00:00+08:00",
      feeSettings: { amount: 10, currency: "SGD" },
      featuredEventPhoto: null,
    });

    const response = makeGqlResponse([node1, node2]);

    mockFetch.mockResolvedValueOnce({
      ok: true,
      json: () => Promise.resolve(response),
    });

    const result = await scrapeMeetup();

    expect(result.found).toBe(2);
    expect(upsertEvents).toHaveBeenCalledTimes(1);

    const insertedEvents = (upsertEvents as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(insertedEvents).toHaveLength(2);

    // Verify first event shape
    const evt1 = insertedEvents[0];
    expect(evt1.title).toBe("Singapore Tech Meetup");
    expect(evt1.source).toBe("meetup");
    expect(evt1.source_id).toBe("evt-001");
    expect(evt1.start_time).toBe("2026-04-20T19:00:00+08:00");
    expect(evt1.end_time).toBe("2026-04-20T21:00:00+08:00");
    expect(evt1.is_free).toBe(true);
    expect(evt1.source_url).toContain("meetup.com");
    expect(evt1.image_url).toBe("https://secure.meetupstatic.com/photos/photo123/676x380.webp");

    // Verify second event (paid, no image)
    const evt2 = insertedEvents[1];
    expect(evt2.title).toBe("Hiking Group");
    expect(evt2.is_free).toBe(false);
    expect(evt2.price_min).toBe(10);
    expect(evt2.price_max).toBe(10);
    expect(evt2.currency).toBe("SGD");
    expect(evt2.image_url).toBeNull();
  });

  it("paginates through multiple pages", async () => {
    const page1Nodes = Array.from({ length: 20 }, (_, i) =>
      makeMeetupNode({ id: `evt-p1-${i}`, title: `Event ${i}` }),
    );
    const page2Nodes = [makeMeetupNode({ id: "evt-p2-0", title: "Event 20" })];

    const response1 = makeGqlResponse(page1Nodes, true, "cursor-1");
    const response2 = makeGqlResponse(page2Nodes, false, null);

    mockFetch
      .mockResolvedValueOnce({
        ok: true,
        json: () => Promise.resolve(response1),
      })
      .mockResolvedValueOnce({
        ok: true,
        json: () => Promise.resolve(response2),
      });

    const result = await scrapeMeetup();

    expect(result.found).toBe(21);
    expect(mockFetch).toHaveBeenCalledTimes(2);

    // Verify second fetch uses the cursor
    const secondCallBody = JSON.parse(mockFetch.mock.calls[1][1].body);
    expect(secondCallBody.variables.after).toBe("cursor-1");
  });

  it("throws and propagates on HTTP error", async () => {
    mockFetch.mockResolvedValueOnce({
      ok: false,
      status: 500,
    });

    await expect(scrapeMeetup()).rejects.toThrow("Meetup gql-ext fetch error: 500");
  });

  it("throws on GraphQL errors", async () => {
    const errorResponse = {
      errors: [{ message: "Rate limit exceeded" }],
    };

    mockFetch.mockResolvedValueOnce({
      ok: true,
      json: () => Promise.resolve(errorResponse),
    });

    await expect(scrapeMeetup()).rejects.toThrow("Meetup gql-ext errors: Rate limit exceeded");
  });

  it("throws when recommendedEvents is missing", async () => {
    const badResponse = { data: {} };

    mockFetch.mockResolvedValueOnce({
      ok: true,
      json: () => Promise.resolve(badResponse),
    });

    await expect(scrapeMeetup()).rejects.toThrow(
      "Meetup gql-ext: missing recommendedEvents in response",
    );
  });

  it("POSTs to the correct GraphQL endpoint with Singapore filter", async () => {
    const response = makeGqlResponse([]);

    mockFetch.mockResolvedValueOnce({
      ok: true,
      json: () => Promise.resolve(response),
    });

    await scrapeMeetup();

    expect(mockFetch).toHaveBeenCalledTimes(1);
    const [url, options] = mockFetch.mock.calls[0];
    // www.meetup.com/gql2 began answering 403 (Fastly, empty body) to every
    // anonymous POST on 2026-11-28 — locally as well as from CI, so not an IP
    // block. api.meetup.com/gql-ext serves the same recommendedEvents query.
    expect(url).toBe("https://api.meetup.com/gql-ext");
    expect(options.method).toBe("POST");
    expect(options.headers["Content-Type"]).toBe("application/json");

    const body = JSON.parse(options.body);
    expect(body.variables.filter.city).toBe("Singapore");
    expect(body.variables.filter.country).toBe("sg");
    expect(body.variables.first).toBe(20);
    expect(body.variables.after).toBeNull();
  });

  it("does not request fields the gql-ext schema rejects", async () => {
    // gql-ext has no Event.going — requesting it fails VALIDATION for the whole
    // query ("Field 'going' in type 'Event' is undefined"), i.e. zero events.
    mockFetch.mockResolvedValueOnce({
      ok: true,
      json: () => Promise.resolve(makeGqlResponse([])),
    });

    await scrapeMeetup();

    const { query } = JSON.parse(mockFetch.mock.calls[0][1].body);
    expect(query).not.toMatch(/\bgoing\b/);
    expect(query).toMatch(/rsvps\s*\{\s*totalCount\s*\}/);
  });

  it("builds image URL correctly from featuredEventPhoto", async () => {
    const node = makeMeetupNode({
      id: "img-test",
      featuredEventPhoto: {
        id: "abc-photo",
        baseUrl: "https://secure.meetupstatic.com/photos/",
      },
    });
    const response = makeGqlResponse([node]);

    mockFetch.mockResolvedValueOnce({
      ok: true,
      json: () => Promise.resolve(response),
    });

    await scrapeMeetup();

    const insertedEvents = (upsertEvents as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(insertedEvents[0].image_url).toBe(
      "https://secure.meetupstatic.com/photos/abc-photo/676x380.webp",
    );
  });

  it("treats events with zero fee as free", async () => {
    const node = makeMeetupNode({
      id: "free-evt",
      feeSettings: { amount: 0, currency: "SGD" },
    });
    const response = makeGqlResponse([node]);

    mockFetch.mockResolvedValueOnce({
      ok: true,
      json: () => Promise.resolve(response),
    });

    await scrapeMeetup();

    const insertedEvents = (upsertEvents as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(insertedEvents[0].is_free).toBe(true);
  });

  it("truncates description to 500 characters", async () => {
    const longDesc = "B".repeat(1000);
    const node = makeMeetupNode({ id: "long-desc", description: longDesc });
    const response = makeGqlResponse([node]);

    mockFetch.mockResolvedValueOnce({
      ok: true,
      json: () => Promise.resolve(response),
    });

    await scrapeMeetup();

    const insertedEvents = (upsertEvents as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(insertedEvents[0].description).toHaveLength(500);
  });
});

describe("scrapeMeetup occurrence integration", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockShouldGenerate.mockReturnValue(false);
    mockParseOccurrenceText.mockReturnValue(null);
    mockGenerateOccurrences.mockReturnValue([]);
  });

  it("sets is_recurring and _pendingOccurrences for recurring events", async () => {
    const recurringNode = makeMeetupNode({
      id: "rec-occ-1",
      title: "Every Wednesday Board Games",
      dateTime: "2026-04-01T19:00:00+08:00",
      endTime: "2026-06-30T21:00:00+08:00",
    });
    const response = makeGqlResponse([recurringNode]);

    mockFetch.mockResolvedValueOnce({
      ok: true,
      json: () => Promise.resolve(response),
    });

    mockShouldGenerate.mockReturnValue(true);
    mockParseOccurrenceText.mockReturnValue({
      weekdays: [3], // Wednesday
      startTime: "19:00",
      endTime: "21:00",
      startDate: "2026-04-01",
      endDate: "2026-06-30",
    });
    mockGenerateOccurrences.mockReturnValue([
      { date: "2026-04-01", start_time: "19:00", end_time: "21:00" },
      { date: "2026-04-08", start_time: "19:00", end_time: "21:00" },
    ]);

    const result = await scrapeMeetup();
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
  });

  it("does not set is_recurring when shouldGenerateOccurrences returns false", async () => {
    const singleNode = makeMeetupNode({
      id: "single-1",
      title: "One-off Tech Talk",
      dateTime: "2026-04-20T19:00:00+08:00",
      endTime: "2026-04-20T21:00:00+08:00",
    });
    const response = makeGqlResponse([singleNode]);

    mockFetch.mockResolvedValueOnce({
      ok: true,
      json: () => Promise.resolve(response),
    });

    mockShouldGenerate.mockReturnValue(false);

    const result = await scrapeMeetup();
    expect(result.found).toBe(1);
    const inserted = (upsertEvents as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(inserted[0].is_recurring).toBeUndefined();
    expect((inserted[0] as Record<string, unknown>)._pendingOccurrences).toBeUndefined();
  });
});

describe("buildImageUrl", () => {
  it("returns constructed URL when featuredEventPhoto has baseUrl and id", () => {
    const node = makeMeetupNode({
      featuredEventPhoto: { id: "photo-456", baseUrl: "https://secure.meetupstatic.com/photos" },
    }) as MeetupEventNode;

    expect(buildImageUrl(node)).toBe(
      "https://secure.meetupstatic.com/photos/photo-456/676x380.webp",
    );
  });

  it("strips trailing slash from baseUrl before constructing URL", () => {
    const node = makeMeetupNode({
      featuredEventPhoto: { id: "photo-789", baseUrl: "https://secure.meetupstatic.com/photos/" },
    }) as MeetupEventNode;

    expect(buildImageUrl(node)).toBe(
      "https://secure.meetupstatic.com/photos/photo-789/676x380.webp",
    );
  });

  it("returns null when featuredEventPhoto is missing", () => {
    const node = makeMeetupNode({ featuredEventPhoto: null }) as MeetupEventNode;

    expect(buildImageUrl(node)).toBeNull();
  });

  it("returns null when baseUrl is missing", () => {
    const node = makeMeetupNode({
      featuredEventPhoto: { id: "photo-456", baseUrl: undefined },
    }) as MeetupEventNode;

    expect(buildImageUrl(node)).toBeNull();
  });
});

describe("normalizeEvent", () => {
  it("maps all fields correctly", () => {
    const node = makeMeetupNode() as MeetupEventNode;
    const result = normalizeEvent(node);

    expect(result.title).toBe("Singapore Tech Meetup");
    expect(result.description).toBe("Monthly gathering for tech enthusiasts in Singapore.");
    expect(result.start_time).toBe("2026-04-20T19:00:00+08:00");
    expect(result.end_time).toBe("2026-04-20T21:00:00+08:00");
    expect(result.source).toBe("meetup");
    expect(result.source_id).toBe("evt-001");
    expect(result.source_url).toBe("https://www.meetup.com/sg-tech/events/evt-001/");
    expect(result.ticket_url).toBe("https://www.meetup.com/sg-tech/events/evt-001/");
    expect(result.image_url).toBe("https://secure.meetupstatic.com/photos/photo123/676x380.webp");
    expect(result.is_sold_out).toBe(false);
    expect(result.currency).toBe("SGD");
    expect(result.raw_date_text).toBe("2026-04-20T19:00:00+08:00");
  });

  it("handles free events when feeSettings is null", () => {
    const node = makeMeetupNode({ feeSettings: null }) as MeetupEventNode;
    const result = normalizeEvent(node);

    expect(result.is_free).toBe(true);
    expect(result.price_min).toBeNull();
    expect(result.price_max).toBeNull();
  });

  it("handles free events when fee amount is 0", () => {
    const node = makeMeetupNode({
      feeSettings: { amount: 0, currency: "SGD" },
    }) as MeetupEventNode;
    const result = normalizeEvent(node);

    expect(result.is_free).toBe(true);
  });

  it("handles paid events correctly", () => {
    const node = makeMeetupNode({
      feeSettings: { amount: 15, currency: "USD" },
    }) as MeetupEventNode;
    const result = normalizeEvent(node);

    expect(result.is_free).toBe(false);
    expect(result.price_min).toBe(15);
    expect(result.price_max).toBe(15);
    expect(result.currency).toBe("USD");
  });

  it("truncates long descriptions to 500 chars", () => {
    const longDesc = "X".repeat(800);
    const node = makeMeetupNode({ description: longDesc }) as MeetupEventNode;
    const result = normalizeEvent(node);

    expect(result.description).toHaveLength(500);
    expect(result.description).toBe("X".repeat(500));
  });

  // Meetup 317218999 (2026-11-05): the 500-unit cut split an emoji, the lone
  // high surrogate made Postgres reject the WHOLE batch ("invalid input syntax
  // for type json"), and no meetup row was written for two runs.
  it("does not split a surrogate pair when truncating the description", () => {
    const longDesc = "X".repeat(499) + "🎯 90 Minutes";
    const node = makeMeetupNode({ description: longDesc }) as MeetupEventNode;
    const result = normalizeEvent(node);

    expect(result.description).toBe("X".repeat(499));
  });

  it("sets description to null when missing", () => {
    const node = makeMeetupNode({ description: null }) as MeetupEventNode;
    const result = normalizeEvent(node);

    expect(result.description).toBeNull();
  });

  it("falls back to 'Untitled' when title is undefined", () => {
    const node = makeMeetupNode({ title: undefined }) as MeetupEventNode;
    const result = normalizeEvent(node);

    expect(result.title).toBe("Untitled");
  });

  it("falls back to current date when dateTime is undefined", () => {
    const node = makeMeetupNode({ dateTime: undefined }) as MeetupEventNode;
    const result = normalizeEvent(node);

    expect(result.start_time).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/);
    expect(result.raw_date_text).toBeNull();
  });

  it("falls back to null when endTime is undefined", () => {
    const node = makeMeetupNode({ endTime: undefined }) as MeetupEventNode;
    const result = normalizeEvent(node);

    expect(result.end_time).toBeNull();
  });

  it("falls back to null when eventUrl is undefined", () => {
    const node = makeMeetupNode({ eventUrl: undefined }) as MeetupEventNode;
    const result = normalizeEvent(node);

    expect(result.ticket_url).toBeNull();
    expect(result.source_url).toBeNull();
  });

  it("extracts description-prose price when feeSettings is null", () => {
    const node = makeMeetupNode({
      id: "desc-priced-1",
      title: "Speed Dating Night",
      description: "Lady's Ticket $45 Gentlemen's Tickets $45. Drinks included.",
      feeSettings: null,
    }) as MeetupEventNode;
    const result = normalizeEvent(node);

    expect(result.is_free).toBe(false);
    expect(result.price_min).toBe(45);
    expect(result.price_max).toBe(45);
    expect(result.currency).toBe("SGD");
  });

  it("extracts a description-prose price range when feeSettings is null", () => {
    const node = makeMeetupNode({
      id: "desc-priced-2",
      title: "KTV Karaoke",
      description: "Tickets: $12 - $16 depending on tier.",
      feeSettings: null,
    }) as MeetupEventNode;
    const result = normalizeEvent(node);

    expect(result.is_free).toBe(false);
    expect(result.price_min).toBe(12);
    expect(result.price_max).toBe(16);
  });

  it("does NOT override real feeSettings with description-prose price", () => {
    const node = makeMeetupNode({
      id: "fee-set-paid",
      description: "Cost: $99 if you skip the early bird discount.",
      feeSettings: { amount: 20, currency: "USD" },
    }) as MeetupEventNode;
    const result = normalizeEvent(node);

    expect(result.is_free).toBe(false);
    expect(result.price_min).toBe(20);
    expect(result.price_max).toBe(20);
    expect(result.currency).toBe("USD");
  });

  it("ignores sponsor / credit copy when extracting from description", () => {
    const node = makeMeetupNode({
      id: "sponsor-credits",
      description: "Win up to $50,000 in credits to build your startup.",
      feeSettings: null,
    }) as MeetupEventNode;
    const result = normalizeEvent(node);

    expect(result.is_free).toBe(true);
    expect(result.price_min).toBeNull();
    expect(result.price_max).toBeNull();
  });

  it("flags ONLINE events with the transient _meetupOnline marker", () => {
    const node = makeMeetupNode({
      id: "online-evt",
      eventType: "ONLINE",
    }) as MeetupEventNode;
    const result = normalizeEvent(node) as ScraperEvent & { _meetupOnline?: boolean };
    expect(result._meetupOnline).toBe(true);
  });

  it("does NOT flag PHYSICAL events", () => {
    const node = makeMeetupNode({
      id: "physical-evt",
      eventType: "PHYSICAL",
    }) as MeetupEventNode;
    const result = normalizeEvent(node) as ScraperEvent & { _meetupOnline?: boolean };
    expect(result._meetupOnline).toBeUndefined();
  });
});

function buildJsonLdHtml(startDate: string, endDate: string): string {
  const ld = {
    "@context": "https://schema.org",
    "@type": "Event",
    name: "Test event",
    startDate,
    endDate,
  };
  return `<html><head><script type="application/ld+json">${JSON.stringify(ld)}</script></head><body></body></html>`;
}

function makeOnlineInsert(overrides: Partial<EventInsert> = {}): ScraperEvent & {
  _meetupOnline?: boolean;
} {
  return {
    title: "Online Meetup",
    description: null,
    start_time: "2026-04-25T18:00:00+08:00", // wrong: scraper assumed +08:00
    end_time: "2026-04-25T20:00:00+08:00",
    category: ["others"],
    price_min: null,
    price_max: null,
    currency: "SGD",
    is_free: true,
    is_sold_out: false,
    ticket_url: "https://www.meetup.com/online-evt/events/abc/",
    image_url: null,
    source: "meetup",
    source_id: "abc",
    source_url: "https://www.meetup.com/online-evt/events/abc/",
    raw_date_text: "2026-04-25T18:00:00+08:00",
    _meetupOnline: true,
    ...overrides,
  };
}

describe("enrichOnlineEventTimezones", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("overrides start_time when JSON-LD reports a different timezone (Bangkok +07:00)", async () => {
    const event = makeOnlineInsert();
    // Real event is 18:00 Bangkok (+07:00) = 11:00Z, NOT 10:00Z (wrong DB).
    const html = buildJsonLdHtml("2026-04-25T18:00:00+07:00", "2026-04-25T20:00:00+07:00");
    const fetchFn = vi.fn().mockResolvedValueOnce({
      ok: true,
      text: () => Promise.resolve(html),
    });

    const corrected = await enrichOnlineEventTimezones([event], fetchFn as unknown as typeof fetch);

    expect(corrected).toBe(1);
    expect(new Date(event.start_time).toISOString()).toBe("2026-04-25T11:00:00.000Z");
    expect(new Date(event.end_time!).toISOString()).toBe("2026-04-25T13:00:00.000Z");
  });

  it("overrides start_time for India +05:30 events", async () => {
    const event = makeOnlineInsert();
    const html = buildJsonLdHtml("2026-04-25T20:00:00+05:30", "2026-04-25T22:00:00+05:30");
    const fetchFn = vi.fn().mockResolvedValueOnce({
      ok: true,
      text: () => Promise.resolve(html),
    });

    const corrected = await enrichOnlineEventTimezones([event], fetchFn as unknown as typeof fetch);

    expect(corrected).toBe(1);
    // 20:00 +05:30 = 14:30 UTC
    expect(new Date(event.start_time).toISOString()).toBe("2026-04-25T14:30:00.000Z");
  });

  it("does NOT override when JSON-LD matches stored time (within threshold)", async () => {
    const event = makeOnlineInsert({ start_time: "2026-04-25T10:00:00+00:00" });
    // Same instant, expressed differently.
    const html = buildJsonLdHtml("2026-04-25T18:00:00+08:00", "2026-04-25T20:00:00+08:00");
    const fetchFn = vi.fn().mockResolvedValueOnce({
      ok: true,
      text: () => Promise.resolve(html),
    });

    const before = event.start_time;
    const corrected = await enrichOnlineEventTimezones([event], fetchFn as unknown as typeof fetch);

    expect(corrected).toBe(0);
    expect(event.start_time).toBe(before);
  });

  it("skips events without the _meetupOnline marker", async () => {
    const event = makeOnlineInsert({}) as ScraperEvent & { _meetupOnline?: boolean };
    delete event._meetupOnline;
    const fetchFn = vi.fn();

    const corrected = await enrichOnlineEventTimezones([event], fetchFn as unknown as typeof fetch);

    expect(corrected).toBe(0);
    expect(fetchFn).not.toHaveBeenCalled();
  });

  it("silently skips events that 403 (Cloudflare) or fail JSON-LD parse", async () => {
    const event1 = makeOnlineInsert({
      source_id: "tz-403",
      source_url: "https://www.meetup.com/x/events/tz-403/",
    });
    const event2 = makeOnlineInsert({
      source_id: "tz-empty",
      source_url: "https://www.meetup.com/x/events/tz-empty/",
    });
    const fetchFn = vi
      .fn()
      .mockResolvedValueOnce({ ok: false, status: 403, text: () => Promise.resolve("blocked") })
      .mockResolvedValueOnce({ ok: true, text: () => Promise.resolve("<html></html>") });

    const corrected = await enrichOnlineEventTimezones(
      [event1, event2],
      fetchFn as unknown as typeof fetch,
    );

    expect(corrected).toBe(0);
    // Should not throw — both failures handled gracefully.
    expect(event1.start_time).toBe("2026-04-25T18:00:00+08:00");
    expect(event2.start_time).toBe("2026-04-25T18:00:00+08:00");
  });

  it("caps fetches at 50 per run", async () => {
    const events = Array.from({ length: 60 }, (_, i) =>
      makeOnlineInsert({
        source_id: `tz-${i}`,
        source_url: `https://www.meetup.com/x/events/tz-${i}/`,
      }),
    );
    // Each fetch returns a Bangkok JSON-LD that triggers an override.
    const html = buildJsonLdHtml("2026-04-25T18:00:00+07:00", "2026-04-25T20:00:00+07:00");
    const fetchFn = vi.fn().mockResolvedValue({ ok: true, text: () => Promise.resolve(html) });

    const corrected = await enrichOnlineEventTimezones(events, fetchFn as unknown as typeof fetch);

    expect(corrected).toBe(50);
    expect(fetchFn).toHaveBeenCalledTimes(50);
  });
});

/**
 * #236: ONLINE_TZ_FETCH_LIMIT counted the timezones a page corrected, not the
 * pages fetched. Corrections are rare, so a run read every online event's
 * detail page: up to 100 serial requests of up to 10 s each, twice the budget
 * the limit exists to keep. The cap is our own budget, so cutting the list
 * must reach the digest as a budget truncation (CLAUDE.md: our own fetch caps
 * still escalate).
 */
describe("enrichOnlineEventTimezones — detail page fetch budget", () => {
  const ONLINE_TZ_FETCH_LIMIT = 50;

  beforeEach(() => {
    resetStructureWarnings();
  });

  function onlineEvents(n: number) {
    return Array.from({ length: n }, (_, i) =>
      makeOnlineInsert({
        source_id: `tz-${i}`,
        source_url: `https://www.meetup.com/x/events/tz-${i}/`,
      }),
    );
  }

  const meetupWarnings = () => drainStructureWarnings().filter((w) => w.source === "meetup");

  it("reads at most ONLINE_TZ_FETCH_LIMIT pages when no event needs a correction", async () => {
    // Same instant as the stored value, so nothing is corrected.
    const html = buildJsonLdHtml("2026-04-25T18:00:00+08:00", "2026-04-25T20:00:00+08:00");
    const fetchFn = vi.fn().mockResolvedValue({ ok: true, text: () => Promise.resolve(html) });

    await enrichOnlineEventTimezones(onlineEvents(80), fetchFn as unknown as typeof fetch);

    expect(fetchFn).toHaveBeenCalledTimes(ONLINE_TZ_FETCH_LIMIT);
  });

  it("reads at most ONLINE_TZ_FETCH_LIMIT pages when every page is refused", async () => {
    const fetchFn = vi
      .fn()
      .mockResolvedValue({ ok: false, status: 403, text: () => Promise.resolve("") });

    await enrichOnlineEventTimezones(onlineEvents(80), fetchFn as unknown as typeof fetch);

    expect(fetchFn).toHaveBeenCalledTimes(ONLINE_TZ_FETCH_LIMIT);
  });

  it("does not spend the budget on events that are not online", async () => {
    const physical = Array.from({ length: 60 }, (_, i) => {
      const ev = makeOnlineInsert({ source_id: `phys-${i}` });
      delete ev._meetupOnline;
      return ev;
    });
    const events = [...physical, ...onlineEvents(ONLINE_TZ_FETCH_LIMIT)];
    const fetchFn = vi
      .fn()
      .mockResolvedValue({ ok: false, status: 403, text: () => Promise.resolve("") });

    await enrichOnlineEventTimezones(events, fetchFn as unknown as typeof fetch);

    expect(fetchFn).toHaveBeenCalledTimes(ONLINE_TZ_FETCH_LIMIT);
    expect(fetchFn.mock.calls.map(([url]) => String(url))).not.toContainEqual(
      expect.stringContaining("phys-"),
    );
  });

  it("reports the pages it did not read as a budget truncation", async () => {
    const fetchFn = vi
      .fn()
      .mockResolvedValue({ ok: false, status: 403, text: () => Promise.resolve("") });

    await enrichOnlineEventTimezones(onlineEvents(80), fetchFn as unknown as typeof fetch);

    const [w, ...rest] = meetupWarnings();
    expect(rest).toHaveLength(0);
    expect(w).toMatchObject({ source: "meetup", truncation: "budget" });
    expect(w.detail).toContain("30 not read");
  });

  it("reads every page and reports nothing when they fit the budget", async () => {
    const fetchFn = vi
      .fn()
      .mockResolvedValue({ ok: false, status: 403, text: () => Promise.resolve("") });

    await enrichOnlineEventTimezones(
      onlineEvents(ONLINE_TZ_FETCH_LIMIT),
      fetchFn as unknown as typeof fetch,
    );

    expect(fetchFn).toHaveBeenCalledTimes(ONLINE_TZ_FETCH_LIMIT);
    expect(meetupWarnings()).toHaveLength(0);
  });
});
