import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

// The real description stripping and categorisation run; only the database and
// the write are stood in for.
vi.mock("../../src/lib/store/supabase.js", () => ({ supabase: {} }));
vi.mock("../../src/lib/store/upsert.js", () => ({
  upsertEvents: vi.fn().mockResolvedValue({ created: 0, updated: 0 }),
}));

const mockFetch = vi.fn();
vi.stubGlobal("fetch", mockFetch);

import { upsertEvents } from "../../src/lib/store/upsert.js";
import {
  drainFetchFailures,
  resetFetchFailures,
} from "../../src/lib/health/fetch-failure-stats.js";
import {
  drainStructureWarnings,
  resetStructureWarnings,
} from "../../src/lib/health/structure-warnings.js";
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

// The run reads this month and the next: April and May 2026.
const NOW = "2026-04-10T04:00:00.000Z";
const APRIL = "2026-04-01";
const MAY = "2026-05-01";

type Answer = ReturnType<typeof makeNLBResponse> | Response;

/**
 * Answer EventFilter by the month (`FromDate`) and page (`offset / 20`) in the
 * request body; a page not listed answers an empty page.
 */
function serve(pages: Record<string, Answer[]>) {
  mockFetch.mockImplementation(async (_url: string, init: RequestInit) => {
    const { offset, filter } = JSON.parse(String(init.body));
    const answer = pages[filter.FromDate]?.[offset / 20] ?? makeNLBResponse([]);
    return answer instanceof Response ? answer : Response.json(answer);
  });
}

function requestedPages(): string[] {
  return mockFetch.mock.calls.map(([, init]) => {
    const { offset, filter } = JSON.parse(String(init.body));
    return `${filter.FromDate} offset=${offset}`;
  });
}

function upserted() {
  return (upsertEvents as ReturnType<typeof vi.fn>).mock.calls[0][0];
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(NOW));
  mockFetch.mockReset();
  vi.mocked(upsertEvents).mockClear();
});
afterEach(() => {
  vi.useRealTimers();
});

describe("scrapeNLB", () => {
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

    serve({ [APRIL]: [makeNLBResponse([result1, result2])] });

    const result = await scrapeNLB();

    expect(result.found).toBe(2);
    expect(upsertEvents).toHaveBeenCalledTimes(1);

    const insertedEvents = upserted();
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
    // The branch leads; the description loses its markup.
    expect(evt1.description).toBe(
      "📍 Tampines Regional Library — Join us for an exciting storytelling session.",
    );

    // Verify second event
    const evt2 = insertedEvents[1];
    expect(evt2.title).toBe("Coding Workshop");
    expect(evt2.source_id).toBe("EVT-002");
    expect(evt2.is_free).toBe(false);
  });

  // #86 — upsertEvents computes the category, so the event type has to reach it.
  it("hands the event type and branch to upsert as the category hint", async () => {
    serve({ [APRIL]: [makeNLBResponse([makeNLBResult()])] });

    await scrapeNLB();

    const [evt] = upserted();
    expect(evt._categoryHint).toBe("Workshop Tampines Regional Library");
  });

  it("deduplicates events across months", async () => {
    const result1 = makeNLBResult({ eventId: "EVT-DUP" });

    // Both months return the same event
    serve({ [APRIL]: [makeNLBResponse([result1])], [MAY]: [makeNLBResponse([result1])] });

    const result = await scrapeNLB();

    expect(result.found).toBe(1);
    const insertedEvents = upserted();
    expect(insertedEvents).toHaveLength(1);
  });

  it("handles pagination with hasNextPage", async () => {
    const page1Events = Array.from({ length: 20 }, (_, i) =>
      makeNLBResult({ eventId: `EVT-P1-${i}`, title: `Event ${i}` }),
    );
    const page2Events = [makeNLBResult({ eventId: "EVT-P2-0", title: "Event 20" })];

    serve({
      [APRIL]: [makeNLBResponse(page1Events, true, 21), makeNLBResponse(page2Events, false, 21)],
    });

    const result = await scrapeNLB();

    expect(result.found).toBe(21);
    // April's two pages, then May's empty first page, and nothing past a last page.
    expect(requestedPages().sort()).toEqual([
      "2026-04-01 offset=0",
      "2026-04-01 offset=20",
      "2026-05-01 offset=0",
    ]);
  });

  it("returns zeros when no events found", async () => {
    serve({});

    const result = await scrapeNLB();

    expect(result).toEqual({ found: 0, created: 0, updated: 0 });
    expect(upsertEvents).not.toHaveBeenCalled();
  });

  it("skips events without eventId or title", async () => {
    const noId = makeNLBResult({ eventId: undefined });
    const noTitle = makeNLBResult({ eventId: "EVT-NOTITLE", title: undefined });
    const valid = makeNLBResult({ eventId: "EVT-VALID", title: "Valid Event" });

    serve({ [APRIL]: [makeNLBResponse([noId, noTitle, valid])] });

    const result = await scrapeNLB();

    expect(result.found).toBe(1);
    const insertedEvents = upserted();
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
    serve({ [APRIL]: [makeNLBResponse([evt])] });

    await scrapeNLB();

    const insertedEvents = upserted();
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
    serve({ [APRIL]: [makeNLBResponse([evt])] });

    await scrapeNLB();

    const insertedEvents = upserted();
    expect(insertedEvents[0].description).toBe(
      "📍 Tampines Regional Library — A short summary of the event.",
    );
  });

  // #636: 3,215 of 3,739 stored rows showed "&nbsp;" and "&rsquo;" to feed readers.
  it.each([
    [
      "the description",
      {
        description:
          "<p>About the&nbsp;Event</p><p>we&#39;ll&nbsp; share MakeIT&rsquo;s tales &amp; more, ages 4&ndash;6.&nbsp;</p>",
      },
      "About the Event we'll share MakeIT’s tales & more, ages 4–6.",
    ],
    ["the summary", { description: undefined, summary: "Arts &amp; Crafts" }, "Arts & Crafts"],
    ["a text about an entity", { description: "Write &amp;lt; for a &lt;" }, "Write &lt; for a <"],
  ])("decodes the entities of %s once", async (_what, fields, text) => {
    serve({ [APRIL]: [makeNLBResponse([makeNLBResult(fields)])] });

    await scrapeNLB();

    expect(upserted()[0].description).toBe(`📍 Tampines Regional Library — ${text}`);
  });

  it("cuts a long description at 500 characters of text, not inside an entity", async () => {
    const description = `<p>${"x".repeat(497)}&rsquo;s story</p>`;
    serve({ [APRIL]: [makeNLBResponse([makeNLBResult({ description })])] });

    await scrapeNLB();

    expect(upserted()[0].description).toBe(`📍 Tampines Regional Library — ${"x".repeat(497)}’s `);
  });

  // #710: the run's clock stood in for the missing start.
  it("does not write an event whose eventDate has no startDateTime", async () => {
    const undated = makeNLBResult({ eventId: "EVT-NODATE", eventDate: {} });
    const open = makeNLBResult({
      eventId: "EVT-NOEND",
      eventDate: { startDateTime: "2026-04-15T10:00:00" },
    });
    serve({ [APRIL]: [makeNLBResponse([undated, open])] });

    await scrapeNLB();

    const insertedEvents = upserted();
    expect(insertedEvents.map((e: { source_id: string }) => e.source_id)).toEqual(["EVT-NOEND"]);
    expect(insertedEvents[0].end_time).toBeNull();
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
    serve({ [APRIL]: [makeNLBResponse([evt])] });

    await scrapeNLB();

    const insertedEvents = upserted();
    // venueHint is empty string, rawDescription is null, so venueDesc should be null
    expect(insertedEvents[0].description).toBeNull();
  });

  it("POSTs to the correct API URL with correct body", async () => {
    serve({});

    await scrapeNLB();

    const sent = mockFetch.mock.calls.map(([url, init]) => ({
      url,
      method: init.method,
      contentType: init.headers["Content-Type"],
      body: JSON.parse(init.body),
    }));
    const request = (FromDate: string, ToDate: string) => ({
      url: "https://www.nlb.gov.sg/main/api/Event/EventFilter",
      method: "POST",
      contentType: "application/json",
      body: {
        offset: 0,
        pageSize: 20,
        ascending: true,
        isOnline: false,
        filter: { Persona: "", FromDate, ToDate },
      },
    });
    expect(sent).toHaveLength(2);
    expect(sent).toEqual(
      expect.arrayContaining([
        request("2026-04-01", "2026-04-30"),
        request("2026-05-01", "2026-05-31"),
      ]),
    );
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
    resetFetchFailures();
  });

  it("records a non-OK listing response", async () => {
    mockFetch.mockResolvedValue({ ok: false, status: 500 });

    const result = await scrapeNLB();
    expect(result).toEqual({ found: 0, created: 0, updated: 0 });
    expect(upsertEvents).not.toHaveBeenCalled();

    const [f, ...rest] = drainFetchFailures();
    expect(rest).toHaveLength(0);
    expect(f).toMatchObject({ source: "nlb", status: 500 });
    expect(f.url).toContain("nlb.gov.sg");
  });

  it("records a thrown listing error (timeout / DNS)", async () => {
    mockFetch.mockRejectedValue(new Error("socket hang up"));

    const result = await scrapeNLB();
    expect(result).toEqual({ found: 0, created: 0, updated: 0 });
    expect(upsertEvents).not.toHaveBeenCalled();

    const [f] = drainFetchFailures();
    expect(f).toMatchObject({ source: "nlb", error: expect.stringContaining("socket hang up") });
    expect(f.status).toBeUndefined();
  });

  it("records next month's failure even though this month succeeded", async () => {
    serve({
      [APRIL]: [makeNLBResponse([makeNLBResult()])],
      [MAY]: [new Response("Service Unavailable", { status: 503 })],
    });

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
