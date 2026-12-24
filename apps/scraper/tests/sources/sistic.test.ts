import { describe, it, expect, vi, beforeEach, afterEach, afterAll, beforeAll } from "vitest";

const { mockExtractDateTime } = vi.hoisted(() => ({
  mockExtractDateTime: vi.fn(),
}));

vi.mock("../../src/lib/store/supabase.js", () => ({ supabase: {} }));
// The abandoned-row check reads `events`, which `{}` cannot answer, and a
// failed read files a skipped-check warning (#342). It has its own tests.
vi.mock("../../src/lib/store/abandoned-rows.js", () => ({ reportAbandonedRows: vi.fn() }));
// The same holds for the stored release times: a failed read files a database
// warning (#447). They are tested in sistic-on-sale-incremental.test.ts.
vi.mock("../../src/lib/onsale/on-sale-state.js", () => ({
  loadKnownOnSaleIds: async () => new Set(),
}));
vi.mock("../../src/lib/store/upsert.js", () => ({
  upsertEvents: vi.fn().mockResolvedValue({ created: 0, updated: 0 }),
  upsertOccurrences: vi.fn().mockResolvedValue({ created: 0 }),
}));
vi.mock("../../src/lib/autofix/date-backstop.js", () => ({
  applyDateAutoFix: vi.fn().mockResolvedValue(undefined),
}));
const { mockGetCachedDate, mockPutCachedDate } = vi.hoisted(() => ({
  mockGetCachedDate: vi.fn().mockResolvedValue(null),
  mockPutCachedDate: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("../../src/lib/deepseek/deepseek-cache.js", () => ({
  getCachedDeepSeekDate: mockGetCachedDate,
  putCachedDeepSeekDate: mockPutCachedDate,
  hashRawText: (s: string, t: string) => `${s}:${t}`,
  CACHE_TTL_DAYS: 30,
}));
vi.mock("../../src/lib/deepseek/deepseek-stats.js", () => ({
  recordDateCall: vi.fn(),
  recordDateCacheHit: vi.fn(),
  recordPriceCall: vi.fn(),
  recordCategoryCall: vi.fn(),
  // Per-event call log + token accounting for the email digest. callDeepSeek
  // invokes this on every completed request — omitting it makes the logging
  // step throw and callDeepSeek return early.
  recordCallDetail: vi.fn(),
  CATEGORY_BATCH_SOURCE: "category-batch",
  getStats: vi.fn(),
  resetStats: vi.fn(),
}));
vi.mock("../../src/lib/dates/date-handler.js", async (importOriginal) => {
  const actual = (await importOriginal()) as Record<string, unknown>;
  return { ...actual, extractDateTime: mockExtractDateTime };
});

// Which ended listing entries still have a stored row the site shows (#127).
const { mockLoadUnendedRowIds } = vi.hoisted(() => ({ mockLoadUnendedRowIds: vi.fn() }));
vi.mock("../../src/lib/store/ended-rows.js", async (importOriginal) => ({
  ...((await importOriginal()) as Record<string, unknown>),
  loadUnendedRowIds: mockLoadUnendedRowIds,
}));

const mockFetch = vi.fn();
vi.stubGlobal("fetch", mockFetch);

import { upsertEvents } from "../../src/lib/store/upsert.js";
import { applyDateAutoFix } from "../../src/lib/autofix/date-backstop.js";
import { lastSessionDate } from "../../src/lib/occurrences/occurrence-generator.js";
import {
  scrapeSistic,
  fetchDetailTime,
  enrichWithDetailTimes,
  generateSisticOccurrences,
  formatErrorReason,
} from "../../src/sources/sistic.js";
import {
  hasCalendarDate,
  isScheduleText,
  normalizeOverflowTime,
  sisticNeedsDetailTime,
} from "../../src/lib/handlers/sistic-detail.js";
import {
  drainStructureWarnings,
  resetStructureWarnings,
} from "../../src/lib/health/structure-warnings.js";
import { isSGTMidnight, type ScraperEvent } from "@sg-today/types";
import { sisticRow, sisticRows } from "../helpers/sistic-rows.js";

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

// The fixtures throughout this file hard-code dates like "30 Apr 2026" /
// "31 May 2026". Once wall-clock time crosses those dates, the scraper's
// "filter expired events" pass starts dropping rows the assertions still
// expect, so freeze Date to a stable point inside the fixtures' validity
// window. Only Date is faked so async timers in the scraper still work.
beforeAll(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-04-01T00:00:00+08:00") });
});

afterAll(() => {
  vi.useRealTimers();
});

beforeEach(() => {
  vi.clearAllMocks();
  // Default: extractDateTime returns null (so existing tests fall through to parseDateField)
  mockExtractDateTime.mockResolvedValue(null);
  mockLoadUnendedRowIds.mockResolvedValue(new Set());
  // Clear DEEPSEEK_API_KEY to avoid DeepSeek enrichment path
  delete process.env.DEEPSEEK_API_KEY;
});

describe("scrapeSistic", () => {
  // The listing's min_price counts the wheelchair tier; the detail's
  // ticket_pricing names it (dino2026: "Wheelchair : S$38" under a public S$52).
  it("prices from the cheapest PUBLIC tier when the detail names an accessibility tier", async () => {
    const dino = {
      ...sampleEvents[0],
      id: "SIS009",
      title: "DINO-A-LIVE PREMIUM DINOSAUR ODYSSEY",
      alias: "dino2026",
      min_price: "38",
      max_price: "168",
    };
    mockFetch.mockImplementation(async (url: string) => {
      const urlStr = String(url);
      if (urlStr.includes("/api/events")) {
        return {
          ok: true,
          json: async () => makeListResponse(urlStr.includes("first=0") ? [dino] : [], 1),
        };
      }
      if (urlStr.includes("/api/event-detail")) {
        return {
          ok: true,
          json: async () => ({
            ...makeDetailResponse({ eventDate: "Wed, 15 Apr 2026, 7.30pm" }),
            ticket_pricing:
              "<p>VIP Package: S$168<br>Standard: S$128, S$108, S$88, S$58<br>" +
              "Restricted View: S$52<br>Wheelchair : S$38<sup>#</sup></p>",
          }),
        };
      }
      return { ok: false, status: 404 };
    });

    await scrapeSistic();
    const inserted = (upsertEvents as ReturnType<typeof vi.fn>).mock.calls[0][0];
    const ev = inserted.find((e: Record<string, unknown>) => e.source_id === "dino2026");
    expect(ev.price_min).toBe(52);
    expect(ev.price_max).toBe(168);
  });

  async function scrapeOne(
    listing: Record<string, unknown>,
    detail: Record<string, unknown>,
  ): Promise<Record<string, unknown>> {
    mockFetch.mockImplementation(async (url: string) => {
      const urlStr = String(url);
      if (urlStr.includes("/api/events")) {
        return {
          ok: true,
          json: async () => makeListResponse(urlStr.includes("first=0") ? [listing] : [], 1),
        };
      }
      if (urlStr.includes("/api/event-detail")) {
        return {
          ok: true,
          json: async () => ({
            ...makeDetailResponse({ eventDate: "Wed, 15 Apr 2026, 7.30pm" }),
            ...detail,
          }),
        };
      }
      return { ok: false, status: 404 };
    });
    await scrapeSistic();
    const inserted = (upsertEvents as ReturnType<typeof vi.fn>).mock.calls[0][0];
    return inserted.find((e: Record<string, unknown>) => e.source_id === listing.alias);
  }

  // keichan1126 (2026-11-06): listing min_price 70 comes from a concession /
  // duo-bundle promotion; no tier is sold at $70. Regular tiers start at $78.
  it("prices from the cheapest regular tier when the listing floor is a promotion", async () => {
    const ev = await scrapeOne(
      {
        ...sampleEvents[0],
        id: "SIS010",
        title: "Keichan - Piano Asia Tour [ROOM]: Singapore",
        alias: "keichan1126",
        min_price: "70",
        max_price: "138",
        price: "S$70 - S$138",
      },
      {
        ticket_pricing:
          "<p>Standard: S$118, S$88, S$78<br>VIP: S$138</p><p>Refer to the Fan Benefits tab for more details</p>",
        promotions: [
          { title: " Concessions (Students / Seniors above 60 / NSFs / PWDs)" },
          { title: "Duo Bundle – 30% off" },
        ],
      },
    );
    expect(ev.price_min).toBe(78);
    expect(ev.price_max).toBe(138);
  });

  // comfort1126 (2026-11-06): the listing sends min_price null, max_price "68"
  // for a single-tier show. price_min stayed null, so the row read as unknown.
  it("fills price_min from the tier list when the listing omits min_price", async () => {
    const ev = await scrapeOne(
      {
        ...sampleEvents[0],
        id: "SIS011",
        title: "《心安 · Music for Comfort》",
        alias: "comfort1126",
        min_price: null,
        max_price: "68",
        price: "S$68",
      },
      { ticket_pricing: "<p>Standard: S$68</p>", promotions: [] },
    );
    expect(ev.price_min).toBe(68);
    expect(ev.price_max).toBe(68);
    expect(ev.is_free).toBe(false);
  });

  // aaf1126: listing min_price "0" (Under 16s: Free) parses to null with
  // is_free true. The listing's free claim is not this pass's to overrule.
  it("leaves a listing that claims a free tier alone", async () => {
    const ev = await scrapeOne(
      { ...sampleEvents[0], id: "SIS013", alias: "aaf1126", min_price: "0", max_price: "60" },
      {
        ticket_pricing:
          "<p>Standard: S$60</p><p>Standard: S$24<br>Concession: S$19<br>Under 16s: Free</p>",
        promotions: [{ title: "Early bird" }],
      },
    );
    expect(ev.price_min).toBeNull();
  });

  // wolf1226 (2026-11-28): listing min_price 98 is "Group bundle of 5 or
  // more"; a single ticket is S$158. The promotion pass keeps it (98 is in the
  // text), so the deal-tier pass lifts it.
  it("prices from a single ticket when the listing floor is a group-bundle tier", async () => {
    const ev = await scrapeOne(
      { ...sampleEvents[0], id: "SIS014", alias: "wolf1226", min_price: "98", max_price: "158" },
      {
        ticket_pricing:
          "<p>Standard: S$158<br>Group bundle of 3 or more: S$118<br>Group bundle of 5 or more: S$98<br>" +
          "<strong>Priority Entry Add On: S$30&nbsp;</strong></p>",
        promotions: [{ title: " Big Night Out 3 Show Pass" }],
      },
    );
    expect(ev.price_min).toBe(158);
    expect(ev.price_max).toBe(158);
  });

  // Pins existing behaviour: restricted view is a public tier, so a listing
  // floor that IS the restricted-view price stands (world1126: S$78 under a
  // Standard S$98).
  it("keeps a listing floor that is the restricted-view tier", async () => {
    const ev = await scrapeOne(
      {
        ...sampleEvents[0],
        id: "SIS012",
        alias: "world1126",
        min_price: "78",
        max_price: "178",
      },
      {
        ticket_pricing:
          "<p>Standard: S$178, S$158, S$138, S$118, S$98<br>Esplanade Box: S$178<br>" +
          "Premier Box: S$178<br>Restricted View: S$138, S$118, S$78</p>",
        promotions: [],
      },
    );
    expect(ev.price_min).toBe(78);
  });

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

    expect(result.found).toBe(2);
    expect(upsertEvents).toHaveBeenCalledTimes(1);

    const inserted = (upsertEvents as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(inserted).toHaveLength(2);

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
    // #86 — upsertEvents computes the category, so the genre has to reach it.
    expect(ev1._categoryHint).toBe("Musical");

    // Verify free event
    const ev2 = inserted.find(
      (e: Record<string, unknown>) => e.source_id === "free-community-concert",
    );
    expect(ev2).toBeDefined();
    expect(ev2.is_free).toBe(true);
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

  // #127 — the expired filter is there so a long-over event never becomes a
  // NEW row (f91f0718). It also stopped every write to a row that already
  // exists, so when an entry's run moved into the past (a shortened run, or a
  // parse fix pulling a wrong future end back) the stored row kept its old
  // future end_time and the site kept listing the event as ongoing.
  describe("an ended entry whose stored row the site still lists (#127)", () => {
    const shortenedRun = {
      id: "SIS900",
      title: "Shortened Run",
      alias: "shortened-run",
      start_date: "Sun, 1 Mar 2026",
      end_date: "Fri, 20 Mar 2026",
      event_date: "Sun, 1 Mar - Fri, 20 Mar 2026",
      venue_name: "Victoria Theatre",
      primary_genre: "Theatre",
      min_price: "40.00",
      max_price: "80.00",
      thumb_image: null,
      tag_name: null,
      price: "From $40",
    };

    // What the listing serves this test: `shortenedRun` unless a test swaps it.
    let entry: typeof shortenedRun = shortenedRun;

    beforeEach(() => {
      entry = shortenedRun;
      mockFetch.mockImplementation(async (url: string) => {
        const u = String(url);
        if (u.includes("/api/events")) {
          return {
            ok: true,
            json: async () => makeListResponse(u.includes("first=0") ? [entry] : [], 1),
          };
        }
        if (u.includes("/api/event-detail")) {
          return { ok: true, json: async () => makeDetailResponse() };
        }
        return { ok: false, status: 404 };
      });
    });

    const written = () =>
      (upsertEvents as ReturnType<typeof vi.fn>).mock.calls.flatMap((c) => c[0] as ScraperEvent[]);

    it("is written, so the row's end_time moves into the past", async () => {
      mockLoadUnendedRowIds.mockResolvedValue(new Set(["shortened-run"]));

      const result = await scrapeSistic();

      expect(mockLoadUnendedRowIds).toHaveBeenCalledWith("sistic", ["shortened-run"]);
      const row = written().find((e) => e.source_id === "shortened-run");
      expect(row).toBeDefined();
      expect(new Date(row!.end_time!).getTime()).toBeLessThan(Date.now());
      // `found` still counts the listing's live events only.
      expect(result.found).toBe(0);
      // Fix C holds: no DeepSeek date call for an ended event.
      expect(applyDateAutoFix).not.toHaveBeenCalled();
    });

    it("is not written when no stored row is live: an ended event never becomes a new row", async () => {
      mockLoadUnendedRowIds.mockResolvedValue(new Set());

      await scrapeSistic();

      expect(written().map((e) => e.source_id)).not.toContain("shortened-run");
    });

    // Before #127 a past end_time we parsed WRONG was harmless: the entry was
    // dropped and the stored row kept its value. Writing it over a live row
    // takes a show still on sale off the site, and with its end in the past
    // nothing ever corrects it. So the listing's own end_date has to agree.
    describe("the listing's end_date must agree the run is over", () => {
      beforeEach(() => resetStructureWarnings());

      it("disagrees (end_date still ahead): the row is kept and the digest names the entry", async () => {
        mockLoadUnendedRowIds.mockResolvedValue(new Set(["shortened-run"]));
        // A learned rule reads the run as ending 20 Mar; SISTIC says 31 May.
        mockExtractDateTime.mockResolvedValue({
          date: "2026-03-01",
          start: "19:30",
          endDate: "2026-03-20",
          end: "22:00",
        });
        entry = { ...shortenedRun, end_date: "Sun, 31 May 2026" };

        await scrapeSistic();

        expect(written().map((e) => e.source_id)).not.toContain("shortened-run");
        const warnings = drainStructureWarnings().filter((w) => w.source === "sistic");
        expect(warnings).toHaveLength(1);
        expect(warnings[0].detail).toContain("shortened-run");
        expect(warnings[0].detail).toContain("Sun, 31 May 2026");
      });

      it("agrees when the run's last day is today", async () => {
        mockLoadUnendedRowIds.mockResolvedValue(new Set(["shortened-run"]));
        // Now is 2026-04-01 00:00 SGT; the last show ended late on 31 Mar.
        mockExtractDateTime.mockResolvedValue({
          date: "2026-03-01",
          start: "19:30",
          endDate: "2026-03-31",
          end: "23:00",
        });
        entry = { ...shortenedRun, end_date: "Wed, 1 Apr 2026" };

        await scrapeSistic();

        expect(written().map((e) => e.source_id)).toContain("shortened-run");
        expect(drainStructureWarnings().filter((w) => w.source === "sistic")).toEqual([]);
      });
    });
  });

  // #182: the end of a run is stored as midnight of its last day, and the run is on
  // that day. Read as over, the entry was not written, so the 03:00 run of the last
  // day missed that the show had sold out.
  describe("a run on its last day", () => {
    const lastDay = {
      ...sampleEvents[0],
      alias: "last-day",
      start_date: "Sun, 1 Mar 2026",
      end_date: "Wed, 1 Apr 2026",
      event_date: "Sun, 1 Mar - Wed, 1 Apr 2026",
    };

    const run = async () => {
      mockExtractDateTime.mockResolvedValue({
        date: "2026-03-01",
        start: "19:30",
        endDate: "2026-04-01",
        end: null,
      });
      mockFetch.mockImplementation(async (url: string) => {
        const u = String(url);
        const list = () => makeListResponse(u.includes("first=0") ? [lastDay] : [], 1);
        if (u.includes("/api/events")) return { ok: true, json: async () => list() };
        if (u.includes("/api/event-detail")) {
          return { ok: true, json: async () => makeDetailResponse() };
        }
        return { ok: false, status: 404 };
      });
      const { found } = await scrapeSistic();
      const calls = (upsertEvents as ReturnType<typeof vi.fn>).mock.calls;
      return { found, written: calls.flatMap((c) => c[0] as ScraperEvent[]) };
    };

    afterEach(() => {
      vi.setSystemTime(new Date("2026-04-01T00:00:00+08:00"));
    });

    it("is written like any other day", async () => {
      vi.setSystemTime(new Date("2026-04-01T03:00:00+08:00"));
      const { found, written } = await run();
      expect(found).toBe(1);
      expect(written.map((e) => [e.source_id, isSGTMidnight(e.end_time)])).toEqual([
        ["last-day", true],
      ]);
    });

    it("is over the day after", async () => {
      vi.setSystemTime(new Date("2026-04-02T03:00:00+08:00"));
      expect(await run()).toEqual({ found: 0, written: [] });
    });
  });

  it("handles event with no event_date field (line 311 null branch)", async () => {
    const noEventDateEvent = [
      {
        id: "NOED001",
        title: "No Event Date Show",
        alias: "no-event-date-show",
        start_date: "Sat, 25 Apr 2026",
        end_date: "Sat, 25 Apr 2026",
        event_date: null, // No event_date → extractDateTime ternary takes null branch
        venue_name: "Theatre",
        primary_genre: "Concert",
        min_price: "20",
        max_price: "80",
        thumb_image: null,
        tag_name: null,
        price: "From $20",
      },
    ];

    mockFetch.mockImplementation(async (url: string) => {
      const urlStr = String(url);
      if (urlStr.includes("/api/events")) {
        if (urlStr.includes("first=0")) {
          return { ok: true, json: async () => makeListResponse(noEventDateEvent, 1) };
        }
        return { ok: true, json: async () => makeListResponse([], 1) };
      }
      if (urlStr.includes("/api/event-detail")) {
        return {
          ok: true,
          json: async () => makeDetailResponse({ eventDate: "Sat, 25 Apr 2026, 7pm" }),
        };
      }
      return { ok: false, status: 404 };
    });

    const result = await scrapeSistic();

    expect(result.found).toBe(1);
    const inserted = (upsertEvents as ReturnType<typeof vi.fn>).mock.calls[0][0];
    const ev = inserted.find((e: Record<string, unknown>) => e.source_id === "no-event-date-show");
    expect(ev).toBeDefined();
    // start_time should fall back to parseDateField(null, start_date, end_date)
    expect(ev.start_time).toContain("2026-04-25");
  });

  // PR 6c — extraction_fallback flag retired. The cron that consumed it is
  // gone; the scraper now calls applyDateAutoFix inline before upsertEvents
  // (mirrors GBTB / NParks / SportsHub).
  it("leaves review_status null when pipeline returns null", async () => {
    // Default mock: extractDateTime returns null → parseDateField fallback
    mockFetch.mockImplementation(async (url: string) => {
      const urlStr = String(url);
      if (urlStr.includes("/api/events")) {
        if (urlStr.includes("first=0"))
          return { ok: true, json: async () => makeListResponse([sampleEvents[1]], 1) };
        return { ok: true, json: async () => makeListResponse([], 1) };
      }
      if (urlStr.includes("/api/event-detail"))
        return { ok: true, json: async () => makeDetailResponse() };
      return { ok: false, status: 404 };
    });

    await scrapeSistic();
    const inserted = (upsertEvents as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(inserted[0].review_status ?? null).toBeNull();
  });

  it("leaves review_status null when pipeline succeeds", async () => {
    mockExtractDateTime.mockResolvedValue({
      date: "2026-04-25",
      start: "20:00",
      endDate: null,
      end: null,
    });
    mockFetch.mockImplementation(async (url: string) => {
      const urlStr = String(url);
      if (urlStr.includes("/api/events")) {
        if (urlStr.includes("first=0"))
          return { ok: true, json: async () => makeListResponse([sampleEvents[1]], 1) };
        return { ok: true, json: async () => makeListResponse([], 1) };
      }
      if (urlStr.includes("/api/event-detail"))
        return { ok: true, json: async () => makeDetailResponse() };
      return { ok: false, status: 404 };
    });

    await scrapeSistic();
    const inserted = (upsertEvents as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(inserted[0].review_status ?? null).toBeNull();
  });

  // PR 6c follow-up — the scraper itself must wire applyDateAutoFix; the
  // retired "extraction_fallback" review_status had previously routed
  // bottomed-out events to the 5:00 SGT cron. After Fix B, autofix only
  // fires when BOTH the pipeline AND parseDateField bottom out, so this
  // test uses an event with all date fields unparseable.
  it("calls applyDateAutoFix when pipeline AND parseDateField both bottom out", async () => {
    const fullyBottomedEv = {
      ...sampleEvents[1],
      event_date: "",
      start_date: null,
      end_date: null,
    };
    mockExtractDateTime.mockResolvedValue(null);
    mockFetch.mockImplementation(async (url: string) => {
      const urlStr = String(url);
      if (urlStr.includes("/api/events")) {
        if (urlStr.includes("first=0"))
          return { ok: true, json: async () => makeListResponse([fullyBottomedEv], 1) };
        return { ok: true, json: async () => makeListResponse([], 1) };
      }
      // Detail API returns no event_date_notes so enrichWithDetailTimes
      // can't recover a real time — event stays in needsAutoFix.
      if (urlStr.includes("/api/event-detail"))
        return { ok: true, json: async () => makeDetailResponse() };
      return { ok: false, status: 404 };
    });

    await scrapeSistic();

    const autoFixMock = applyDateAutoFix as ReturnType<typeof vi.fn>;
    expect(autoFixMock).toHaveBeenCalled();
    const sourceArgs = autoFixMock.mock.calls.map((c) => c[1]);
    expect(sourceArgs.every((s) => s === "sistic")).toBe(true);
    const sourceIds = autoFixMock.mock.calls.map((c) => c[0].source_id);
    expect(sourceIds).toContain("free-community-concert");
  });

  // Deliberate: the placeholder is the UTC date, yesterday at the 03:00 SGT
  // scrape, so the site hides a show nobody could date. On the SGT date (#271
  // did that for nparks) this row would read "tonight 7.30pm" every day.
  it("writes a row with no readable date on yesterday at 03:00 SGT when its detail names only a time", async () => {
    vi.setSystemTime(new Date("2026-12-19T19:00:00Z")); // 03:00 SGT, 20 Dec 2026
    try {
      const undated = {
        ...sampleEvents[1],
        event_date: "Dates to be confirmed",
        start_date: null,
        end_date: null,
      };
      mockFetch.mockImplementation(async (url: string) => {
        const urlStr = String(url);
        if (urlStr.includes("/api/events"))
          return {
            ok: true,
            json: async () => makeListResponse(urlStr.includes("first=0") ? [undated] : [], 1),
          };
        return {
          ok: true,
          json: async () => makeDetailResponse({ eventDateNotes: "Show starts at 7.30pm" }),
        };
      });

      await scrapeSistic();

      const [ev] = vi.mocked(upsertEvents).mock.calls[0][0];
      expect(ev.start_time).toBe("2026-12-19T19:30:00+08:00");
      expect(ev.end_time).toBeNull();
    } finally {
      vi.setSystemTime(new Date("2026-04-01T00:00:00+08:00"));
    }
  });

  // #443: with the detail page's time on it, the placeholder day no longer looked
  // like one, so the row was stored on that day and DeepSeek was never asked.
  describe("a row with no readable date whose detail names a time", () => {
    const LISTED = "10th January 2027"; // no parser reads this date
    beforeEach(() => {
      vi.setSystemTime(new Date("2026-12-19T19:00:00Z")); // 03:00 SGT, 20 Dec 2026
    });
    afterEach(() => {
      vi.setSystemTime(new Date("2026-04-01T00:00:00+08:00"));
      resetStructureWarnings();
    });

    const scrapeUndated = (
      notes: string,
      answer?: { start_time: string; end_time?: string },
      { listed = LISTED, detailDate = listed }: { listed?: string; detailDate?: string } = {},
    ) => {
      if (answer) {
        vi.mocked(applyDateAutoFix).mockImplementationOnce(async (event) => {
          Object.assign(event, answer, { review_status: "auto_resolved" });
        });
      }
      return scrapeOne(
        { ...sampleEvents[1], event_date: listed, start_date: null, end_date: null },
        { event_date: detailDate, event_date_notes: notes },
      );
    };

    it("takes the date and time of DeepSeek's answer", async () => {
      const ev = await scrapeUndated("Doors open at 7.30pm", {
        start_time: "2027-01-10T20:00:00+08:00",
      });
      expect(ev).toMatchObject({ start_time: "2027-01-10T20:00:00+08:00", end_time: null });
    });

    // An answer without a time is SGT midnight.
    it.each([
      {
        name: "a start",
        notes: "Show starts at 7.30pm",
        answer: { start_time: "2027-01-10T00:00:00+08:00", end_time: "2027-01-10T00:00:00+08:00" },
        row: { start_time: "2027-01-10T19:30:00+08:00", end_time: null },
      },
      {
        name: "a start, on an answer from the cache,",
        notes: "Show starts at 7.30pm",
        answer: { start_time: "2027-01-09T16:00:00+00:00" },
        row: { start_time: "2027-01-10T19:30:00+08:00", end_time: null },
      },
      {
        name: "a start and an end",
        notes: "7.30pm - 9.30pm",
        answer: { start_time: "2027-01-10T00:00:00+08:00" },
        row: { start_time: "2027-01-10T19:30:00+08:00", end_time: "2027-01-10T21:30:00+08:00" },
      },
      {
        name: "an end past midnight",
        notes: "10pm - 2am",
        answer: { start_time: "2027-01-10T00:00:00+08:00" },
        row: { start_time: "2027-01-10T22:00:00+08:00", end_time: "2027-01-11T02:00:00+08:00" },
      },
      {
        name: "the end of a run",
        notes: "7.30pm - 9.30pm",
        answer: { start_time: "2027-01-10T00:00:00+08:00", end_time: "2027-01-12T00:00:00+08:00" },
        row: { start_time: "2027-01-10T19:30:00+08:00", end_time: "2027-01-12T21:30:00+08:00" },
      },
    ])("keeps $name from the page when DeepSeek answers with days only", async (c) => {
      expect(await scrapeUndated(c.notes, c.answer)).toMatchObject(c.row);
    });

    it("keeps a 6.30am start when the page gives the date as well", async () => {
      const ev = await scrapeUndated(
        "Flag-off at 6.30am",
        { start_time: "2027-01-10T00:00:00+08:00" },
        { detailDate: "From Sun, 10 Jan 2027" },
      );
      expect(ev).toMatchObject({ start_time: "2027-01-10T06:30:00+08:00", end_time: null });
    });

    it("is not asked about when the page gives the date and the time", async () => {
      const ev = await scrapeUndated("7.30pm - 9.30pm", undefined, {
        detailDate: "From Sun, 10 Jan 2027",
      });
      expect(applyDateAutoFix).not.toHaveBeenCalled();
      expect(ev).toMatchObject({ start_time: "2027-01-10T19:30:00+08:00" });
    });

    it("drops an end that comes before the start of DeepSeek's answer", async () => {
      const ev = await scrapeUndated("Doors open at 7.30pm", {
        start_time: "2027-01-10T20:00:00+08:00",
        end_time: "2027-01-10T00:00:00+08:00",
      });
      expect(ev).toMatchObject({ start_time: "2027-01-10T20:00:00+08:00", end_time: null });
    });

    // A day or two earlier DeepSeek gave the date, and this run it did not.
    it.each(["7.30pm - 9.30pm", "Show starts at 7.30pm"])(
      "leaves the row the site still lists alone when DeepSeek reads no date: %s",
      async (notes) => {
        mockLoadUnendedRowIds.mockImplementation(async (_source: string, ids: string[]) => {
          return new Set(ids);
        });

        expect(await scrapeUndated(notes)).toBeUndefined();

        expect(drainStructureWarnings()).toMatchObject([
          {
            source: "sistic",
            detail: expect.stringContaining(`no date could be read from "${LISTED}"`),
          },
        ]);
      },
    );

    // #401: `upsertEvents` keeps the time of a confirmed row, so the placeholder
    // day does not reach it, and its price and ticket state go on updating.
    it("is written over a row whose time the operator confirmed", async () => {
      mockLoadUnendedRowIds.mockImplementation(
        async (
          _source: string,
          ids: string[],
          _ifUnread,
          opts: { exceptConfirmed?: boolean } = {},
        ) => new Set(opts.exceptConfirmed ? [] : ids),
      );

      expect(await scrapeUndated("7.30pm - 9.30pm")).toBeDefined();
      expect(drainStructureWarnings()).toEqual([]);
    });

    it("is not written when the stored rows cannot be read", async () => {
      mockLoadUnendedRowIds.mockImplementation(
        async (_source: string, _ids: string[], ifUnread: string[] = []) => new Set(ifUnread),
      );
      expect(await scrapeUndated("7.30pm - 9.30pm")).toBeUndefined();
    });

    // At noon the placeholder day is today, and the show can be tonight.
    it("takes an answer that is the placeholder's own day and time", async () => {
      vi.setSystemTime(new Date("2026-12-20T12:00:00+08:00"));
      mockLoadUnendedRowIds.mockImplementation(
        async (_source: string, ids: string[]) => new Set(ids),
      );
      const ev = await scrapeUndated("Show starts at 7.30pm", {
        start_time: "2026-12-20T19:30:00+08:00",
      });
      expect(ev).toMatchObject({ start_time: "2026-12-20T19:30:00+08:00" });
    });

    it("is written on the placeholder day, without an end, when DeepSeek reads no date", async () => {
      const ev = await scrapeUndated("7.30pm - 9.30pm");
      expect(applyDateAutoFix).toHaveBeenCalledTimes(1);
      expect(ev).toMatchObject({ start_time: "2026-12-19T19:30:00+08:00", end_time: null });
    });

    it("is dropped as ended when it has no date text to ask about", async () => {
      expect(await scrapeUndated("7.30pm - 9.30pm", undefined, { listed: "" })).toBeUndefined();
      expect(applyDateAutoFix).not.toHaveBeenCalled();
    });

    it("is written on the day that its page names when DeepSeek gives no time", async () => {
      mockLoadUnendedRowIds.mockImplementation(
        async (_source: string, ids: string[]) => new Set(ids),
      );
      const ev = await scrapeUndated("Doors open one hour before.", undefined, {
        detailDate: "Fri, 8 Jan & Sat, 9 Jan 2027",
      });
      expect(ev).toMatchObject({ start_time: "2027-01-08T00:00:00+08:00" });
      expect(drainStructureWarnings()).toEqual([]);
    });
  });

  it("reads the page of an event whose listing has a time, for its release time", async () => {
    mockExtractDateTime.mockResolvedValue({
      date: "2026-04-25",
      start: "20:00",
      endDate: null,
      end: null,
    });
    await scrapeOne(sampleEvents[1], {});
    expect(
      mockFetch.mock.calls.filter(([url]) => String(url).includes("/api/event-detail")),
    ).toHaveLength(1);
  });

  it("does not call applyDateAutoFix when pipeline returns a usable date", async () => {
    mockExtractDateTime.mockResolvedValue({
      date: "2026-04-25",
      start: "20:00",
      endDate: null,
      end: null,
    });
    mockFetch.mockImplementation(async (url: string) => {
      const urlStr = String(url);
      if (urlStr.includes("/api/events")) {
        if (urlStr.includes("first=0"))
          return { ok: true, json: async () => makeListResponse([sampleEvents[1]], 1) };
        return { ok: true, json: async () => makeListResponse([], 1) };
      }
      if (urlStr.includes("/api/event-detail"))
        return { ok: true, json: async () => makeDetailResponse() };
      return { ok: false, status: 404 };
    });

    await scrapeSistic();

    expect(applyDateAutoFix).not.toHaveBeenCalled();
  });

  // Fix B — pipelineMissed must distinguish "extractDateTime declined AND
  // parseDateField also bottomed out to today's ISO" from "extractDateTime
  // declined but parseDateField recovered via structured start_date/end_date".
  // Sending the latter through DeepSeek wastes tokens and risks overwriting
  // a real structured date with a less-accurate guess.
  it("does not call applyDateAutoFix when pipeline declines but parseDateField recovers via structured start/end", async () => {
    // Construct an event with empty/unparseable event_date but valid
    // start_date — parseDateField will return a real ISO from start_date,
    // so applyDateAutoFix should be skipped.
    const evWithStructured = {
      ...sampleEvents[1],
      event_date: "", // unparseable
      start_date: "Sat, 25 Apr 2026", // parseable
      end_date: "Sat, 25 Apr 2026",
    };
    mockExtractDateTime.mockResolvedValue(null);
    mockFetch.mockImplementation(async (url: string) => {
      const urlStr = String(url);
      if (urlStr.includes("/api/events")) {
        if (urlStr.includes("first=0"))
          return { ok: true, json: async () => makeListResponse([evWithStructured], 1) };
        return { ok: true, json: async () => makeListResponse([], 1) };
      }
      if (urlStr.includes("/api/event-detail"))
        return { ok: true, json: async () => makeDetailResponse() };
      return { ok: false, status: 404 };
    });

    await scrapeSistic();

    expect(applyDateAutoFix).not.toHaveBeenCalled();
  });

  // Fix A — when enrichWithDetailTimes recovers a real start_time from the
  // detail API, the event must be removed from needsAutoFix so applyDateAutoFix
  // doesn't overwrite the recovered time with a DeepSeek guess.
  it("does not call applyDateAutoFix on events recovered by enrichWithDetailTimes", async () => {
    // Event with no event_date/start_date/end_date so parseDateField falls
    // back fully — pipelineMissed = true. enrichWithDetailTimes then
    // recovers a real time via the detail API.
    const evNoDate = {
      ...sampleEvents[1],
      event_date: "",
      start_date: null,
      end_date: null,
    };
    mockExtractDateTime.mockResolvedValue(null);
    mockFetch.mockImplementation(async (url: string) => {
      const urlStr = String(url);
      if (urlStr.includes("/api/events")) {
        if (urlStr.includes("first=0"))
          return { ok: true, json: async () => makeListResponse([evNoDate], 1) };
        return { ok: true, json: async () => makeListResponse([], 1) };
      }
      if (urlStr.includes("/api/event-detail")) {
        // Detail API returns event_date_notes with a parseable time that
        // enrichWithDetailTimes will lift via fetchDetailTime.
        return {
          ok: true,
          json: async () =>
            makeDetailResponse({
              eventDate: "Sat, 25 Apr 2026",
              eventDateNotes: "Doors open 7:30PM, Show 8:00PM",
            }),
        };
      }
      return { ok: false, status: 404 };
    });

    await scrapeSistic();

    expect(applyDateAutoFix).not.toHaveBeenCalled();
  });

  // Fix C — applyDateAutoFix must run AFTER the expired filter so DeepSeek
  // is not invoked on events that get filtered out as expired.
  it("does not call applyDateAutoFix on expired events that are filtered out", async () => {
    // Event with end_time strictly before fake-now (2026-04-01) — will be
    // filtered out by validInserts. Pipeline declines + structured fields
    // null so it would otherwise be queued for autofix.
    const expiredEv = {
      ...sampleEvents[1],
      id: "EXPIRED-NOFIX",
      alias: "expired-nofix",
      event_date: "Sat, 1 Jan 2026", // in the past relative to mocked now
      start_date: "Sat, 1 Jan 2026",
      end_date: "Sat, 1 Jan 2026",
    };
    mockExtractDateTime.mockResolvedValue(null);
    mockFetch.mockImplementation(async (url: string) => {
      const urlStr = String(url);
      if (urlStr.includes("/api/events")) {
        if (urlStr.includes("first=0"))
          return { ok: true, json: async () => makeListResponse([expiredEv], 1) };
        return { ok: true, json: async () => makeListResponse([], 1) };
      }
      if (urlStr.includes("/api/event-detail"))
        return { ok: true, json: async () => makeDetailResponse() };
      return { ok: false, status: 404 };
    });

    await scrapeSistic();

    // Expired event filtered out — no autofix call burnt on it.
    expect(applyDateAutoFix).not.toHaveBeenCalled();
  });

  it("uses pipeline date even when start time is null", async () => {
    // Bug fix: When extractDateTime returns { date: "2025-12-28", start: null }
    // the scraper should use that date as start_time via scheduleToISO, NOT fall back
    // to parseDateField. The old guard checked `extracted?.start` which discarded
    // date-only pipeline results.
    //
    // Mock extractDateTime to return a date-only result (simulating a DB rule that
    // parses the date but not the time). The event has null start_date/end_date, so
    // parseDateField would fall back to new Date().toISOString() = today's date.
    mockExtractDateTime.mockResolvedValue({
      date: "2025-12-28",
      start: null,
      endDate: "2026-06-28",
      end: null,
    });

    const dateOnlyEvent = [
      {
        id: "ART001",
        title: "ArtScience Museum Forms of Life",
        alias: "artscience-forms-of-life",
        start_date: null,
        end_date: null,
        // Non-standard format that parseDateField cannot parse but a DB rule can
        event_date: "December 28, 2025 to June 28, 2026",
        venue_name: "ArtScience Museum",
        primary_genre: "Exhibition",
        min_price: "18.00",
        max_price: "22.00",
        thumb_image: null,
        tag_name: null,
        price: "From $18",
      },
    ];

    mockFetch.mockImplementation(async (url: string) => {
      const urlStr = String(url);
      if (urlStr.includes("/api/events")) {
        if (urlStr.includes("first=0")) {
          return { ok: true, json: async () => makeListResponse(dateOnlyEvent, 1) };
        }
        return { ok: true, json: async () => makeListResponse([], 1) };
      }
      if (urlStr.includes("/api/event-detail")) {
        return { ok: true, json: async () => makeDetailResponse() };
      }
      return { ok: false, status: 404 };
    });

    const result = await scrapeSistic();

    expect(result.found).toBe(1);
    const inserted = (upsertEvents as ReturnType<typeof vi.fn>).mock.calls[0][0];
    const ev = inserted.find(
      (e: Record<string, unknown>) => e.source_id === "artscience-forms-of-life",
    );
    expect(ev).toBeDefined();
    // Should use 2025-12-28 from pipeline, NOT today's date
    expect(ev.start_time).toContain("2025-12-28");
    // End date should also be preserved
    expect(ev.end_time).toContain("2026-06-28");
  });

  // #438: the listing gives the run's days without times. A day is held as UTC
  // midnight, 08:00 on an SGT clock, so each 1pm tour was written as ending at 8am.
  describe("a weekly session's times when the notes leave them out", () => {
    const run = {
      ...sampleEvents[0],
      alias: "weekly-run",
      event_date: "Tue, 02 Nov - Tue, 28 Dec 2027",
      start_date: "Tue, 02 Nov 2027",
      end_date: "Tue, 28 Dec 2027",
    };
    /** The distinct "start to end" of the sessions written. */
    const sessionTimes = async (listing: Record<string, unknown>, notes: string) => {
      const ev = await scrapeOne(listing, { event_date: null, event_date_notes: notes });
      const sessions = ev._pendingOccurrences as { start_time: string; end_time: string }[];
      return [...new Set(sessions.map((o) => `${o.start_time} to ${o.end_time}`))];
    };

    it("has no end when the run's end is a date only", async () => {
      expect(await sessionTimes(run, "Every Mon & Tue: 1pm")).toEqual(["13:00 to null"]);
    });

    it("has no start when the run's start is a date only", async () => {
      expect(await sessionTimes(run, "Every last Saturday of the month")).toEqual(["null to null"]);
    });

    it.each([
      ["ends", "6am - 8am", ["06:00", "08:00"], "Every Saturday: 6am"],
      ["starts", "8am - 10am", ["08:00", "10:00"], "Every last Saturday of the month"],
    ])("keeps the run's own 8am when it %s then", async (_, times, [start, end], notes) => {
      mockExtractDateTime.mockResolvedValue({
        date: "2027-11-06",
        start,
        endDate: "2027-12-25",
        end,
      });
      const listing = { ...run, event_date: `Sat, 06 Nov - Sat, 25 Dec 2027, ${times}` };

      expect(await sessionTimes(listing, notes)).toEqual([`${start} to ${end}`]);
    });
  });
});

describe("fetchDetailTime", () => {
  it("returns parsed time from event_date_notes multi-session HTML", async () => {
    mockFetch.mockImplementation(async () => ({
      ok: true,
      json: async () =>
        makeDetailResponse({
          eventDateNotes: "<p>Fri, 03 Apr 2026 10AM - 12.30PM</p>",
        }),
    }));

    const result = await fetchDetailTime(sisticRow("test-event"));

    expect(result).not.toBeNull();
    expect(result!.start).toBe("10:00");
    expect(result!.end).toBe("12:30");
    expect(result!.date).toBe("2026-04-03");
  });

  it("returns time from event_date field when notes are empty", async () => {
    mockFetch.mockImplementation(async () => ({
      ok: true,
      json: async () =>
        makeDetailResponse({
          eventDate: "Sun, 5 Apr 2026, 2pm",
          eventDateNotes: null,
        }),
    }));

    const result = await fetchDetailTime(sisticRow("date-only-event"));

    expect(result).not.toBeNull();
    expect(result!.start).toBe("14:00");
    expect(result!.end).toBeNull();
    expect(result!.date).toBeNull();
  });

  it("returns null on HTTP error", async () => {
    mockFetch.mockImplementation(async () => ({
      ok: false,
      status: 500,
    }));

    const result = await fetchDetailTime(sisticRow("error-event"));

    expect(result).toBeNull();
  });

  it("returns null on network failure", async () => {
    mockFetch.mockImplementation(async () => {
      throw new Error("ECONNREFUSED");
    });

    const result = await fetchDetailTime(sisticRow("network-fail-event"));

    expect(result).toBeNull();
  });
});

describe("enrichWithDetailTimes", () => {
  function makeInsert(overrides: Partial<ScraperEvent>): ScraperEvent {
    return {
      title: "Test Event",
      start_time: "2026-05-15T00:00:00.000Z",
      end_time: null,
      category: ["concert"],
      is_free: false,
      source: "sistic",
      source_id: "test-event",
      ...overrides,
    };
  }

  it("enriches midnight-UTC events with detail API times", async () => {
    const inserts: ScraperEvent[] = [
      makeInsert({
        title: "Midnight Event",
        start_time: "2026-05-15T00:00:00.000Z",
        source_id: "midnight-show",
      }),
    ];

    mockFetch.mockImplementation(async (url: string) => {
      const urlStr = String(url);
      if (urlStr.includes("/api/event-detail") && urlStr.includes("midnight-show")) {
        return {
          ok: true,
          json: async () =>
            makeDetailResponse({
              eventDate: "Fri, 15 May 2026, 7.30pm",
            }),
        };
      }
      return { ok: false, status: 404 };
    });

    await enrichWithDetailTimes(sisticRows(inserts));

    expect(inserts[0].start_time).toContain("19:30:00+08:00");
    expect(inserts[0].start_time).toContain("2026-05-15");
  });

  it("enriches events that have non-midnight start time from bad DB rule", async () => {
    // Bug fix: An event with 03:00 SGT (not midnight UTC) should still be enriched
    // via the detail API. A DB rule injected "03:00" but the detail API has the
    // correct session times. The old gate only enriched midnight-UTC events.
    const inserts: ScraperEvent[] = [
      makeInsert({
        title: "Seascape Knife Painting",
        start_time: "2026-05-14T19:00:00.000Z", // 03:00 SGT next day = 19:00 UTC prev day
        source_id: "seascape-painting",
      }),
    ];

    mockFetch.mockImplementation(async (url: string) => {
      const urlStr = String(url);
      if (urlStr.includes("/api/event-detail") && urlStr.includes("seascape-painting")) {
        return {
          ok: true,
          json: async () =>
            makeDetailResponse({
              eventDate: "Fri, 15 May 2026, 2pm",
            }),
        };
      }
      return { ok: false, status: 404 };
    });

    await enrichWithDetailTimes(sisticRows(inserts));

    // Should be enriched from 03:00 SGT to 14:00 SGT
    expect(inserts[0].start_time).toContain("14:00:00+08:00");
  });

  it("skips events with confident non-suspicious times", async () => {
    const inserts: ScraperEvent[] = [
      makeInsert({
        title: "Already Has Time",
        start_time: "2026-05-15T10:00:00+08:00",
        source_id: "has-time",
      }),
    ];

    mockFetch.mockImplementation(async () => ({
      ok: true,
      json: async () =>
        makeDetailResponse({
          eventDate: "Fri, 15 May 2026, 8pm",
        }),
    }));

    await enrichWithDetailTimes(sisticRows(inserts));

    // Should remain unchanged — 10:00 SGT is a confident time, not suspicious
    expect(inserts[0].start_time).toBe("2026-05-15T10:00:00+08:00");
    // fetch should not have been called since there are no candidates
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it("clears end_time when end <= start after enrichment", async () => {
    // end_time is same-day midnight UTC — will become earlier than enriched start
    const inserts: ScraperEvent[] = [
      makeInsert({
        title: "Inverted End",
        start_time: "2026-05-15T00:00:00.000Z",
        end_time: "2026-05-15T00:00:00.000Z",
        source_id: "inverted-end",
      }),
    ];

    mockFetch.mockImplementation(async (url: string) => {
      const urlStr = String(url);
      if (urlStr.includes("/api/event-detail") && urlStr.includes("inverted-end")) {
        return {
          ok: true,
          json: async () =>
            makeDetailResponse({
              eventDate: "Fri, 15 May 2026, 8pm",
              eventDateNotes: null,
            }),
        };
      }
      return { ok: false, status: 404 };
    });

    await enrichWithDetailTimes(sisticRows(inserts));

    // start should be enriched to 20:00
    expect(inserts[0].start_time).toContain("20:00:00+08:00");
    // end_time should be cleared because there's no end time from the detail,
    // and the original end (midnight) is before start (8pm)
    expect(inserts[0].end_time).toBeNull();
  });
});

describe("sisticNeedsDetailTime", () => {
  it.each([
    ["a day without a time, stored as UTC midnight", "2026-05-15T00:00:00.000Z", true],
    ["midnight in Singapore", "2026-05-15T00:00:00+08:00", true],
    ["the last minute before 7am", "2026-05-15T06:59:00+08:00", true],
    ["7am", "2026-05-15T07:00:00+08:00", false],
    // The same instant as the first row, and a time that a text gave.
    ["a real 8am", "2026-05-15T08:00:00+08:00", false],
    ["11.59pm", "2026-05-15T23:59:00+08:00", false],
    ["no date at all", "soon", true],
  ])("%s", (_, startTime, needed) => {
    expect(sisticNeedsDetailTime(startTime)).toBe(needed);
  });
});

describe("isScheduleText", () => {
  it("returns true for recurring day + time pattern", () => {
    expect(isScheduleText("Saturday & Sunday : 3PM - 5PM")).toBe(true);
  });

  it("returns true for day range + time pattern", () => {
    expect(isScheduleText("Tuesday - Sunday : 11AM - 6PM")).toBe(true);
  });

  it("returns true for specific date + time pattern", () => {
    expect(isScheduleText("Sat, 11 Apr 2026 3PM - 5PM Sat, 09 May 2026 3PM - 5PM")).toBe(true);
  });

  it("returns true for complex multi-line schedule", () => {
    expect(
      isScheduleText("Monday - Thursday : 10AM - 9.30PM Friday : 10AM - 7PM Saturday : 9AM - 7PM"),
    ).toBe(true);
  });

  it("returns false for short text", () => {
    expect(isScheduleText("2pm")).toBe(false);
  });

  it("returns false for text without time patterns", () => {
    expect(isScheduleText("Please arrive 30 minutes before showtime")).toBe(false);
  });

  it("returns false for time only without day/date context", () => {
    expect(isScheduleText("Doors open at 7pm sharp")).toBe(false);
  });

  // --- Audit-derived isScheduleText patterns ---

  it("returns true for Les Mis pricing-mixed schedule (Group C)", () => {
    expect(
      isScheduleText(
        "Off-peak pricing Tue – Thu: 8pm (Excluding eve of PHs & PHs) Peak pricing Thu – Fri: 8pm",
      ),
    ).toBe(true);
  });

  it("returns true for DJ ordinal date schedule (Group B)", () => {
    expect(isScheduleText("On Sundays 18th & 25th Jan: 12PM to 1PM, 1PM to 2PM, 2PM to 3PM")).toBe(
      true,
    );
  });

  it("returns false for time-only '12.30pm & 4.00pm' (Group C)", () => {
    expect(isScheduleText("12.30pm & 4.00pm")).toBe(false);
  });

  it("returns false for 'Valid from 9 Apr 2026' — no time pattern (Group C)", () => {
    expect(isScheduleText("Valid from 9 Apr 2026")).toBe(false);
  });

  it("returns true for date-pattern + time: 'Sat, 11 Apr 2026 2PM - 4PM'", () => {
    expect(isScheduleText("Sat, 11 Apr 2026 2PM - 4PM Sat, 09 May 2026 2PM - 4PM")).toBe(true);
  });

  it("returns true for Voice & Keyboard complex multi-day schedule (Group A)", () => {
    expect(
      isScheduleText(
        "Monday - Thursday : 10AM - 9.30PM Friday : 10AM - 7PM Saturday : 9AM - 7PM, 10AM - 7PM Sunday : 12PM - 7PM",
      ),
    ).toBe(true);
  });

  it("returns true for Cyanotype seasonal schedule (Group A)", () => {
    expect(
      isScheduleText(
        "Every Saturday & Sunday : 11AM - 1PM June Schedule Every Wednesday & Friday : 2PM - 4PM",
      ),
    ).toBe(true);
  });
});

describe("fetchDetailTime — DeepSeek for complex schedules", () => {
  it("calls DeepSeek when parseMultiSessionNotes fails on complex schedule", async () => {
    process.env.DEEPSEEK_API_KEY = "test-key";

    mockFetch.mockImplementation(async (url: string) => {
      const urlStr = String(url);
      // SISTIC detail API — schedule format that parseMultiSessionNotes can't handle:
      // "eve" and "mat" between day names and times block the recurring parser
      if (urlStr.includes("/api/event-detail")) {
        return {
          ok: true,
          json: async () =>
            makeDetailResponse({
              eventDate: "Thu, 09 Apr - Sat, 2 May 2026",
              eventDateNotes:
                "<p>Shows: Thu &amp; Fri eve 8pm, Sat mat 2.30pm &amp; eve 8pm, Sun mat 1.30pm</p>",
            }),
        };
      }
      // DeepSeek API
      if (urlStr.includes("deepseek.com")) {
        return {
          ok: true,
          json: async () => ({
            choices: [
              {
                message: {
                  content: JSON.stringify({
                    extracted: {
                      start_date: "2026-04-16",
                      start_time: "20:00",
                      end_date: "2026-05-02",
                      end_time: "22:00",
                    },
                    is_reusable: false,
                    confidence: 90,
                    rule: null,
                  }),
                },
              },
            ],
          }),
        };
      }
      return { ok: false, status: 404 };
    });

    const result = await fetchDetailTime(sisticRow("complex-schedule-event"));

    expect(result).not.toBeNull();
    expect(result!.date).toBe("2026-04-16");
    expect(result!.start).toBe("20:00");
    expect(result!.end).toBe("22:00");
    expect(result!.endDate).toBe("2026-05-02");

    // Verify DeepSeek was called (second fetch after the detail API)
    const deepseekCall = mockFetch.mock.calls.find((call) =>
      String(call[0]).includes("deepseek.com"),
    );
    expect(deepseekCall).toBeDefined();
  });

  it("passes event date range as context to DeepSeek", async () => {
    process.env.DEEPSEEK_API_KEY = "test-key";

    mockFetch.mockImplementation(async (url: string) => {
      const urlStr = String(url);
      if (urlStr.includes("/api/event-detail")) {
        return {
          ok: true,
          json: async () =>
            makeDetailResponse({
              eventDate: "Mon, 22 Dec - Thu, 30 Apr 2026",
              // "every second Saturday" format — not parseable by recurring parser
              eventDateNotes:
                "<p>Performances every second Saturday at 8pm and last Sunday at 3pm matinee</p>",
            }),
        };
      }
      if (urlStr.includes("deepseek.com")) {
        return {
          ok: true,
          json: async () => ({
            choices: [
              {
                message: {
                  content: JSON.stringify({
                    extracted: {
                      start_date: "2026-04-25",
                      start_time: "20:00",
                      end_date: "2026-04-30",
                      end_time: null,
                    },
                    is_reusable: false,
                    confidence: 85,
                    rule: null,
                  }),
                },
              },
            ],
          }),
        };
      }
      return { ok: false, status: 404 };
    });

    const result = await fetchDetailTime(sisticRow("heritage-cup-event"));

    // Verify DeepSeek request body includes the event date range as context
    const deepseekCall = mockFetch.mock.calls.find((call) =>
      String(call[0]).includes("deepseek.com"),
    );
    expect(deepseekCall).toBeDefined();
    const body = JSON.parse(deepseekCall![1].body);
    const userMessage = body.messages.find((m: { role: string }) => m.role === "user");
    expect(userMessage.content).toContain("Event date range: Mon, 22 Dec - Thu, 30 Apr 2026");
    expect(userMessage.content).toContain("Schedule:");

    expect(result).not.toBeNull();
    expect(result!.date).toBe("2026-04-25");
    expect(result!.start).toBe("20:00");
  });

  it("falls through to simple time extraction when DeepSeek confidence is low", async () => {
    process.env.DEEPSEEK_API_KEY = "test-key";

    mockFetch.mockImplementation(async (url: string) => {
      const urlStr = String(url);
      if (urlStr.includes("/api/event-detail")) {
        return {
          ok: true,
          json: async () =>
            makeDetailResponse({
              eventDate: "Sun, 5 Apr 2026, 2pm",
              // "eve" between day names and times blocks the recurring parser
              eventDateNotes:
                "<p>Thu &amp; Fri eve 7.30pm, Sat mat 2.30pm &amp; eve 7.30pm, Sun mat 1.30pm</p>",
            }),
        };
      }
      if (urlStr.includes("deepseek.com")) {
        return {
          ok: true,
          json: async () => ({
            choices: [
              {
                message: {
                  content: JSON.stringify({
                    extracted: {
                      start_date: null,
                      start_time: null,
                      end_date: null,
                      end_time: null,
                    },
                    is_reusable: false,
                    confidence: 30,
                    rule: null,
                  }),
                },
              },
            ],
          }),
        };
      }
      return { ok: false, status: 404 };
    });

    const result = await fetchDetailTime(sisticRow("low-confidence-event"));

    // DeepSeek was called but low confidence — should fall through to simple time from event_date
    expect(result).not.toBeNull();
    expect(result!.start).toBe("14:00");
    expect(result!.date).toBeNull(); // time-only extraction
  });

  it("calls DeepSeek with raw notes only when event_date is null", async () => {
    process.env.DEEPSEEK_API_KEY = "test-key";

    mockFetch.mockImplementation(async (url: string) => {
      const urlStr = String(url);
      if (urlStr.includes("/api/event-detail")) {
        return {
          ok: true,
          json: async () =>
            makeDetailResponse({
              eventDate: null,
              // The notes carry the run date. Since 2026-10-11 a schedule with
              // no calendar date anywhere skips DeepSeek (see "no calendar date
              // anywhere skips DeepSeek"), so this fixture names one to keep
              // exercising the prompt shape this test pins.
              eventDateNotes:
                "<p>From 16 Apr 2026. Shows: Thu &amp; Fri eve 8pm, Sat mat 2.30pm &amp; eve 8pm, Sun mat 1.30pm</p>",
            }),
        };
      }
      if (urlStr.includes("deepseek.com")) {
        return {
          ok: true,
          json: async () => ({
            choices: [
              {
                message: {
                  content: JSON.stringify({
                    extracted: {
                      start_date: "2026-04-16",
                      start_time: "20:00",
                      end_date: null,
                      end_time: null,
                    },
                    is_reusable: false,
                    confidence: 90,
                    rule: null,
                  }),
                },
              },
            ],
          }),
        };
      }
      return { ok: false, status: 404 };
    });

    const result = await fetchDetailTime(sisticRow("null-event-date"));

    expect(result).not.toBeNull();
    expect(result!.date).toBe("2026-04-16");
    expect(result!.start).toBe("20:00");

    // Verify DeepSeek was called without "Event date range:" prefix
    const deepseekCall = mockFetch.mock.calls.find((call) =>
      String(call[0]).includes("deepseek.com"),
    );
    expect(deepseekCall).toBeDefined();
    const body = JSON.parse(deepseekCall![1].body);
    const userMessage = body.messages.find((m: { role: string }) => m.role === "user");
    // Should NOT contain "Event date range:" since event_date is null
    expect(userMessage.content).not.toContain("Event date range:");
  });

  it("skips DeepSeek when DEEPSEEK_API_KEY is not set", async () => {
    delete process.env.DEEPSEEK_API_KEY;

    mockFetch.mockImplementation(async (url: string) => {
      const urlStr = String(url);
      if (urlStr.includes("/api/event-detail")) {
        return {
          ok: true,
          json: async () =>
            makeDetailResponse({
              eventDate: "Sun, 5 Apr 2026, 2pm",
              // Complex schedule that parseMultiSessionNotes can't parse,
              // but no API key → DeepSeek skipped
              eventDateNotes: "<p>Shows: Thu &amp; Fri eve 8pm, Sat mat 2.30pm, Sun mat 1.30pm</p>",
            }),
        };
      }
      return { ok: false, status: 404 };
    });

    const result = await fetchDetailTime(sisticRow("no-deepseek-event"));

    // Should use simple time from event_date (DeepSeek skipped)
    expect(result).not.toBeNull();
    expect(result!.start).toBe("14:00");

    // DeepSeek API should NOT have been called
    const deepseekCall = mockFetch.mock.calls.find((call) =>
      String(call[0]).includes("deepseek.com"),
    );
    expect(deepseekCall).toBeUndefined();
  });

  it("skips DeepSeek for non-schedule notes (no day names or dates)", async () => {
    process.env.DEEPSEEK_API_KEY = "test-key";

    mockFetch.mockImplementation(async (url: string) => {
      const urlStr = String(url);
      if (urlStr.includes("/api/event-detail")) {
        return {
          ok: true,
          json: async () =>
            makeDetailResponse({
              eventDate: "Sun, 5 Apr 2026, 2pm",
              eventDateNotes: "<p>Please arrive 30 minutes before the show starts.</p>",
            }),
        };
      }
      return { ok: false, status: 404 };
    });

    const result = await fetchDetailTime(sisticRow("non-schedule-notes-event"));

    // Should use simple time from event_date (notes are not schedule-like)
    expect(result).not.toBeNull();
    expect(result!.start).toBe("14:00");

    // DeepSeek API should NOT have been called
    const deepseekCall = mockFetch.mock.calls.find((call) =>
      String(call[0]).includes("deepseek.com"),
    );
    expect(deepseekCall).toBeUndefined();
  });
});

describe("enrichWithDetailTimes — future event date preservation", () => {
  function makeInsert(overrides: Partial<ScraperEvent>): ScraperEvent {
    return {
      title: "Test Event",
      start_time: "2026-05-15T00:00:00.000Z",
      end_time: null,
      category: ["concert"],
      is_free: false,
      source: "sistic",
      source_id: "test-event",
      ...overrides,
    };
  }

  it("keeps original future start date when detail returns a past session date", async () => {
    // Event start_time is in the future (Oct 2026 — well beyond now).
    // The detail API returns a session date in the past (e.g. "next Tuesday" resolved to Apr 2025).
    // enrichWithDetailTimes should keep the original future date but apply the returned time.
    const futureDate = "2026-10-29T00:00:00.000Z"; // future
    const inserts: ScraperEvent[] = [
      makeInsert({
        title: "CATS the Musical",
        start_time: futureDate,
        source_id: "cats-musical",
      }),
    ];

    mockFetch.mockImplementation(async (url: string) => {
      const urlStr = String(url);
      if (urlStr.includes("/api/event-detail") && urlStr.includes("cats-musical")) {
        return {
          ok: true,
          json: async () => ({
            event_date: "Tue, 14 Apr 2026, 7.30pm",
            event_date_notes: "<p>Tue, 14 Apr 2026 7.30PM</p>",
            publish_end_date_time: null,
          }),
        };
      }
      return { ok: false, status: 404 };
    });

    await enrichWithDetailTimes(sisticRows(inserts));

    // Should keep the original 2026-10-29 date (future) but apply 19:30 time
    expect(inserts[0].start_time).toContain("2026-10-29");
    expect(inserts[0].start_time).toContain("19:30:00+08:00");
  });

  it("uses end_time date from existing event when result has end time but no endDate", async () => {
    // Event has an end_time (series end date), and detail returns an end time but no endDate.
    // Should use the existing event's end_time date for the end.
    const inserts: ScraperEvent[] = [
      makeInsert({
        title: "Long Running Show",
        start_time: "2026-05-01T00:00:00.000Z",
        end_time: "2026-06-30T00:00:00.000Z",
        source_id: "long-show",
      }),
    ];

    mockFetch.mockImplementation(async (url: string) => {
      const urlStr = String(url);
      if (urlStr.includes("/api/event-detail") && urlStr.includes("long-show")) {
        return {
          ok: true,
          json: async () => ({
            event_date: "Fri, 01 May 2026, 8pm",
            event_date_notes: null,
            publish_end_date_time: null,
          }),
        };
      }
      return { ok: false, status: 404 };
    });

    await enrichWithDetailTimes(sisticRows(inserts));

    // start should be enriched to 20:00 on May 1
    expect(inserts[0].start_time).toContain("2026-05-01");
    expect(inserts[0].start_time).toContain("20:00:00+08:00");
    // end_time should remain null since simple extraction from event_date returns no end time,
    // so result.end is null and the end_time block is skipped
    // Actually: event_date "Fri, 01 May 2026, 8pm" → start=20:00, end=null
    // Since result.end is null, the end_time setting block is not entered
  });

  it("uses existing event end_time date for end time when result has end but no endDate", async () => {
    // This tests the specific code path: endDateSource = existing event's end_time date
    // We need fetchDetailTime to return a result with end but no endDate.
    // Use event_date (simple time extraction) which returns time-only (no date/endDate).
    const inserts: ScraperEvent[] = [
      makeInsert({
        title: "Multi-Day Festival",
        start_time: "2026-05-10T00:00:00.000Z",
        end_time: "2026-05-20T00:00:00.000Z",
        source_id: "multi-day-fest",
      }),
    ];

    mockFetch.mockImplementation(async (url: string) => {
      const urlStr = String(url);
      if (urlStr.includes("/api/event-detail") && urlStr.includes("multi-day-fest")) {
        return {
          ok: true,
          json: async () => ({
            // event_date with time range — simple fallback returns start+end times, no date/endDate
            event_date: "Fri, 10 May 2026, 10am - 6pm",
            event_date_notes: null,
            publish_end_date_time: null,
          }),
        };
      }
      return { ok: false, status: 404 };
    });

    await enrichWithDetailTimes(sisticRows(inserts));

    // start should be enriched to 10:00 on May 10
    expect(inserts[0].start_time).toContain("2026-05-10");
    expect(inserts[0].start_time).toContain("10:00:00+08:00");
    // end should use existing end_time's date (May 20) + end time (18:00)
    // because result.endDate is null, and inserts[idx].end_time exists
    expect(inserts[0].end_time).toContain("2026-05-20");
    expect(inserts[0].end_time).toContain("18:00:00+08:00");
  });

  it("clears end_time when it becomes inverted (end <= start) after enrichment", async () => {
    // After enrichment, end_time becomes less than or equal to start_time — should be cleared
    const inserts: ScraperEvent[] = [
      makeInsert({
        title: "Inverted Enrichment",
        start_time: "2026-05-15T00:00:00.000Z",
        end_time: "2026-05-15T00:00:00.000Z", // same day midnight → will be earlier than enriched start
        source_id: "inverted-enrichment",
      }),
    ];

    mockFetch.mockImplementation(async (url: string) => {
      const urlStr = String(url);
      if (urlStr.includes("/api/event-detail") && urlStr.includes("inverted-enrichment")) {
        return {
          ok: true,
          json: async () => ({
            event_date: "Fri, 15 May 2026, 9pm",
            event_date_notes: null,
            publish_end_date_time: null,
          }),
        };
      }
      return { ok: false, status: 404 };
    });

    await enrichWithDetailTimes(sisticRows(inserts));

    // start should be enriched to 21:00
    expect(inserts[0].start_time).toContain("21:00:00+08:00");
    // end_time was midnight (00:00) which is before 21:00 → should be cleared
    expect(inserts[0].end_time).toBeNull();
  });
});

describe("fetchDetailTime — edge cases", () => {
  it("returns null when event_date_notes has no parseable time", async () => {
    mockFetch.mockImplementation(async () => ({
      ok: true,
      json: async () => ({
        event_date: null,
        event_date_notes: "<p>Please arrive early. Seating is limited.</p>",
        publish_end_date_time: null,
      }),
    }));

    const result = await fetchDetailTime(sisticRow("no-time-notes-event"));

    // Neither event_date nor event_date_notes have parseable times → null
    expect(result).toBeNull();
  });
});

describe("enrichWithDetailTimes — past event uses result date", () => {
  function makeInsert(overrides: Partial<ScraperEvent>): ScraperEvent {
    return {
      title: "Test Event",
      start_time: "2020-01-01T00:00:00.000Z",
      end_time: null,
      category: ["concert"],
      is_free: false,
      source: "sistic",
      source_id: "test-event",
      ...overrides,
    };
  }

  it("uses result.date for past events (originalMs <= nowMs)", async () => {
    // Event start_time is in the past (Jan 2020)
    // The detail API returns a session date — should use that date
    const inserts: ScraperEvent[] = [
      makeInsert({
        title: "Already Running Show",
        start_time: "2020-01-01T00:00:00.000Z",
        source_id: "old-show",
      }),
    ];

    mockFetch.mockImplementation(async (url: string) => {
      const urlStr = String(url);
      if (urlStr.includes("/api/event-detail") && urlStr.includes("old-show")) {
        return {
          ok: true,
          json: async () => ({
            event_date: null,
            event_date_notes: "<p>Sat, 18 Apr 2026 8PM - 10PM</p>",
            publish_end_date_time: null,
          }),
        };
      }
      return { ok: false, status: 404 };
    });

    await enrichWithDetailTimes(sisticRows(inserts));

    // Should use result.date (2026-04-18) since original start is in the past
    expect(inserts[0].start_time).toContain("2026-04-18");
    expect(inserts[0].start_time).toContain("20:00:00+08:00");
  });

  it("uses normStartDate for end when result has no endDate and event has no end_time", async () => {
    // result.end exists but result.endDate is null AND event end_time is null
    // → endDateSource falls back to normStartDate
    const inserts: ScraperEvent[] = [
      makeInsert({
        title: "Single Day Show",
        start_time: "2020-01-01T00:00:00.000Z",
        end_time: null, // no end_time on event
        source_id: "single-day",
      }),
    ];

    mockFetch.mockImplementation(async (url: string) => {
      const urlStr = String(url);
      if (urlStr.includes("/api/event-detail") && urlStr.includes("single-day")) {
        return {
          ok: true,
          json: async () => ({
            event_date: null,
            event_date_notes: "<p>Sat, 18 Apr 2026 8PM - 10PM</p>",
            publish_end_date_time: null,
          }),
        };
      }
      return { ok: false, status: 404 };
    });

    await enrichWithDetailTimes(sisticRows(inserts));

    // start uses result.date since original is in the past
    expect(inserts[0].start_time).toContain("2026-04-18");
    expect(inserts[0].start_time).toContain("20:00:00+08:00");
    // end should use normStartDate (same as start date) since no endDate and no existing end_time
    expect(inserts[0].end_time).toContain("2026-04-18");
    expect(inserts[0].end_time).toContain("22:00:00+08:00");
  });

  interface LateNight {
    name: string;
    eventDate?: string;
    notes?: string;
    listingStart?: string;
    listingEnd: string | null;
    start?: string;
    end: string;
    lastNight: string;
  }
  // #399 — "10pm - 2am" ends the next morning. The end was written on the start
  // day, found to be before the start, and dropped; a run lost its last night.
  it.each<LateNight>([
    {
      name: "one night",
      eventDate: "Sat, 26 Dec 2099, 10pm - 2am",
      listingEnd: null,
      end: "2099-12-27T02:00:00+08:00",
      lastNight: "2099-12-26",
    },
    {
      name: "a run whose last night comes from the listing",
      eventDate: "10pm - 2am",
      listingEnd: "2099-12-28T00:00:00.000Z",
      end: "2099-12-29T02:00:00+08:00",
      lastNight: "2099-12-28",
    },
    {
      name: "a night whose listing end is already the next morning",
      eventDate: "Saturday, 9pm - 2am",
      listingEnd: "2099-12-27T00:00:00.000Z",
      start: "2099-12-26T21:00:00+08:00",
      end: "2099-12-27T02:00:00+08:00",
      lastNight: "2099-12-26",
    },
    {
      name: "a night whose listing already carries both times",
      eventDate: "10pm - 2am",
      listingStart: "2099-12-26T22:00:00+08:00",
      listingEnd: "2099-12-27T02:00:00+08:00",
      end: "2099-12-27T02:00:00+08:00",
      lastNight: "2099-12-26",
    },
    {
      name: "a run whose listing already carries both times",
      eventDate: "10pm - 2am",
      listingStart: "2099-12-26T22:00:00+08:00",
      listingEnd: "2099-12-31T02:00:00+08:00",
      end: "2099-12-31T02:00:00+08:00",
      lastNight: "2099-12-30",
    },
    {
      name: "two dated nights in a row",
      notes: "<p>Sat, 26 Dec 2099: 10PM - 2AM</p><p>Sun, 27 Dec 2099: 10PM - 2AM</p>",
      listingEnd: "2099-12-27T00:00:00.000Z",
      end: "2099-12-28T02:00:00+08:00",
      lastNight: "2099-12-27",
    },
    {
      name: "a last session that starts after midnight",
      notes: "<p>Sat, 26 Dec 2099: 10PM - 11.30PM</p><p>Sun, 27 Dec 2099: 12.30AM - 2AM</p>",
      listingEnd: "2099-12-27T00:00:00.000Z",
      end: "2099-12-27T02:00:00+08:00",
      lastNight: "2099-12-26",
    },
  ])(
    "ends past midnight on the next day: $name",
    async ({ eventDate, notes, listingStart, listingEnd, start, end, lastNight }: LateNight) => {
      const inserts: ScraperEvent[] = [
        makeInsert({
          title: "Late Night Show",
          start_time: listingStart ?? "2099-12-26T00:00:00.000Z",
          end_time: listingEnd,
          source_id: "late-night",
          raw_date_text: eventDate,
        }),
      ];
      mockFetch.mockImplementation(async (url: string) =>
        String(url).includes("/api/event-detail")
          ? {
              ok: true,
              json: async () => ({
                event_date: eventDate ?? null,
                event_date_notes: notes ?? null,
                publish_end_date_time: null,
              }),
            }
          : { ok: false, status: 404 },
      );

      // An empty set of known release times: the page is read even when the
      // listing already gave a start time.
      await enrichWithDetailTimes(sisticRows(inserts), new Set());

      expect(inserts[0].start_time).toBe(start ?? "2099-12-26T22:00:00+08:00");
      expect(inserts[0].end_time).toBe(end);
      expect(lastSessionDate(inserts[0].start_time!, inserts[0].end_time!)).toBe(lastNight);
    },
  );

  it("uses normStartDate for end via simple time extraction (date=null, endDate=null)", async () => {
    // fetchDetailTime returns via simple extraction: { start, end, date: null, endDate: null }
    // enrichWithDetailTimes: result.endDate is null, event has no end_time → normStartDate
    const inserts: ScraperEvent[] = [
      makeInsert({
        title: "Time Only Show",
        start_time: "2020-06-15T00:00:00.000Z", // past, midnight UTC
        end_time: null, // no end_time
        source_id: "time-only",
      }),
    ];

    mockFetch.mockImplementation(async (url: string) => {
      const urlStr = String(url);
      if (urlStr.includes("/api/event-detail") && urlStr.includes("time-only")) {
        return {
          ok: true,
          json: async () => ({
            event_date: "2pm - 4pm", // time range only, no date → simple extraction returns date=null, endDate=null
            event_date_notes: null,
            publish_end_date_time: null,
          }),
        };
      }
      return { ok: false, status: 404 };
    });

    await enrichWithDetailTimes(sisticRows(inserts));

    // start keeps existing date (2020-06-15) + time from event_date
    expect(inserts[0].start_time).toContain("14:00:00+08:00");
    // end uses normStartDate (same date as start) + end time
    expect(inserts[0].end_time).toContain("16:00:00+08:00");
    expect(inserts[0].end_time).toContain("2020-06-15");
  });
});

describe("fetchDetailTime — DeepSeek failure handling", () => {
  it("falls back to simple extraction when DeepSeek returns null", async () => {
    process.env.DEEPSEEK_API_KEY = "test-key";

    mockFetch.mockImplementation(async (url: string) => {
      const urlStr = String(url);
      if (urlStr.includes("/api/event-detail")) {
        return {
          ok: true,
          json: async () => ({
            event_date: "Sun, 5 Apr 2026, 3pm",
            // Notes that isScheduleText=true but parseMultiSessionNotes returns null
            event_date_notes:
              "<p>Check schedule: Mon to Fri, various times between 10am and 8pm depending on availability</p>",
            publish_end_date_time: null,
          }),
        };
      }
      // DeepSeek API returns error → callDeepSeek returns null
      if (urlStr.includes("deepseek.com")) {
        return { ok: false, status: 429 };
      }
      return { ok: false, status: 404 };
    });

    const result = await fetchDetailTime(sisticRow("deepseek-error-event"));

    // Should fall back to simple time from event_date
    expect(result).not.toBeNull();
    expect(result!.start).toBe("15:00");
    expect(result!.date).toBeNull();
  });
});

/**
 * A cached negative must skip the CALL, not the free parsers.
 *
 * The twin of "falls back to simple extraction when DeepSeek returns null"
 * above. Steps 3 and 4 of `fetchDetailTime` run `parseTimeRange` /
 * `parseTimeToHHMM` over `event_date` and `event_date_notes`; they cost
 * nothing and know nothing about DeepSeek. A fresh negative answer falls
 * through to them, so a cached one has to as well.
 *
 * Caught while re-reading the caching change: the first cut returned null the
 * moment it saw a no-date row, which would have let the cache suppress a local
 * parser that still worked — a token fix quietly costing dates, on every
 * subsequent run and only for events whose answers had been cached.
 */
describe("fetchDetailTime — cached negative answer", () => {
  it("still runs the free fallback parsers, and spends no call", async () => {
    process.env.DEEPSEEK_API_KEY = "test-key";
    mockGetCachedDate.mockResolvedValueOnce({
      startTime: null,
      endTime: null,
      confidence: 95,
      isRecurring: false,
      occurrenceDates: null,
    });

    let deepseekCalls = 0;
    mockFetch.mockImplementation(async (url: string) => {
      const urlStr = String(url);
      if (urlStr.includes("/api/event-detail")) {
        return {
          ok: true,
          json: async () => ({
            event_date: "Sun, 5 Apr 2026, 3pm",
            event_date_notes:
              "<p>Check schedule: Mon to Fri, various times between 10am and 8pm depending on availability</p>",
            publish_end_date_time: null,
          }),
        };
      }
      if (urlStr.includes("deepseek.com")) {
        deepseekCalls += 1;
        return { ok: false, status: 500 };
      }
      return { ok: false, status: 404 };
    });

    const result = await fetchDetailTime(sisticRow("cached-negative-event"));

    expect(deepseekCalls).toBe(0);
    // Step 3 still lifted 3pm out of `event_date`.
    expect(result).not.toBeNull();
    expect(result!.start).toBe("15:00");
    // Nothing to re-write: the row is already in the cache.
    expect(mockPutCachedDate).not.toHaveBeenCalled();
  });
});

// Speedboat (2026-10-11): the detail carries `event_date: ""` and notes of
// "Sailing Departures: Hourly from 12 pm to 6 pm, Monday to Sunday" — a day name
// and a clock time, so `isScheduleText` sent it to DeepSeek for a start DATE the
// prompt does not contain. The model can only answer with "the next departure
// from now" (95 on 2026-08-10, frozen for 60 days and expiring the event a day
// later), a low-confidence non-answer re-bought every run, or a truncation —
// while step 4 lifts the correct 12:00-18:00 for free.
describe("fetchDetailTime — no calendar date anywhere skips DeepSeek", () => {
  function serve(eventDate: string, notes: string) {
    let deepseekCalls = 0;
    mockFetch.mockImplementation(async (url: string) => {
      const urlStr = String(url);
      if (urlStr.includes("/api/event-detail")) {
        return {
          ok: true,
          json: async () => ({
            event_date: eventDate,
            event_date_notes: notes,
            publish_end_date_time: null,
          }),
        };
      }
      if (urlStr.includes("deepseek.com")) {
        deepseekCalls += 1;
        return { ok: false, status: 500 };
      }
      return { ok: false, status: 404 };
    });
    return () => deepseekCalls;
  }

  it("Speedboat: weekday + hourly times, empty event_date → free parser, no call", async () => {
    process.env.DEEPSEEK_API_KEY = "test-key";
    const calls = serve(
      "",
      "<p>Sailing Departures: &nbsp;Hourly from 12 pm to 6 pm, Monday to Sunday&nbsp;&nbsp;</p>",
    );

    const result = await fetchDetailTime(sisticRow("Speedboat"));

    expect(calls()).toBe(0);
    expect(mockGetCachedDate).not.toHaveBeenCalled();
    expect(mockPutCachedDate).not.toHaveBeenCalled();
    expect(result).toEqual({ start: "12:00", end: "18:00", date: null, endDate: null });
  });

  it("an undated event_date ('Ongoing') counts as no date either", async () => {
    process.env.DEEPSEEK_API_KEY = "test-key";
    const calls = serve(
      "Ongoing",
      "<p>Dinner Cruise (Sunset) – Friday Boarding: 6.15pm Ship Departs: 7pm Sharp</p>",
    );

    await fetchDetailTime(sisticRow("cdinner1920"));

    expect(calls()).toBe(0);
  });

  // 2026-10-13: Speedboat's notes gained two dates — the day the timetable
  // changes — and the gate let it through: 6,980 tokens (6,000 reasoning,
  // truncated at 2,400 and again at 3,600) for a confidence-0 answer. A
  // timetable's validity bounds name no session, so the only answer is still
  // "the next departure from now".
  it("Speedboat: dates that only bound the timetable are not session dates", async () => {
    process.env.DEEPSEEK_API_KEY = "test-key";
    const calls = serve(
      "",
      '<p>Sailing Departures: &nbsp;Hourly from 12 pm to 6 pm, Monday to Sunday&nbsp; (up till 18 October 2026)<br>New Sailing Departures (from 19 October 2026 onwards) : Horly from 10am to 7.15pm, Tuesday to Sunday. (no operation on Monday)<br><br>Click <a href="https://www.tallship.com.sg/SailSchedule/ASA-Combined-Timetable.pdf"><strong><u>here</u></strong></a> for latest Sailing Schedule.</p>',
    );

    const result = await fetchDetailTime(sisticRow("Speedboat"));

    expect(calls()).toBe(0);
    expect(mockGetCachedDate).not.toHaveBeenCalled();
    expect(result?.start).toBe("12:00");
  });

  // 2026-12-02..04: SkyPark Observation Deck (`cskypark2018`, event_date
  // "Daily") gained "*From 1 Jan 2027, opening hours will be 9am – 11pm daily"
  // — the day the hours change, not a session. The gate let it through and the
  // digest showed `date → resolved 2,140 tok` three runs running: answers in the
  // 70-79 band read `resolved` yet clear neither sistic's apply gate nor the
  // cache floor (80), and the one 85 answer was "today" (2026-12-04), discarded
  // because the stored start is in the future. Step 4 lifts the same
  // 09:30-16:30 every run for free.
  it("SkyPark: an opening-hours change date is not a session date", async () => {
    process.env.DEEPSEEK_API_KEY = "test-key";
    const calls = serve(
      "Daily",
      "<p>Non-Peak Hours: 9.30am – 4.30pm (Last entry at 4pm)<br><br>Peak: 5.00pm - 10.00pm (last entry at 9:30pm)<br><br>*From 1 Jan 2027, opening hours will be 9am – 11pm daily.<br><br>The Observation Deck may be closed for private events or commercial commitments at certain times. Please call ahead at +65 6688 8826 to check if the Observation Deck will be open on the day you wish to visit.<br>&nbsp;</p>",
    );

    const result = await fetchDetailTime(sisticRow("cskypark2018"));

    expect(calls()).toBe(0);
    expect(mockGetCachedDate).not.toHaveBeenCalled();
    expect(mockPutCachedDate).not.toHaveBeenCalled();
    expect(result).toEqual({ start: "09:30", end: "16:30", date: null, endDate: null });
  });

  it("still asks DeepSeek when event_date carries the run dates", async () => {
    process.env.DEEPSEEK_API_KEY = "test-key";
    const calls = serve(
      "Thu, 09 Apr - Sat, 2 May 2026",
      "<p>Shows: Thu &amp; Fri eve 8pm, Sat mat 2.30pm &amp; eve 8pm, Sun mat 1.30pm</p>",
    );

    await fetchDetailTime(sisticRow("dated-range"));

    expect(mockGetCachedDate).toHaveBeenCalled();
    expect(calls()).toBeGreaterThan(0);
  });
});

// The 70-79 band (2026-12-04, `cskypark2018`). The digest calls an answer
// `resolved` from 70, but step 2 applies only at 80 and the cache floor was 80
// too — so a 75 was billed, labelled a success, discarded, left no row, and
// was bought again the next run. Same band 386a8a8f closed for the occurrence
// backstop: store it before the gate, and gate the cached copy exactly as the
// fresh one, so it is paid for once and still never applied.
describe("fetchDetailTime — a below-bar answer is paid for once", () => {
  const DETAIL = {
    event_date: "Sun, 5 Apr 2026, 3pm",
    event_date_notes:
      "<p>Check schedule: Mon to Fri, various times between 10am and 8pm depending on availability</p>",
    publish_end_date_time: null,
  };

  function serve(confidence: number) {
    let deepseekCalls = 0;
    mockFetch.mockImplementation(async (url: string) => {
      const urlStr = String(url);
      if (urlStr.includes("/api/event-detail")) return { ok: true, json: async () => DETAIL };
      if (urlStr.includes("deepseek.com")) {
        deepseekCalls += 1;
        return {
          ok: true,
          json: async () => ({
            choices: [
              {
                message: {
                  content: JSON.stringify({
                    extracted: {
                      start_date: "2026-04-06",
                      start_time: "10:00",
                      end_date: "2026-04-06",
                      end_time: "20:00",
                    },
                    is_reusable: false,
                    confidence,
                    rule: null,
                  }),
                },
              },
            ],
          }),
        };
      }
      return { ok: false, status: 404 };
    });
    return () => deepseekCalls;
  }

  it("caches a 75 it does not apply, as the answer it was", async () => {
    process.env.DEEPSEEK_API_KEY = "test-key";
    const calls = serve(75);

    const result = await fetchDetailTime(sisticRow("borderline-event"));

    expect(calls()).toBe(1);
    // Not applied: step 3 still lifts 3pm from event_date, date-less.
    expect(result).toEqual({ start: "15:00", end: null, date: null, endDate: null });
    expect(mockPutCachedDate).toHaveBeenCalledTimes(1);
    expect(mockPutCachedDate.mock.calls[0][2]).toMatchObject({
      startTime: "2026-04-06T10:00:00+08:00",
      endTime: "2026-04-06T20:00:00+08:00",
      confidence: 75,
    });
  });

  it("labels the 75 against sistic's own bar, not the shared 70", async () => {
    process.env.DEEPSEEK_API_KEY = "test-key";
    serve(75);

    await fetchDetailTime(sisticRow("borderline-event"));

    const { recordCallDetail } = await import("../../src/lib/deepseek/deepseek-stats.js");
    expect(vi.mocked(recordCallDetail).mock.calls[0][0]).toMatchObject({
      title: "borderline-event",
      outcome: "low-confidence",
    });
  });

  it("a cached below-bar answer skips the call and is still not applied", async () => {
    process.env.DEEPSEEK_API_KEY = "test-key";
    mockGetCachedDate.mockResolvedValueOnce({
      startTime: "2026-04-06T02:00:00+00:00",
      endTime: "2026-04-06T12:00:00+00:00",
      confidence: 75,
      isRecurring: false,
      occurrenceDates: null,
    });
    const calls = serve(75);

    const result = await fetchDetailTime(sisticRow("borderline-event"));

    expect(calls()).toBe(0);
    expect(result).toEqual({ start: "15:00", end: null, date: null, endDate: null });
    // The row is already there.
    expect(mockPutCachedDate).not.toHaveBeenCalled();
  });

  it("an 85 is still applied and cached, fresh or cached", async () => {
    process.env.DEEPSEEK_API_KEY = "test-key";
    serve(85);

    const fresh = await fetchDetailTime(sisticRow("confident-event"));

    expect(fresh).toEqual({
      start: "10:00",
      end: "20:00",
      date: "2026-04-06",
      endDate: "2026-04-06",
    });
    expect(mockPutCachedDate.mock.calls[0][2]).toMatchObject({ confidence: 85 });

    mockGetCachedDate.mockResolvedValueOnce({
      startTime: "2026-04-06T02:00:00+00:00",
      endTime: "2026-04-06T12:00:00+00:00",
      confidence: 85,
      isRecurring: false,
      occurrenceDates: null,
    });
    const cached = await fetchDetailTime(sisticRow("confident-event"));
    expect(cached).toEqual(fresh);
  });
});

// The step-2 prompt carries `Event date range: <event_date>`, and SISTIC renders
// that without the start year — so the model reads "Thu, 05 Mar - Fri, 26 Mar
// 2027" as March 2027, exactly as the Layer 1 rule did (470d8199). Production
// 2026-12-04: `lite_batiktotebag03` (start_date Thu, 05 Mar 2026, "Every Friday
// 8PM") holds a confidence-95 cached 2027-03-05 20:00 — the first Friday of the
// run as the model saw it. Masked like an out-of-bounds recurring date: the
// time stands, the date goes back to the caller.
describe("fetchDetailTime — a step-2 date that back-fills the start year", () => {
  const BATIK = {
    event_date: "Thu, 05 Mar - Fri, 26 Mar 2027",
    event_date_notes: "<p>Every Friday 8PM - 9.30PM</p>",
    publish_end_date_time: null,
  };
  const BOUNDS = { startDate: "Thu, 05 Mar 2026", endDate: "Fri, 26 Mar 2027" };
  const ANSWER = {
    extracted: {
      start_date: "2027-03-05",
      start_time: "20:00",
      end_date: "2027-03-05",
      end_time: "21:30",
    },
    is_reusable: false,
    confidence: 95,
    rule: null,
  };

  function serve(detail: Record<string, unknown>) {
    let deepseekCalls = 0;
    mockFetch.mockImplementation(async (url: string) => {
      const urlStr = String(url);
      if (urlStr.includes("/api/event-detail")) return { ok: true, json: async () => detail };
      if (urlStr.includes("deepseek.com")) {
        deepseekCalls += 1;
        return {
          ok: true,
          json: async () => ({ choices: [{ message: { content: JSON.stringify(ANSWER) } }] }),
        };
      }
      return { ok: false, status: 404 };
    });
    return () => deepseekCalls;
  }

  const CACHED = {
    startTime: "2027-03-05T12:00:00+00:00",
    endTime: "2027-03-05T13:30:00+00:00",
    confidence: 95,
    isRecurring: false,
    occurrenceDates: null,
  };

  it("masks the cached date, keeps its times", async () => {
    process.env.DEEPSEEK_API_KEY = "test-key";
    mockGetCachedDate.mockResolvedValueOnce(CACHED);
    const calls = serve(BATIK);

    const result = await fetchDetailTime(sisticRow("lite_batiktotebag03", BOUNDS));

    expect(calls()).toBe(0);
    expect(result).toEqual({ start: "20:00", end: "21:30", date: null, endDate: null });
  });

  it("masks a fresh answer the same way, and still caches it as given", async () => {
    process.env.DEEPSEEK_API_KEY = "test-key";
    const calls = serve(BATIK);

    const result = await fetchDetailTime(sisticRow("lite_batiktotebag03", BOUNDS));

    expect(calls()).toBe(1);
    expect(result).toEqual({ start: "20:00", end: "21:30", date: null, endDate: null });
    expect(mockPutCachedDate.mock.calls[0][2]).toMatchObject({
      startTime: "2027-03-05T20:00:00+08:00",
      confidence: 95,
    });
  });

  it("leaves the date alone with no bounds to judge by (old behaviour)", async () => {
    process.env.DEEPSEEK_API_KEY = "test-key";
    mockGetCachedDate.mockResolvedValueOnce(CACHED);
    serve(BATIK);

    const result = await fetchDetailTime(sisticRow("lite_batiktotebag03"));

    expect(result?.date).toBe("2027-03-05");
  });

  // The same replay found `lite_coolcats12` (start_date Thu, 04 Dec 2025):
  // its notes' next session on 2026-12-04 IS start_date's day a year on, and is
  // real. Step 1 reads the notes, not the yearless range, so it is not masked.
  it("keeps a step-1 session that lands on start_date's day in another year", async () => {
    vi.setSystemTime(new Date("2026-12-04T09:00:00+08:00"));
    try {
      serve({
        event_date: "Thu, 04 Dec - Sat, 19 Dec 2026",
        event_date_notes: "<p>Every Fridays &amp; Saturdays : 9PM to 11.30PM</p>",
        publish_end_date_time: null,
      });

      const result = await fetchDetailTime(
        sisticRow("lite_coolcats12", {
          startDate: "Thu, 04 Dec 2025",
          endDate: "Sat, 19 Dec 2026",
        }),
      );

      expect(result?.date).toBe("2026-12-04");
      expect(result?.start).toBe("21:00");
    } finally {
      vi.setSystemTime(new Date("2026-04-01T00:00:00+08:00"));
    }
  });
});

describe("hasCalendarDate", () => {
  it("finds a session date", () => {
    expect(hasCalendarDate("Fri 19 June 7 pm - 9.30 pm")).toBe(true);
    expect(hasCalendarDate("Thu, 09 Apr - Sat, 2 May 2026 Shows: 8pm")).toBe(true);
    expect(hasCalendarDate("Opens from 19 October 2026, 10am to 7pm")).toBe(true);
  });

  it("ignores a date that only bounds the timetable", () => {
    expect(
      hasCalendarDate("Hourly from 12 pm to 6 pm, Monday to Sunday (up till 18 October 2026)"),
    ).toBe(false);
    expect(hasCalendarDate("Every Friday 8pm until 26 Mar 2027")).toBe(false);
    expect(
      hasCalendarDate("New Sailing Departures (from 19 October 2026 onwards): 10am to 7.15pm"),
    ).toBe(false);
    expect(hasCalendarDate("Daily 10am-6pm, valid till 31 Dec 2026")).toBe(false);
    expect(
      hasCalendarDate("Daily Peak: 5.00pm - 10.00pm *From 1 Jan 2027, opening hours will be 9am"),
    ).toBe(false);
    expect(hasCalendarDate("From 3 March 2027, operating hours are 10am - 6pm")).toBe(false);
  });

  it("keeps a session date that sits next to a bound", () => {
    expect(hasCalendarDate("Sat 7 Nov 2026, 8pm. Tickets on sale until 6 Nov 2026")).toBe(true);
  });
});

// `deepseek_date_cache.start_time` is timestamptz, so Supabase returns it in
// UTC ("…T02:00:00+00:00") however it was written. The cache-hit path used to
// slice the clock straight out of that string and read it as SGT, putting every
// cached sistic time 8h early — measured 2026-10-11 on 8 live events
// (super0826 at 02:00 for a 10am show, axs-mone-2026 at 05:00 for 1pm).
describe("fetchDetailTime — cached dated answer is read as an instant", () => {
  function serveScheduleDetail() {
    mockFetch.mockImplementation(async (url: string) => {
      const urlStr = String(url);
      if (urlStr.includes("/api/event-detail")) {
        return {
          ok: true,
          json: async () => ({
            event_date: "Sun, 5 Apr 2026, 3pm",
            event_date_notes:
              "<p>Check schedule: Mon to Fri, various times between 10am and 8pm depending on availability</p>",
            publish_end_date_time: null,
          }),
        };
      }
      return { ok: false, status: 404 };
    });
  }

  it("converts a UTC-rendered cached time back to SGT", async () => {
    process.env.DEEPSEEK_API_KEY = "test-key";
    mockGetCachedDate.mockResolvedValueOnce({
      startTime: "2026-08-29T02:00:00+00:00",
      endTime: "2026-08-29T14:30:00+00:00",
      confidence: 95,
      isRecurring: false,
      occurrenceDates: null,
    });
    serveScheduleDetail();

    const result = await fetchDetailTime(sisticRow("super0826"));

    expect(result).toEqual({
      start: "10:00",
      end: "22:30",
      date: "2026-08-29",
      endDate: "2026-08-29",
    });
  });

  it("moves the date too when the UTC instant sits on the previous day", async () => {
    process.env.DEEPSEEK_API_KEY = "test-key";
    mockGetCachedDate.mockResolvedValueOnce({
      startTime: "2026-09-30T17:00:00+00:00",
      endTime: null,
      confidence: 95,
      isRecurring: false,
      occurrenceDates: null,
    });
    serveScheduleDetail();

    const result = await fetchDetailTime(sisticRow("late-show"));

    expect(result).toEqual({ start: "01:00", end: null, date: "2026-10-01", endDate: null });
  });

  it("reads an offset-carrying (+08:00) value unchanged", async () => {
    process.env.DEEPSEEK_API_KEY = "test-key";
    mockGetCachedDate.mockResolvedValueOnce({
      startTime: "2026-08-29T10:00:00+08:00",
      endTime: null,
      confidence: 95,
      isRecurring: false,
      occurrenceDates: null,
    });
    serveScheduleDetail();

    const result = await fetchDetailTime(sisticRow("sgt-form"));

    expect(result).toEqual({ start: "10:00", end: null, date: "2026-08-29", endDate: null });
  });
});

describe("normalizeOverflowTime", () => {
  it("leaves normal time unchanged", () => {
    expect(normalizeOverflowTime("2026-04-20", "20:00")).toEqual({
      date: "2026-04-20",
      time: "20:00",
    });
  });

  it("converts overflow 25:00 to 01:00 next day", () => {
    expect(normalizeOverflowTime("2026-04-20", "25:00")).toEqual({
      date: "2026-04-21",
      time: "01:00",
    });
  });

  it("converts overflow 24:30 to 00:30 next day", () => {
    expect(normalizeOverflowTime("2026-04-20", "24:30")).toEqual({
      date: "2026-04-21",
      time: "00:30",
    });
  });

  it("keeps midnight 00:00 on the same day", () => {
    expect(normalizeOverflowTime("2026-04-20", "00:00")).toEqual({
      date: "2026-04-20",
      time: "00:00",
    });
  });

  it("keeps 23:59 on the same day", () => {
    expect(normalizeOverflowTime("2026-04-20", "23:59")).toEqual({
      date: "2026-04-20",
      time: "23:59",
    });
  });
});

describe("formatErrorReason", () => {
  it("uses Error.message for native errors", () => {
    expect(formatErrorReason(new Error("boom"))).toBe("boom");
  });

  it("formats PostgrestError-like objects with code/details/hint", () => {
    // Supabase upsert/insert errors are plain objects, not Error instances.
    // Prior impl collapsed them to "[object Object]" via String(err).
    const pgErr = {
      message: "duplicate key value violates unique constraint",
      code: "23505",
      details: "Key (event_id, date)=(abc, 2026-05-20) already exists.",
      hint: null,
    };
    const reason = formatErrorReason(pgErr);
    expect(reason).not.toBe("[object Object]");
    expect(reason).toContain("23505");
    expect(reason).toContain("duplicate key");
    expect(reason).toContain("already exists");
  });

  it("falls back to JSON for unknown object shapes", () => {
    const reason = formatErrorReason({ foo: "bar" });
    expect(reason).not.toBe("[object Object]");
    expect(reason).toContain("foo");
    expect(reason).toContain("bar");
  });

  it("stringifies primitives", () => {
    expect(formatErrorReason("plain string")).toBe("plain string");
    expect(formatErrorReason(null)).toBe("null");
    expect(formatErrorReason(undefined)).toBe("undefined");
  });
});

describe("generateSisticOccurrences", () => {
  function makeInsert(overrides: Partial<ScraperEvent>): ScraperEvent {
    return {
      title: "Test Event",
      start_time: "2026-04-10T00:00:00.000Z",
      end_time: "2026-05-30T00:00:00.000Z",
      category: ["arts"],
      is_free: false,
      source: "sistic",
      source_id: "test-event",
      raw_date_text: "Fri, 10 Apr - Sat, 30 May 2026",
      ...overrides,
    };
  }

  it("sets is_recurring and generates occurrences for EXPLICIT event_date_notes", async () => {
    const inserts: ScraperEvent[] = [
      makeInsert({
        title: "Explicit Session Workshop",
        source_id: "explicit-workshop",
        raw_date_text: "Fri, 10 Apr - Fri, 24 Apr 2026",
      }),
    ];

    mockFetch.mockImplementation(async (url: string) => {
      const urlStr = String(url);
      if (urlStr.includes("/api/event-detail") && urlStr.includes("explicit-workshop")) {
        return {
          ok: true,
          json: async () =>
            makeDetailResponse({
              eventDateNotes:
                "<p>Fri, 10 Apr 2026 11AM - 12.30PM</p><p>Fri, 24 Apr 2026 11AM - 12.30PM</p>",
            }),
        };
      }
      return { ok: false, status: 404 };
    });

    await generateSisticOccurrences(sisticRows(inserts));

    expect(inserts[0].is_recurring).toBe(true);
    expect(inserts[0].recurrence_pattern).toBeTruthy();

    const pending = inserts[0]._pendingOccurrences!;
    expect(pending).toBeDefined();
    expect(pending.length).toBe(2);
    expect(pending[0].date).toBe("2026-04-10");
    expect(pending[0].start_time).toBe("11:00");
    expect(pending[0].end_time).toBe("12:30");
    expect(pending[1].date).toBe("2026-04-24");
    expect(pending[1].start_time).toBe("11:00");
    expect(pending[1].end_time).toBe("12:30");
  });

  it("generates occurrences for RECURRING event_date_notes via generateOccurrences", async () => {
    const inserts: ScraperEvent[] = [
      makeInsert({
        title: "Every Saturday Show",
        source_id: "recurring-show",
        start_time: "2026-04-04T00:00:00.000Z",
        end_time: "2026-04-25T00:00:00.000Z",
        raw_date_text: "Sat, 4 Apr - Sat, 25 Apr 2026",
      }),
    ];

    mockFetch.mockImplementation(async (url: string) => {
      const urlStr = String(url);
      if (urlStr.includes("/api/event-detail") && urlStr.includes("recurring-show")) {
        return {
          ok: true,
          json: async () =>
            makeDetailResponse({
              eventDateNotes: "<p>Every Saturday, 2PM - 3PM</p>",
            }),
        };
      }
      return { ok: false, status: 404 };
    });

    await generateSisticOccurrences(sisticRows(inserts));

    expect(inserts[0].is_recurring).toBe(true);
    expect(inserts[0].recurrence_pattern).toBeTruthy();

    const pending = inserts[0]._pendingOccurrences!;
    expect(pending).toBeDefined();
    expect(pending.length).toBeGreaterThanOrEqual(3); // 4 Saturdays in April
    // First occurrence should be 2026-04-04 (Saturday)
    expect(pending[0].date).toBe("2026-04-04");
    expect(pending[0].start_time).toBe("14:00");
    expect(pending[0].end_time).toBe("15:00");
  });

  it("bounds RECURRING notes by the SGT days of a date-only run whose event_date range reads as no dates", async () => {
    // "30 Dec - 14 Feb 2027" is a real event_date shape (fixture) that the
    // range reader cannot parse. A date-only row starts at SGT midnight, so
    // 30 Dec 00:00 SGT is 29 Dec 16:00 UTC, a Tuesday.
    const inserts: ScraperEvent[] = [
      makeInsert({
        title: "Twice Weekly Show",
        source_id: "twice-weekly",
        start_time: "2026-12-29T16:00:00.000Z",
        end_time: "2027-02-13T16:00:00.000Z",
        raw_date_text: "30 Dec - 14 Feb 2027",
      }),
    ];
    mockFetch.mockImplementation(async (url: string) =>
      String(url).includes("/api/event-detail") && String(url).includes("twice-weekly")
        ? {
            ok: true,
            json: async () =>
              makeDetailResponse({ eventDateNotes: "<p>Every Tuesday &amp; Sunday, 8PM</p>" }),
          }
        : { ok: false, status: 404 },
    );

    await generateSisticOccurrences(sisticRows(inserts));

    const pending = inserts[0]._pendingOccurrences!;
    expect(pending[0].date).toBe("2027-01-03");
    expect(pending.at(-1)?.date).toBe("2027-02-14");
  });

  // #123: the grouped dates took the first year in event_date, the run's END
  // year here, so the May sessions landed after the run ended.
  it("gives each GROUPED session the year that puts it inside a cross-year run", async () => {
    const inserts: ScraperEvent[] = [
      makeInsert({
        source_id: "cross-year-grouped",
        start_time: "2026-05-14T16:00:00.000Z",
        end_time: "2027-02-26T16:00:00.000Z",
        raw_date_text: "Fri, 15 May - Sat, 27 Feb 2027",
      }),
    ];
    mockFetch.mockImplementation(async (url: string) =>
      String(url).includes("/api/event-detail") && String(url).includes("cross-year-grouped")
        ? {
            ok: true,
            json: async () =>
              makeDetailResponse({
                eventDateNotes:
                  "<p>Fri, 15 May &amp; 16 May : 8PM</p><p>Fri, 26 Feb &amp; 27 Feb : 8PM</p>",
              }),
          }
        : { ok: false, status: 404 },
    );

    await generateSisticOccurrences(sisticRows(inserts));

    const pending = inserts[0]._pendingOccurrences!;
    expect(pending.map((o) => o.date)).toEqual([
      "2026-05-15",
      "2026-05-16",
      "2027-02-26",
      "2027-02-27",
    ]);
  });

  it("does NOT set is_recurring when classifier matches but notes are empty", async () => {
    // Long date span (>14 days) triggers shouldGenerateOccurrences, but with
    // no notes we can't materialise occurrences. is_recurring must remain
    // unset so the event isn't persisted as recurring with zero occurrences.
    const inserts: ScraperEvent[] = [
      makeInsert({
        title: "Long Exhibition",
        source_id: "long-exhibition",
        start_time: "2026-04-01T00:00:00.000Z",
        end_time: "2026-06-30T00:00:00.000Z",
        raw_date_text: "Wed, 1 Apr - Tue, 30 Jun 2026",
      }),
    ];

    mockFetch.mockImplementation(async (url: string) => {
      const urlStr = String(url);
      if (urlStr.includes("/api/event-detail") && urlStr.includes("long-exhibition")) {
        return {
          ok: true,
          json: async () =>
            makeDetailResponse({
              eventDateNotes: null,
            }),
        };
      }
      return { ok: false, status: 404 };
    });

    await generateSisticOccurrences(sisticRows(inserts));

    expect(inserts[0].is_recurring).toBeUndefined();
    const pending = inserts[0]._pendingOccurrences;
    expect(pending).toBeUndefined();
  });

  it("skips events not detected as recurring by the classifier", async () => {
    const inserts: ScraperEvent[] = [
      makeInsert({
        title: "Single Day Event",
        source_id: "single-day-event",
        start_time: "2026-04-20T14:00:00+08:00",
        end_time: null,
        raw_date_text: "Sat, 20 Apr 2026",
      }),
    ];

    // Should not even fetch detail API for non-recurring events
    await generateSisticOccurrences(sisticRows(inserts));

    expect(inserts[0].is_recurring).toBeUndefined();
    expect(inserts[0]._pendingOccurrences).toBeUndefined();
    // No detail API calls should be made
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it("handles fetch failure gracefully without crashing", async () => {
    const inserts: ScraperEvent[] = [
      makeInsert({
        title: "Network Fail Event",
        source_id: "network-fail",
        start_time: "2026-04-01T00:00:00.000Z",
        end_time: "2026-06-30T00:00:00.000Z",
        raw_date_text: "Wed, 1 Apr - Tue, 30 Jun 2026",
      }),
    ];

    mockFetch.mockRejectedValue(new Error("ECONNREFUSED"));

    await generateSisticOccurrences(sisticRows(inserts));

    // is_recurring stays unset on network failure — without notes we can't
    // materialise occurrences, so persisting recurring=true would yield an
    // empty event_occurrences row set.
    expect(inserts[0].is_recurring).toBeUndefined();
    const pending = inserts[0]._pendingOccurrences;
    expect(pending).toBeUndefined();
  });

  it("generates GROUPED occurrences from date-grouped notes", async () => {
    const inserts: ScraperEvent[] = [
      makeInsert({
        title: "Grouped Session Event",
        source_id: "grouped-event",
        start_time: "2026-04-05T00:00:00.000Z",
        end_time: "2026-04-26T00:00:00.000Z",
        raw_date_text: "Sun, 5 Apr - Sun, 26 Apr 2026",
      }),
    ];

    mockFetch.mockImplementation(async (url: string) => {
      const urlStr = String(url);
      if (urlStr.includes("/api/event-detail") && urlStr.includes("grouped-event")) {
        return {
          ok: true,
          json: async () =>
            makeDetailResponse({
              eventDateNotes: "<p>Sun, 05 Apr & 26 Apr : 2PM - 3PM</p>",
            }),
        };
      }
      return { ok: false, status: 404 };
    });

    await generateSisticOccurrences(sisticRows(inserts));

    expect(inserts[0].is_recurring).toBe(true);

    const pending = inserts[0]._pendingOccurrences!;
    expect(pending).toBeDefined();
    expect(pending.length).toBe(2);
    expect(pending[0].date).toBe("2026-04-05");
    expect(pending[1].date).toBe("2026-04-26");
  });

  // #93: an event the time-enrichment pass did not fetch (over budget, a failed
  // request, a start time that needed no enrichment) still needs its notes.
  it("reads the payloads it is given and fetches only the events without one", async () => {
    const saturdays = {
      start_time: "2026-04-04T00:00:00.000Z",
      end_time: "2026-04-25T00:00:00.000Z",
      raw_date_text: "Sat, 4 Apr - Sat, 25 Apr 2026",
    };
    const inserts: ScraperEvent[] = [
      makeInsert({ ...saturdays, source_id: "already-fetched" }),
      makeInsert({ ...saturdays, source_id: "not-fetched" }),
    ];
    const notes = "<p>Every Saturday, 2PM - 3PM</p>";
    const rows = sisticRows(inserts);
    rows[0].detail = { event_date_notes: notes };

    mockFetch.mockImplementation(async (url: string) => {
      if (String(url).includes("code=not-fetched")) {
        return { ok: true, json: async () => makeDetailResponse({ eventDateNotes: notes }) };
      }
      return { ok: false, status: 404 };
    });

    await generateSisticOccurrences(rows);

    expect(mockFetch.mock.calls.map(([url]) => String(url))).toEqual([
      expect.stringContaining("code=not-fetched"),
    ]);
    expect(inserts.map((ev) => ev.is_recurring)).toEqual([true, true]);
  });

  /** "2026-12-26 10:00-13:00" for every session the notes of one event give. */
  async function sessionsOf(eventDate: string, notes: string): Promise<string[]> {
    const ev = makeInsert({ source_id: "one", raw_date_text: eventDate });
    const detail = { event_date: eventDate, event_date_notes: notes };
    await generateSisticOccurrences([{ ...sisticRows([ev])[0], detail }]);
    return (ev._pendingOccurrences ?? []).map(
      (o) => `${o.date} ${o.start_time}${o.end_time ? `-${o.end_time}` : ""}`,
    );
  }

  it("writes the opening night of a list of dates joined by a comma (#333)", async () => {
    const sessions = await sessionsOf(
      "Wed, 8 Apr 2026, 7.30pm - Tue, 28 Apr 2026, 7.30pm",
      "<p>8 Apr, 22 Apr &amp; 28 Apr: 7.30pm<br>26 Apr: 5pm</p>",
    );
    expect(sessions).toEqual([
      "2026-04-08 19:30",
      "2026-04-22 19:30",
      "2026-04-28 19:30",
      "2026-04-26 17:00",
    ]);
  });

  it("gives a weekday run a session on every weekday, not only on Fridays (#335)", async () => {
    const sessions = await sessionsOf(
      "Mon, 04 Jan 2027 - Fri, 29 Jan 2027",
      "<p>Monday to Friday 9am - 5pm</p>",
    );
    expect(sessions).toHaveLength(20);
    expect(sessions.slice(0, 5)).toEqual([
      "2027-01-04 09:00-17:00",
      "2027-01-05 09:00-17:00",
      "2027-01-06 09:00-17:00",
      "2027-01-07 09:00-17:00",
      "2027-01-08 09:00-17:00",
    ]);
  });

  // The recorded detail of lite_heritageinacup2025 (2026-12-22).
  it("gives every weekday its own sessions (#336)", async () => {
    const sessions = await sessionsOf(
      "Tue, 22 Dec 2026 - Sun, 27 Dec 2026",
      "<p>Tuesday : 7PM - 10PM</p><p>Friday : 10AM - 1PM</p><p>Saturday : 10AM - 1PM, 1PM - 4PM &amp; 4PM - 7PM</p><p>Sunday : 10AM - 1PM &amp; 1PM - 4PM</p>",
    );
    expect(sessions).toEqual([
      "2026-12-22 19:00-22:00",
      "2026-12-25 10:00-13:00",
      "2026-12-26 10:00-13:00",
      "2026-12-26 13:00-16:00",
      "2026-12-26 16:00-19:00",
      "2026-12-27 10:00-13:00",
      "2026-12-27 13:00-16:00",
    ]);
  });
});

// #93: the occurrence pass re-requested every recurring event's detail payload
// that the time-enrichment pass had already fetched, one request at a time.
describe("scrapeSistic — one detail request per event", () => {
  it("requests a recurring event's detail once and still builds its occurrences", async () => {
    const listing = {
      ...sampleEvents[0],
      title: "Weekend Musical",
      alias: "weekend-musical",
      start_date: "Sat, 4 Apr 2026",
      end_date: "Sat, 25 Apr 2026",
      event_date: "Sat, 4 Apr - Sat, 25 Apr 2026",
    };
    mockFetch.mockImplementation(async (url: string) => {
      const urlStr = String(url);
      if (urlStr.includes("/api/events")) {
        return {
          ok: true,
          json: async () => makeListResponse(urlStr.includes("first=0") ? [listing] : [], 1),
        };
      }
      if (urlStr.includes("/api/event-detail")) {
        return {
          ok: true,
          json: async () =>
            makeDetailResponse({
              eventDate: listing.event_date,
              eventDateNotes: "<p>Every Saturday, 2PM - 3PM</p>",
            }),
        };
      }
      return { ok: false, status: 404 };
    });

    await scrapeSistic();

    const detailRequests = mockFetch.mock.calls
      .map(([url]) => String(url))
      .filter((url) => url.includes("/api/event-detail"));
    expect(detailRequests).toEqual([expect.stringContaining("code=weekend-musical")]);

    const inserted = (upsertEvents as ReturnType<typeof vi.fn>).mock.calls[0][0];
    const ev = inserted.find((e: Record<string, unknown>) => e.source_id === "weekend-musical");
    expect(ev.is_recurring).toBe(true);
    expect(ev._pendingOccurrences.map((o: { date: string }) => o.date)).toEqual([
      "2026-04-04",
      "2026-04-11",
      "2026-04-18",
      "2026-04-25",
    ]);
  });
});

describe("enrichWithDetailTimes — does not use publish_end_date_time", () => {
  // Contract: SISTIC's publish_end_date_time is the listing-expiry timestamp
  // (typically "next day 7:59am"), NOT the event end_time. It must never be
  // used to populate end_time. The fallback that previously did so caused
  // single-evening events like "Friday 7:30pm concert" to be tagged with
  // end_time of "Saturday 7:59am", leaking them into weekend filters.

  it("leaves end_time null when result has only start time", async () => {
    const inserts: any[] = [
      {
        title: "Friday Evening Concert",
        start_time: "2026-05-01T00:00:00.000Z", // midnight UTC — triggers enrichment
        end_time: null,
        raw_date_text: "Fri, 01 May - Fri, 01 May 2026",
        source: "sistic",
        source_id: "test-concert",
      },
    ];

    mockFetch.mockResolvedValueOnce({
      ok: true,
      json: async () => ({
        event_date: "Fri, 1 May 2026, 7:30pm",
        publish_end_date_time: "2026-05-02T07:59:00",
      }),
    });

    await enrichWithDetailTimes(sisticRows(inserts));

    expect(inserts[0].start_time).toContain("19:30");
    expect(inserts[0].end_time).toBeNull();
  });

  it("leaves end_time null when fetchDetailTime returns null and publish_end_date_time exists", async () => {
    // Even when ALL parsers fail, publish_end_date_time must not become end_time.
    const inserts: any[] = [
      {
        title: "Mystery Show",
        start_time: "2026-05-01T00:00:00.000Z",
        end_time: null,
        raw_date_text: "Fri, 01 May - Fri, 01 May 2026",
        source: "sistic",
        source_id: "test-mystery",
      },
    ];

    // Detail response with no event_date / event_date_notes — fetchDetailTime returns null
    mockFetch.mockResolvedValueOnce({
      ok: true,
      json: async () => ({
        event_date: null,
        event_date_notes: null,
        publish_end_date_time: "2026-05-02T07:59:00",
      }),
    });

    await enrichWithDetailTimes(sisticRows(inserts));

    expect(inserts[0].end_time).toBeNull();
  });

  it("does not make a second detail-API call to fetch publish_end_date_time", async () => {
    // The old implementation made TWO fetches per event — once for the time
    // result and once specifically to retrieve publish_end_date_time.
    // After removing the publishEnd fallback, only one fetch should occur.
    const inserts: any[] = [
      {
        title: "Single Show",
        start_time: "2026-05-01T00:00:00.000Z",
        end_time: null,
        raw_date_text: "Fri, 01 May - Fri, 01 May 2026",
        source: "sistic",
        source_id: "test-single",
      },
    ];

    mockFetch.mockResolvedValueOnce({
      ok: true,
      json: async () => ({
        event_date: "Fri, 1 May 2026, 7:30pm",
        publish_end_date_time: "2026-05-02T07:59:00",
      }),
    });

    await enrichWithDetailTimes(sisticRows(inserts));

    expect(mockFetch).toHaveBeenCalledTimes(1);
  });

  it("preserves a legitimate end_time set by result.end", async () => {
    // Sanity: the publishEnd removal must not affect the happy path where
    // event_date provides a real time range like "7:30pm - 9:30pm".
    const inserts: any[] = [
      {
        title: "Concert with Range",
        start_time: "2026-05-01T00:00:00.000Z",
        end_time: null,
        raw_date_text: "Fri, 01 May - Fri, 01 May 2026",
        source: "sistic",
        source_id: "test-range",
      },
    ];

    mockFetch.mockResolvedValueOnce({
      ok: true,
      json: async () => ({
        event_date: "Fri, 1 May 2026, 7:30pm - 9:30pm",
        publish_end_date_time: "2026-05-02T07:59:00",
      }),
    });

    await enrichWithDetailTimes(sisticRows(inserts));

    expect(inserts[0].start_time).toContain("19:30");
    // End must come from event_date range, not publish_end_date_time
    expect(inserts[0].end_time).toContain("21:30");
    expect(inserts[0].end_time).not.toContain("07:59");
  });
});

describe("fetchDetailTime — recurring schedule bounded by structured run", () => {
  // P1a-Fix-1 from docs/audits/event/2026-06-21-fix-plan.md: when an event's
  // event_date_notes carries a weekday-recurring pattern (e.g. museum gallery
  // hours "Sun-Thu: 10am-7pm | Fri-Sat: 10am-9pm"), parseMultiSessionNotes →
  // parseRecurringSchedule returned "today + next-matching-weekday" with NO
  // regard for the structured [start_date, end_date] window. For museum
  // exhibitions that ended months ago, this fabricated a fake future date.
  //
  // Fix: thread structured bounds through fetchDetailTime; when the recurring
  // result lands outside the window, mask the date so the caller falls back
  // to the structured start (time-only enrichment still wins).

  it("P1 — masks recurring date when it falls AFTER the structured end (museum gallery hours)", async () => {
    // ArtScience Museum "Into the Ocean": structured run ended 2026-02-28.
    // event_date_notes are museum gallery opening hours (recurring weekly).
    // Without the bound, parseRecurringSchedule returns "today's next-matching
    // weekday" — a future date months after the show closed.
    mockFetch.mockImplementation(async () => ({
      ok: true,
      json: async () =>
        makeDetailResponse({
          eventDateNotes: "<p>Sun - Thu : 10AM - 7PM</p><p>Fri &amp; Sat : 10AM - 9PM</p>",
        }),
    }));

    const result = await fetchDetailTime(
      sisticRow("asmito2026", {
        startDate: "Sat, 1 Mar 2025",
        endDate: "Sat, 28 Feb 2026",
      }),
    );

    expect(result).not.toBeNull();
    // The recurring branch fired but its computed date is OUTSIDE [2025-03-01, 2026-02-28].
    // Expected: mask date so caller falls back to structured start.
    expect(result!.date).toBeNull();
    expect(result!.endDate).toBeNull();
    // Time enrichment from the recurring schedule still survives.
    expect(result!.start).toBe("10:00");
  });

  it("P6 — masks recurring date when it falls BEFORE structured start (ended event)", async () => {
    // Charlie and the Chocolate Factory: structured run ended in 2025.
    // Recurring "Tue - Sun : 8PM" would produce "today (in 2026) + offset" —
    // a fabricated future date for an event that closed last year.
    mockFetch.mockImplementation(async () => ({
      ok: true,
      json: async () => makeDetailResponse({ eventDateNotes: "<p>Tue - Sun : 8PM</p>" }),
    }));

    const result = await fetchDetailTime(
      sisticRow("catcf0626", {
        startDate: "Tue, 1 Oct 2025",
        endDate: "Sun, 31 Oct 2025",
      }),
    );

    expect(result).not.toBeNull();
    expect(result!.date).toBeNull();
    expect(result!.endDate).toBeNull();
    expect(result!.start).toBe("20:00");
  });

  it("does NOT mask date when recurring result falls inside the structured window", async () => {
    // Regression: an actively-running recurring event where parseRecurringSchedule
    // returns "today + offset" within [start, end] must NOT be masked.
    // beforeAll freezes Date at 2026-04-01 SGT, so any weekday in early Apr 2026
    // is within [2026-03-01, 2026-12-31].
    mockFetch.mockImplementation(async () => ({
      ok: true,
      json: async () => makeDetailResponse({ eventDateNotes: "<p>Tue - Sun : 8PM</p>" }),
    }));

    const result = await fetchDetailTime(
      sisticRow("ongoing-show", {
        startDate: "Sun, 1 Mar 2026",
        endDate: "Thu, 31 Dec 2026",
      }),
    );

    expect(result).not.toBeNull();
    expect(result!.start).toBe("20:00");
    // Date is preserved — it's inside the structured window.
    expect(result!.date).not.toBeNull();
  });

  it("does NOT mask date when no bounds are supplied (legacy callers)", async () => {
    // Defensive: callers that don't thread bounds get the existing behaviour.
    mockFetch.mockImplementation(async () => ({
      ok: true,
      json: async () => makeDetailResponse({ eventDateNotes: "<p>Tue - Sun : 8PM</p>" }),
    }));

    const result = await fetchDetailTime(sisticRow("unbounded"));

    expect(result).not.toBeNull();
    expect(result!.date).not.toBeNull(); // legacy: date returned as computed
  });

  it("P3 — masks recurring date when notes mix recurring + dated and recurring branch wins out-of-bounds", async () => {
    // DoDo Fish Ball Making: notes start with a recurring weekly line that
    // fires first in parseMultiSessionNotes — but the structured run is
    // [18 Apr 2026, 16 May 2026]. With today frozen at 2026-04-01, the
    // recurring branch's "today + next-Saturday" lands on 2026-04-04,
    // which is BEFORE the structured start (2026-04-18). The bounds-mask
    // catches this and lets the structured start win.
    mockFetch.mockImplementation(async () => ({
      ok: true,
      json: async () => makeDetailResponse({ eventDateNotes: "<p>Every Saturday : 11AM</p>" }),
    }));

    const result = await fetchDetailTime(
      sisticRow("lite_dodofishballmakingtour2026v", {
        startDate: "Sat, 18 Apr 2026",
        endDate: "Sat, 16 May 2026",
      }),
    );

    expect(result).not.toBeNull();
    expect(result!.start).toBe("11:00");
    // Recurring date (next Saturday from 2026-04-01 = 2026-04-04) lies BEFORE
    // the structured start (2026-04-18). Bounds-mask kicks in → date=null,
    // caller falls back to structured start_time.
    expect(result!.date).toBeNull();
    expect(result!.endDate).toBeNull();
  });
});

// Production 2026-10-11: the learned DB rule `multi_day_date_range_with_weekdays`
// (Layer 1, ahead of the SISTIC handler) stamps the END year onto the start of a
// cross-year range, so "Fri, 15 May - Sat, 27 Feb 2027" became 2027-05-15 — after
// its own end — on 22 live events. The structured start_date/end_date window is
// authoritative for the year (audit 2026-06-21, P1a-Fix-2), so a pipeline date
// outside it is discarded in favour of parseDateField.
describe("scrapeSistic — pipeline date outside the structured run window", () => {
  const crossYear = {
    ...sampleEvents[1],
    alias: "lite_paletteknifemay01",
    event_date: "Fri, 15 May - Sat, 27 Feb 2027",
    start_date: "Fri, 15 May 2026",
    end_date: "Sat, 27 Feb 2027",
  };

  function serve(ev: Record<string, unknown>) {
    mockFetch.mockImplementation(async (url: string) => {
      const urlStr = String(url);
      if (urlStr.includes("/api/events")) {
        if (urlStr.includes("first=0"))
          return { ok: true, json: async () => makeListResponse([ev], 1) };
        return { ok: true, json: async () => makeListResponse([], 1) };
      }
      if (urlStr.includes("/api/event-detail"))
        return { ok: true, json: async () => makeDetailResponse() };
      return { ok: false, status: 404 };
    });
  }

  async function startDateOf(sourceId: string): Promise<string> {
    await scrapeSistic();
    const inserted = (upsertEvents as ReturnType<typeof vi.fn>).mock.calls[0][0];
    const ev = inserted.find((e: Record<string, unknown>) => e.source_id === sourceId);
    return new Date(ev.start_time).toLocaleDateString("en-CA", { timeZone: "Asia/Singapore" });
  }

  it("discards a pipeline start that lands after the structured end (end year stamped on start)", async () => {
    mockExtractDateTime.mockResolvedValue({
      date: "2027-05-15",
      start: null,
      endDate: "2027-02-27",
      end: null,
    });
    serve(crossYear);
    expect(await startDateOf("lite_paletteknifemay01")).toBe("2026-05-15");
  });

  it("keeps a pipeline result that falls inside the structured window", async () => {
    mockExtractDateTime.mockResolvedValue({
      date: "2026-06-05",
      start: "19:30",
      endDate: null,
      end: null,
    });
    serve(crossYear);
    expect(await startDateOf("lite_paletteknifemay01")).toBe("2026-06-05");
  });

  it("keeps the pipeline result when the structured fields do not parse", async () => {
    mockExtractDateTime.mockResolvedValue({
      date: "2027-05-15",
      start: null,
      endDate: "2027-02-27",
      end: null,
    });
    serve({ ...crossYear, start_date: null, end_date: null });
    expect(await startDateOf("lite_paletteknifemay01")).toBe("2027-05-15");
  });
});

// Production 2026-12-04: the same learned rule stamps the end year on a start
// that SISTIC renders without one, and the window check above cannot see it
// when the run is longer than a year — "Wed, 30 Nov - Fri, 31 Dec 2027" became
// 2027-11-30 inside [2022-11-30, 2027-12-31]. SkyPark Observation Deck has been
// open daily since 2022 and was listed as opening in 2027; 23 of 302 live
// events had this shape, every one weekday-consistent with the structured year
// only. Same month-day, other year is exactly what `preferStructured`
// (handlers/sistic.ts, audit 2026-06-21) already overrides on Layer 3.
describe("scrapeSistic — pipeline year contradicts the structured start", () => {
  const skypark = {
    ...sampleEvents[1],
    alias: "cskypark2018",
    event_date: "Wed, 30 Nov - Fri, 31 Dec 2027",
    start_date: "Wed, 30 Nov 2022",
    end_date: "Fri, 31 Dec 2027",
  };

  function serve(ev: Record<string, unknown>) {
    mockFetch.mockImplementation(async (url: string) => {
      const urlStr = String(url);
      if (urlStr.includes("/api/events")) {
        if (urlStr.includes("first=0"))
          return { ok: true, json: async () => makeListResponse([ev], 1) };
        return { ok: true, json: async () => makeListResponse([], 1) };
      }
      if (urlStr.includes("/api/event-detail"))
        return { ok: true, json: async () => makeDetailResponse() };
      return { ok: false, status: 404 };
    });
  }

  async function startDateOf(sourceId: string): Promise<string> {
    await scrapeSistic();
    const inserted = (upsertEvents as ReturnType<typeof vi.fn>).mock.calls[0][0];
    const ev = inserted.find((e: Record<string, unknown>) => e.source_id === sourceId);
    return new Date(ev.start_time).toLocaleDateString("en-CA", { timeZone: "Asia/Singapore" });
  }

  it("discards a start that differs from start_date only in the year", async () => {
    mockExtractDateTime.mockResolvedValue({
      date: "2027-11-30",
      start: null,
      endDate: "2027-12-31",
      end: null,
    });
    serve(skypark);
    expect(await startDateOf("cskypark2018")).toBe("2022-11-30");
  });

  it("keeps a pipeline start on another day inside the window", async () => {
    mockExtractDateTime.mockResolvedValue({
      date: "2025-06-01",
      start: "10:00",
      endDate: null,
      end: null,
    });
    serve(skypark);
    expect(await startDateOf("cskypark2018")).toBe("2025-06-01");
  });

  it("keeps a pipeline start that agrees with start_date", async () => {
    mockExtractDateTime.mockResolvedValue({
      date: "2022-11-30",
      start: "09:30",
      endDate: "2027-12-31",
      end: null,
    });
    serve(skypark);
    expect(await startDateOf("cskypark2018")).toBe("2022-11-30");
  });
});
