import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("../../src/lib/supabase.js", () => ({ supabase: {} }));
vi.mock("../../src/lib/upsert.js", () => ({
  upsertEvents: vi.fn().mockResolvedValue({ created: 0, updated: 0 }),
}));
vi.mock("../../src/lib/categorize.js", () => ({
  categorizeEvent: vi.fn().mockReturnValue("community"),
}));
vi.mock("../../src/lib/html-utils.js", () => ({
  stripHtmlTags: vi.fn((s: string) => s.replace(/<[^>]+>/g, " ").trim()),
}));

const mockFetch = vi.fn();
vi.stubGlobal("fetch", mockFetch);

import { upsertEvents } from "../../src/lib/upsert.js";
import { drainFetchFailures, resetFetchFailures } from "../../src/lib/fetch-failure-stats.js";
import {
  drainStructureWarnings,
  resetStructureWarnings,
} from "../../src/lib/structure-warnings.js";
import { scrapeNLB, toSGT, getMonthRange } from "../../src/sources/nlb.js";

function makeNLBResult(overrides: Record<string, unknown> = {}) {
  return {
    eventId: "EVT-001",
    title: "Storytelling Session",
    summary: "A fun storytelling session for kids.",
    description: "<p>Join us for an exciting storytelling session.</p>",
    bannerImageUrl: "https://example.com/img.jpg",
    isFree: true,
    isOnline: false,
    branchName: "Tampines Regional Library",
    link: "https://www.nlb.gov.sg/main/whats-on/EVT-001",
    location: { venue: "Tampines Regional Library", address: "1 Tampines Walk" },
    nlbEventType: { code: "WK", name: "Workshop" },
    eventDate: {
      startDateTime: "2026-04-15T10:00:00",
      endDateTime: "2026-04-15T12:00:00",
    },
    ...overrides,
  };
}

function makeNLBResponse(results: unknown[], hasNextPage = false, total?: number) {
  return {
    Total: total ?? results.length,
    Offset: 0,
    hasNextPage,
    Results: results,
  };
}

describe("scrapeNLB", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("scrapes events successfully with multiple results", async () => {
    const result1 = makeNLBResult({ eventId: "EVT-001", title: "Storytelling Session" });
    const result2 = makeNLBResult({
      eventId: "EVT-002",
      title: "Coding Workshop",
      isFree: false,
      branchName: "Jurong Regional Library",
      eventDate: {
        startDateTime: "2026-04-20T14:00:00",
        endDateTime: "2026-04-20T16:00:00",
      },
    });

    // Two months fetched: current month + next month
    // Each month returns one page with no next page
    const response1 = makeNLBResponse([result1, result2]);
    const response2 = makeNLBResponse([]);

    mockFetch
      .mockResolvedValueOnce({
        ok: true,
        json: () => Promise.resolve(response1),
      })
      .mockResolvedValueOnce({
        ok: true,
        json: () => Promise.resolve(response2),
      });

    const result = await scrapeNLB();

    expect(result.found).toBe(2);
    expect(upsertEvents).toHaveBeenCalledTimes(1);

    const insertedEvents = (upsertEvents as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(insertedEvents).toHaveLength(2);

    // Verify first event shape
    const evt1 = insertedEvents[0];
    expect(evt1.title).toBe("Storytelling Session");
    expect(evt1.source).toBe("nlb");
    expect(evt1.source_id).toBe("EVT-001");
    expect(evt1.start_time).toBe("2026-04-15T10:00:00+08:00");
    expect(evt1.end_time).toBe("2026-04-15T12:00:00+08:00");
    expect(evt1.is_free).toBe(true);
    expect(evt1.is_sold_out).toBe(false);
    expect(evt1.image_url).toBe("https://example.com/img.jpg");
    expect(evt1.source_url).toBe("https://www.nlb.gov.sg/main/whats-on/EVT-001");

    // Verify second event
    const evt2 = insertedEvents[1];
    expect(evt2.title).toBe("Coding Workshop");
    expect(evt2.source_id).toBe("EVT-002");
    expect(evt2.is_free).toBe(false);
  });

  // #86 — upsertEvents recomputes the category, so the event type has to reach it.
  it("hands the event type and branch to upsert as the category hint", async () => {
    mockFetch
      .mockResolvedValueOnce({
        ok: true,
        json: () => Promise.resolve(makeNLBResponse([makeNLBResult()])),
      })
      .mockResolvedValueOnce({ ok: true, json: () => Promise.resolve(makeNLBResponse([])) });

    await scrapeNLB();

    const [evt] = (upsertEvents as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(evt._categoryHint).toBe("Workshop Tampines Regional Library");
  });

  it("deduplicates events across months", async () => {
    const result1 = makeNLBResult({ eventId: "EVT-DUP" });

    // Both months return the same event
    const response1 = makeNLBResponse([result1]);
    const response2 = makeNLBResponse([result1]);

    mockFetch
      .mockResolvedValueOnce({
        ok: true,
        json: () => Promise.resolve(response1),
      })
      .mockResolvedValueOnce({
        ok: true,
        json: () => Promise.resolve(response2),
      });

    const result = await scrapeNLB();

    expect(result.found).toBe(1);
    const insertedEvents = (upsertEvents as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(insertedEvents).toHaveLength(1);
  });

  it("handles pagination with hasNextPage", async () => {
    const page1Events = Array.from({ length: 20 }, (_, i) =>
      makeNLBResult({ eventId: `EVT-P1-${i}`, title: `Event ${i}` }),
    );
    const page2Events = [makeNLBResult({ eventId: "EVT-P2-0", title: "Event 20" })];

    const responsePage1 = { ...makeNLBResponse(page1Events, true, 21) };
    const responsePage2 = { ...makeNLBResponse(page2Events, false, 21) };
    const emptyResponse = makeNLBResponse([]);

    mockFetch
      // First month: page 1 then page 2
      .mockResolvedValueOnce({
        ok: true,
        json: () => Promise.resolve(responsePage1),
      })
      .mockResolvedValueOnce({
        ok: true,
        json: () => Promise.resolve(responsePage2),
      })
      // Second month: empty
      .mockResolvedValueOnce({
        ok: true,
        json: () => Promise.resolve(emptyResponse),
      });

    const result = await scrapeNLB();

    expect(result.found).toBe(21);
    // First month: 2 fetches (page 1 + page 2), second month: 1 fetch
    expect(mockFetch).toHaveBeenCalledTimes(3);
  });

  it("returns zeros when no events found", async () => {
    const emptyResponse = makeNLBResponse([]);

    mockFetch.mockResolvedValue({
      ok: true,
      json: () => Promise.resolve(emptyResponse),
    });

    const result = await scrapeNLB();

    expect(result).toEqual({ found: 0, created: 0, updated: 0 });
    expect(upsertEvents).not.toHaveBeenCalled();
  });

  it("handles HTTP error gracefully", async () => {
    mockFetch.mockResolvedValue({
      ok: false,
      status: 500,
    });

    const result = await scrapeNLB();

    expect(result).toEqual({ found: 0, created: 0, updated: 0 });
    expect(upsertEvents).not.toHaveBeenCalled();
  });

  it("handles network failure gracefully", async () => {
    mockFetch.mockRejectedValue(new Error("Network error"));

    const result = await scrapeNLB();

    expect(result).toEqual({ found: 0, created: 0, updated: 0 });
    expect(upsertEvents).not.toHaveBeenCalled();
  });

  it("skips events without eventId or title", async () => {
    const noId = makeNLBResult({ eventId: undefined });
    const noTitle = makeNLBResult({ eventId: "EVT-NOTITLE", title: undefined });
    const valid = makeNLBResult({ eventId: "EVT-VALID", title: "Valid Event" });

    const response = makeNLBResponse([noId, noTitle, valid]);
    const emptyResponse = makeNLBResponse([]);

    mockFetch
      .mockResolvedValueOnce({
        ok: true,
        json: () => Promise.resolve(response),
      })
      .mockResolvedValueOnce({
        ok: true,
        json: () => Promise.resolve(emptyResponse),
      });

    const result = await scrapeNLB();

    expect(result.found).toBe(1);
    const insertedEvents = (upsertEvents as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(insertedEvents[0].source_id).toBe("EVT-VALID");
  });

  it("appends +08:00 to naive datetime strings", async () => {
    const evt = makeNLBResult({
      eventId: "EVT-TZ",
      eventDate: {
        startDateTime: "2026-05-01T09:30:00",
        endDateTime: "2026-05-01T11:30:00",
      },
    });
    const response = makeNLBResponse([evt]);
    const emptyResponse = makeNLBResponse([]);

    mockFetch
      .mockResolvedValueOnce({
        ok: true,
        json: () => Promise.resolve(response),
      })
      .mockResolvedValueOnce({
        ok: true,
        json: () => Promise.resolve(emptyResponse),
      });

    await scrapeNLB();

    const insertedEvents = (upsertEvents as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(insertedEvents[0].start_time).toBe("2026-05-01T09:30:00+08:00");
    expect(insertedEvents[0].end_time).toBe("2026-05-01T11:30:00+08:00");
  });

  it("falls back to summary when description is missing", async () => {
    const evt = makeNLBResult({
      eventId: "EVT-SUMM",
      title: "Summary Event",
      description: undefined,
      summary: "A short summary of the event.",
    });
    const response = makeNLBResponse([evt]);
    const emptyResponse = makeNLBResponse([]);

    mockFetch
      .mockResolvedValueOnce({
        ok: true,
        json: () => Promise.resolve(response),
      })
      .mockResolvedValueOnce({
        ok: true,
        json: () => Promise.resolve(emptyResponse),
      });

    await scrapeNLB();

    const insertedEvents = (upsertEvents as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(insertedEvents[0].description).toContain("A short summary of the event.");
  });

  it("falls back to current date when eventDate has no startDateTime", async () => {
    const evt = makeNLBResult({
      eventId: "EVT-NODATE",
      title: "No Date Event",
      eventDate: {},
    });
    const response = makeNLBResponse([evt]);
    const emptyResponse = makeNLBResponse([]);

    mockFetch
      .mockResolvedValueOnce({
        ok: true,
        json: () => Promise.resolve(response),
      })
      .mockResolvedValueOnce({
        ok: true,
        json: () => Promise.resolve(emptyResponse),
      });

    await scrapeNLB();

    const insertedEvents = (upsertEvents as ReturnType<typeof vi.fn>).mock.calls[0][0];
    // Should fall back to new Date().toISOString()
    expect(insertedEvents[0].start_time).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/);
  });

  it("uses raw description when venueHint is empty", async () => {
    const evt = makeNLBResult({
      eventId: "EVT-NOVEN",
      title: "No Venue Event",
      branchName: undefined,
      location: undefined,
      description: undefined,
      summary: undefined,
    });
    const response = makeNLBResponse([evt]);
    const emptyResponse = makeNLBResponse([]);

    mockFetch
      .mockResolvedValueOnce({
        ok: true,
        json: () => Promise.resolve(response),
      })
      .mockResolvedValueOnce({
        ok: true,
        json: () => Promise.resolve(emptyResponse),
      });

    await scrapeNLB();

    const insertedEvents = (upsertEvents as ReturnType<typeof vi.fn>).mock.calls[0][0];
    // venueHint is empty string, rawDescription is null, so venueDesc should be null
    expect(insertedEvents[0].description).toBeNull();
  });

  it("POSTs to the correct API URL with correct body", async () => {
    const emptyResponse = makeNLBResponse([]);

    mockFetch.mockResolvedValue({
      ok: true,
      json: () => Promise.resolve(emptyResponse),
    });

    await scrapeNLB();

    // At least one call made
    expect(mockFetch).toHaveBeenCalled();

    const firstCall = mockFetch.mock.calls[0];
    expect(firstCall[0]).toBe("https://www.nlb.gov.sg/main/api/Event/EventFilter");

    const options = firstCall[1];
    expect(options.method).toBe("POST");
    expect(options.headers["Content-Type"]).toBe("application/json");

    const body = JSON.parse(options.body);
    expect(body.pageSize).toBe(20);
    expect(body.ascending).toBe(true);
    expect(body.isOnline).toBe(false);
    expect(body.filter).toHaveProperty("FromDate");
    expect(body.filter).toHaveProperty("ToDate");
  });
});

describe("toSGT", () => {
  it("appends +08:00 to naive datetime", () => {
    expect(toSGT("2026-04-04T11:10:00")).toBe("2026-04-04T11:10:00+08:00");
  });

  it("returns unchanged if already has timezone offset", () => {
    expect(toSGT("2026-04-04T11:10:00+08:00")).toBe("2026-04-04T11:10:00+08:00");
  });

  it("returns unchanged if already has Z", () => {
    expect(toSGT("2026-04-04T11:10:00Z")).toBe("2026-04-04T11:10:00Z");
  });

  it("falls back to ISO string for empty string", () => {
    const result = toSGT("");
    // Should be a valid ISO date string (from new Date().toISOString())
    expect(result).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/);
  });
});

describe("getMonthRange", () => {
  it("returns correct range for April 2026", () => {
    expect(getMonthRange(2026, 4)).toEqual({
      fromDate: "2026-04-01",
      toDate: "2026-04-30",
    });
  });

  it("returns correct range for February 2026 (non-leap year)", () => {
    expect(getMonthRange(2026, 2)).toEqual({
      fromDate: "2026-02-01",
      toDate: "2026-02-28",
    });
  });

  it("returns correct range for December 2026", () => {
    expect(getMonthRange(2026, 12)).toEqual({
      fromDate: "2026-12-01",
      toDate: "2026-12-31",
    });
  });
});

/**
 * #71: a rejected listing request returned `null` after only a console line,
 * so the digest's "Fetch failures" block stayed empty and an outage read like
 * a quiet day — the `catch { return null }` shape CLAUDE.md rule 2 forbids.
 */
describe("scrapeNLB — listing fetch failures must reach the digest", () => {
  beforeEach(() => {
    mockFetch.mockReset();
    resetFetchFailures();
  });

  it("records a non-OK listing response", async () => {
    mockFetch.mockResolvedValue({ ok: false, status: 500 });

    const result = await scrapeNLB();
    expect(result.found).toBe(0);

    const [f, ...rest] = drainFetchFailures();
    expect(rest).toHaveLength(0);
    expect(f).toMatchObject({ source: "nlb", status: 500 });
    expect(f.url).toContain("nlb.gov.sg");
  });

  it("records a thrown listing error (timeout / DNS)", async () => {
    mockFetch.mockRejectedValue(new Error("socket hang up"));

    const result = await scrapeNLB();
    expect(result.found).toBe(0);

    const [f] = drainFetchFailures();
    expect(f).toMatchObject({ source: "nlb", error: expect.stringContaining("socket hang up") });
    expect(f.status).toBeUndefined();
  });

  it("records next month's failure even though this month succeeded", async () => {
    mockFetch
      .mockResolvedValueOnce({
        ok: true,
        json: () => Promise.resolve(makeNLBResponse([makeNLBResult()])),
      })
      .mockResolvedValueOnce({ ok: false, status: 503 });

    const result = await scrapeNLB();
    expect(result.found).toBe(1);

    const [f] = drainFetchFailures();
    expect(f).toMatchObject({ source: "nlb", status: 503 });
  });
});

/**
 * #71 review: the listing answering 200 with a body that is not JSON (a WAF or
 * challenge page, a maintenance page, a moved endpoint) is a parse break, not
 * an access failure. Filing it under "Fetch failures" told the operator the
 * site refused us, and the two need opposite fixes (CLAUDE.md rule 2).
 */
describe("scrapeNLB — a 200 with a non-JSON body is a structure break, not a fetch failure", () => {
  beforeEach(() => {
    mockFetch.mockReset();
    resetFetchFailures();
    resetStructureWarnings();
  });

  it("records a structure warning and no fetch failure", async () => {
    // A real Response, so the SyntaxError comes from the platform's Body.json().
    mockFetch.mockImplementation(
      async () =>
        new Response("<!DOCTYPE html><html><body>Access Denied - Request blocked</body></html>", {
          status: 200,
          headers: { "Content-Type": "text/html" },
        }),
    );

    const result = await scrapeNLB();
    expect(result.found).toBe(0);

    expect(drainFetchFailures()).toEqual([]);
    const warnings = drainStructureWarnings().filter((w) => w.source === "nlb");
    expect(warnings).toHaveLength(1);
    expect(warnings[0].detail).toMatch(/not JSON/);
    expect(warnings[0].sample).toContain("<!DOCTYPE");
  });
});
