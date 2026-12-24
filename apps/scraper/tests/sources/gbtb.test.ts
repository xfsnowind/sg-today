import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

// Lookup of existing DB rows by source_id, used by both `single()` (post-upsert
// occurrence write) and `maybeSingle()` (Until-X start_time preservation).
const existingRowsBySourceId: Record<string, Record<string, unknown>> = {};
// supabase-js reports a failed query as `{ data: null, error }`; it does not throw.
let storedRowReadError: { message: string; code: string } | null = null;

vi.mock("../../src/lib/store/supabase.js", () => {
  const select = () => {
    let lastSourceId: string | null = null;
    const chain = {
      eq: (col: string, val: string) => {
        if (col === "source_id") lastSourceId = val;
        return chain;
      },
      single: () =>
        Promise.resolve({
          data: lastSourceId ? (existingRowsBySourceId[lastSourceId] ?? null) : null,
        }),
      maybeSingle: () =>
        Promise.resolve(
          storedRowReadError
            ? { data: null, error: storedRowReadError }
            : { data: lastSourceId ? (existingRowsBySourceId[lastSourceId] ?? null) : null },
        ),
    };
    return chain;
  };
  return {
    supabase: {
      from: () => ({ select }),
    },
  };
});
vi.mock("../../src/lib/store/upsert.js", () => ({
  upsertEvents: vi.fn().mockResolvedValue({ created: 0, updated: 0 }),
  upsertOccurrences: vi.fn().mockResolvedValue({ created: 0 }),
}));
// PR 4: mock applyDateAutoFix at the source-test boundary so the gbtb
// scraper test verifies the call shape, not the inline-autofix
// behaviour (covered by tests/lib/backstops.test.ts).
vi.mock("../../src/lib/autofix/date-backstop.js", () => ({
  applyDateAutoFix: vi.fn().mockResolvedValue(undefined),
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
import { applyDateAutoFix } from "../../src/lib/autofix/date-backstop.js";
import { scrapeGBTB, slugFromUrl } from "../../src/sources/gardens-by-the-bay.js";

function makeGBTBResponse(
  items: Record<string, unknown>[],
  opts?: { totalPages?: number; currentPageNum?: number },
): {
  items: Record<string, unknown>[];
  totalPages: number;
  currentPageNum: number;
  resultTotal: number;
} {
  return {
    items,
    totalPages: opts?.totalPages ?? 1,
    currentPageNum: opts?.currentPageNum ?? 1,
    resultTotal: items.length,
  };
}

const sampleItems = [
  {
    title: "Sakura Matsuri",
    detail: "Floral display celebrating cherry blossoms",
    info: '<span class="gbb-event">Fri, 13 Mar - Wed, 15 Apr 2026</span> <span class="gbb-hours">9.00am - 9.00pm</span> <span class="gbb-location">Flower Dome</span>',
    imagePath16x9: "/content/dam/gbtb/sakura-16x9.jpg",
    imagePath1x1: "/content/dam/gbtb/sakura-1x1.jpg",
    url: "/en/things-to-do/calendar-of-events/sakura.html",
    note: "Experience the beauty of cherry blossoms in Flower Dome",
    categoryLabel: "Floral Display",
  },
  {
    title: "Mid-Autumn Festival",
    detail: "Lanterns and mooncakes",
    info: '<span class="gbb-event">20 Sep 2026</span> <span class="gbb-hours">6.00pm - 10.00pm</span> <span class="gbb-location">Supertree Grove</span>',
    imagePath16x9: "/content/dam/gbtb/mid-autumn-16x9.jpg",
    url: "/en/things-to-do/calendar-of-events/mid-autumn.html",
    note: "Celebrate with lantern displays at Supertree Grove. Free admission",
    categoryLabel: "Festival",
  },
];

beforeEach(() => {
  vi.clearAllMocks();
  for (const k of Object.keys(existingRowsBySourceId)) delete existingRowsBySourceId[k];
  storedRowReadError = null;
});

describe("scrapeGBTB", () => {
  it("scrapes events successfully and calls upsertEvents with correct shape", async () => {
    mockFetch.mockResolvedValue({
      ok: true,
      json: async () => makeGBTBResponse(sampleItems),
    });

    const result = await scrapeGBTB();

    expect(result.found).toBe(2);
    expect(upsertEvents).toHaveBeenCalledTimes(1);

    const inserted = (upsertEvents as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(inserted).toHaveLength(2);

    // Verify first event shape
    const ev1 = inserted[0];
    expect(ev1.title).toBe("Sakura Matsuri");
    expect(ev1.source).toBe("gbtb");
    expect(ev1.source_id).toBe("sakura");
    expect(ev1.start_time).toContain("2026-03-13");
    expect(ev1.start_time).toContain("09:00:00+08:00");
    expect(ev1.end_time).toContain("2026-04-15");
    expect(ev1.end_time).toContain("21:00:00+08:00");
    expect(ev1.is_free).toBe(false);
    expect(ev1.is_sold_out).toBe(false);
    expect(ev1.image_url).toBe(
      "https://www.gardensbythebay.com.sg/content/dam/gbtb/sakura-16x9.jpg",
    );
    expect(ev1.source_url).toContain("gardensbythebay.com.sg");
    expect(ev1.ticket_url).toBe(ev1.source_url);
    expect(ev1.description).toContain("cherry blossoms");
    expect(ev1.raw_date_text).toBeTruthy();

    // Verify second event — single date, free event
    const ev2 = inserted[1];
    expect(ev2.title).toBe("Mid-Autumn Festival");
    expect(ev2.source_id).toBe("mid-autumn");
    expect(ev2.start_time).toContain("2026-09-20");
    expect(ev2.start_time).toContain("18:00:00+08:00");
    expect(ev2.is_free).toBe(true); // "Free" in note
  });

  it.each([
    ["A complimentary tour of the dome", true],
    ["Join us at no charge", true],
    ["Songs of freedom in a carefree garden, no surcharge", false],
  ])("%s → is_free %s", async (note, isFree) => {
    mockFetch.mockResolvedValue({
      ok: true,
      json: async () => makeGBTBResponse([{ ...sampleItems[0], note }]),
      text: async () => "<html></html>",
    });

    await scrapeGBTB();

    const [event] = vi.mocked(upsertEvents).mock.calls[0][0];
    expect(event.is_free).toBe(isFree);
  });

  // ----------------------------------------------------------------
  // Price extraction. GBTB's listing API has no fee field; the
  // scraper fetches the detail page for non-free events and pulls
  // labelled fee prose ("Admission From $12", "Activity Fee $15").
  // ----------------------------------------------------------------
  it("extracts price_min/price_max from detail page Admission/Activity Fee text", async () => {
    mockFetch.mockImplementation(async (url: string) => {
      // Listing API
      if (url.includes("calendar-of-events/_jcr_content")) {
        return {
          ok: true,
          json: async () => makeGBTBResponse([sampleItems[0]]),
        };
      }
      // Detail page for Sakura
      return {
        ok: true,
        text: async () =>
          "<html><body><p>(Last admission 9.30pm) Admission From $12 Friends of the Gardens enjoy 35% off</p></body></html>",
      };
    });

    await scrapeGBTB();
    const inserted = (upsertEvents as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(inserted[0].price_min).toBe(12);
    expect(inserted[0].price_max).toBe(12);
    expect(inserted[0].currency).toBe("SGD");
  });

  it("does NOT fetch detail page for free events (saves bandwidth)", async () => {
    let detailFetchCount = 0;
    mockFetch.mockImplementation(async (url: string) => {
      if (url.includes("calendar-of-events/_jcr_content")) {
        return {
          ok: true,
          json: async () => makeGBTBResponse([sampleItems[1]]), // Mid-Autumn (free)
        };
      }
      detailFetchCount++;
      return { ok: true, text: async () => "<html></html>" };
    });

    await scrapeGBTB();
    expect(detailFetchCount).toBe(0);
  });

  it("leaves price unset when detail page has no labelled fee prose", async () => {
    mockFetch.mockImplementation(async (url: string) => {
      if (url.includes("calendar-of-events/_jcr_content")) {
        return {
          ok: true,
          json: async () => makeGBTBResponse([sampleItems[0]]),
        };
      }
      return { ok: true, text: async () => "<html><body>nothing relevant</body></html>" };
    });

    await scrapeGBTB();
    const inserted = (upsertEvents as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(inserted[0].price_min ?? null).toBeNull();
    expect(inserted[0].price_max ?? null).toBeNull();
  });

  it("returns zeros when no events found", async () => {
    mockFetch.mockResolvedValue({
      ok: true,
      json: async () => makeGBTBResponse([]),
    });

    const result = await scrapeGBTB();

    expect(result).toEqual({ found: 0, created: 0, updated: 0 });
    expect(upsertEvents).not.toHaveBeenCalled();
  });

  it("paginates through multiple pages", async () => {
    let apiCallCount = 0;
    mockFetch.mockImplementation(async (url: string) => {
      // Detail-page enrichment calls (added for price extraction) — return
      // empty HTML so no price gets written and we don't double-count.
      if (!url.includes("calendar-of-events/_jcr_content")) {
        return { ok: true, text: async () => "<html></html>" };
      }
      apiCallCount++;
      if (apiCallCount === 1) {
        return {
          ok: true,
          json: async () =>
            makeGBTBResponse([sampleItems[0]], { totalPages: 2, currentPageNum: 1 }),
        };
      }
      if (apiCallCount === 2) {
        return {
          ok: true,
          json: async () =>
            makeGBTBResponse([sampleItems[1]], { totalPages: 2, currentPageNum: 2 }),
        };
      }
      return { ok: true, json: async () => makeGBTBResponse([]) };
    });

    const result = await scrapeGBTB();

    expect(result.found).toBe(2);
    expect(apiCallCount).toBe(2);
  });

  it("falls back to searchResults when items is empty", async () => {
    mockFetch.mockResolvedValue({
      ok: true,
      json: async () => ({
        items: [],
        searchResults: sampleItems,
        totalPages: 1,
        currentPageNum: 1,
        resultTotal: 2,
      }),
    });

    const result = await scrapeGBTB();

    expect(result.found).toBe(2);
  });

  it("uses imagePath1x1 when imagePath16x9 is not available", async () => {
    const itemWithout16x9 = {
      ...sampleItems[0],
      imagePath16x9: undefined,
      imagePath1x1: "/content/dam/gbtb/sakura-1x1.jpg",
    };

    mockFetch.mockResolvedValue({
      ok: true,
      json: async () => makeGBTBResponse([itemWithout16x9]),
    });

    await scrapeGBTB();
    const inserted = (upsertEvents as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(inserted[0].image_url).toContain("sakura-1x1.jpg");
  });

  it("uses absolute image URL from item.image when imagePath fields are missing", async () => {
    const itemWithAbsoluteImage = {
      title: "Light Show",
      info: '<span class="gbb-event">20 May 2026</span>',
      imagePath16x9: undefined,
      imagePath1x1: undefined,
      image: "https://cdn.example.com/light-show.jpg",
      url: "/en/things-to-do/calendar-of-events/light-show.html",
    };

    mockFetch.mockResolvedValue({
      ok: true,
      json: async () => makeGBTBResponse([itemWithAbsoluteImage]),
    });

    await scrapeGBTB();
    const inserted = (upsertEvents as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(inserted[0].image_url).toBe("https://cdn.example.com/light-show.jpg");
  });

  it("uses relative image URL from item.image with BASE_URL prefix", async () => {
    const itemWithRelativeImage = {
      title: "Garden Rhapsody",
      info: '<span class="gbb-event">25 May 2026</span>',
      imagePath16x9: undefined,
      imagePath1x1: undefined,
      image: "/content/dam/gbtb/rhapsody.jpg",
      url: "/en/things-to-do/calendar-of-events/garden-rhapsody.html",
    };

    mockFetch.mockResolvedValue({
      ok: true,
      json: async () => makeGBTBResponse([itemWithRelativeImage]),
    });

    await scrapeGBTB();
    const inserted = (upsertEvents as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(inserted[0].image_url).toBe(
      "https://www.gardensbythebay.com.sg/content/dam/gbtb/rhapsody.jpg",
    );
  });

  it("generates slug from title when url is missing", async () => {
    const itemWithoutUrl = {
      title: "Special Night Event",
      info: '<span class="gbb-event">15 Apr 2026</span>',
    };

    mockFetch.mockResolvedValue({
      ok: true,
      json: async () => makeGBTBResponse([itemWithoutUrl]),
    });

    await scrapeGBTB();
    const inserted = (upsertEvents as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(inserted[0].source_id).toBe("special-night-event");
  });

  // ----------------------------------------------------------------
  // "Until X" phrasing: GBTB cards drop the historical start once a
  // long-running exhibition has opened. We must NOT overwrite the
  // existing DB start_time with a today-fallback on re-scrape.
  // ----------------------------------------------------------------
  it("preserves existing DB start_time when info text only has 'Until DD Mon YYYY'", async () => {
    const itemUntil = {
      title: "Singapore Garden Festival",
      info: '<span class="gbb-event">Until 30 Jun 2026</span>',
      url: "/en/things-to-do/calendar-of-events/sgf.html",
    };
    // Existing DB row from a prior scrape — the original opening date
    existingRowsBySourceId["sgf"] = { start_time: "2026-02-13T01:00:00.000Z" };

    mockFetch.mockImplementation(async (url: string) => {
      if (url.includes("calendar-of-events/_jcr_content")) {
        return { ok: true, json: async () => makeGBTBResponse([itemUntil]) };
      }
      return { ok: true, text: async () => "<html></html>" };
    });

    await scrapeGBTB();
    const inserted = (upsertEvents as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(inserted[0].start_time).toBe("2026-02-13T01:00:00.000Z");
    expect(inserted[0].end_time).toBe("2026-06-30T00:00:00.000Z");
  });

  it("collapses 'Until X' to end-date for both start_time and end_time when no DB row exists", async () => {
    const itemUntil = {
      title: "Brand New Exhibition",
      info: '<span class="gbb-event">Until 30 Jun 2026</span>',
      url: "/en/things-to-do/calendar-of-events/brand-new.html",
    };
    // No existing row in existingRowsBySourceId

    mockFetch.mockImplementation(async (url: string) => {
      if (url.includes("calendar-of-events/_jcr_content")) {
        return { ok: true, json: async () => makeGBTBResponse([itemUntil]) };
      }
      return { ok: true, text: async () => "<html></html>" };
    });

    await scrapeGBTB();
    const inserted = (upsertEvents as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(inserted[0].start_time).toBe("2026-06-30T00:00:00.000Z");
    expect(inserted[0].end_time).toBe("2026-06-30T00:00:00.000Z");
  });

  // #95: a failed read is not "no stored row". Collapsing to the end date would
  // write it over the real opening date, and the next run would keep it.
  it("fails the run and writes nothing when reading the stored start_time errors", async () => {
    const itemUntil = {
      title: "Singapore Garden Festival",
      info: '<span class="gbb-event">Until 30 Jun 2026</span>',
      url: "/en/things-to-do/calendar-of-events/sgf.html",
    };
    existingRowsBySourceId["sgf"] = { start_time: "2026-02-13T01:00:00.000Z" };
    storedRowReadError = {
      message: "canceling statement due to statement timeout",
      code: "57014",
    };

    mockFetch.mockImplementation(async (url: string) => {
      if (url.includes("calendar-of-events/_jcr_content")) {
        return { ok: true, json: async () => makeGBTBResponse([itemUntil]) };
      }
      return { ok: true, text: async () => "<html></html>" };
    });

    await expect(scrapeGBTB()).rejects.toThrow("canceling statement due to statement timeout");
    expect(upsertEvents).not.toHaveBeenCalled();
  });

  it("falls back to parseDateRange when extractDateTime pipeline returns null", async () => {
    // info text too short (< 3 chars after stripping HTML) makes extractDateTime return null
    const itemWithNoDate = {
      title: "Mystery Event",
      info: "",
      url: "/en/things-to-do/calendar-of-events/mystery.html",
    };

    mockFetch.mockResolvedValue({
      ok: true,
      json: async () => makeGBTBResponse([itemWithNoDate]),
    });

    await scrapeGBTB();
    const inserted = (upsertEvents as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(inserted[0].title).toBe("Mystery Event");
    // parseDateRange falls back to today's date when no date pattern is found
    expect(inserted[0].start_time).toBeTruthy();
    expect(inserted[0].source_id).toBe("mystery");
  });

  // PR 4 — Inline autofix migration. Replaces the old `extraction_fallback`
  // flag-and-forget pattern (Issue #4 Solution A): instead of marking the
  // event for the 5:00 SGT cron, the scraper invokes
  // `applyDateAutoFix(event, "gbtb")` directly when the date pipeline
  // returns null.
  it("calls applyDateAutoFix when extractDateTime returns null", async () => {
    const itemWithUnparsableInfo = {
      title: "Mystery Event",
      info: "",
      url: "/en/things-to-do/calendar-of-events/mystery.html",
    };

    mockFetch.mockResolvedValue({
      ok: true,
      json: async () => makeGBTBResponse([itemWithUnparsableInfo]),
    });

    await scrapeGBTB();

    expect(applyDateAutoFix).toHaveBeenCalledTimes(1);
    const [event, source] = vi.mocked(applyDateAutoFix).mock.calls[0];
    expect(source).toBe("gbtb");
    expect(event.title).toBe("Mystery Event");

    const inserted = (upsertEvents as ReturnType<typeof vi.fn>).mock.calls[0][0];
    // No more extraction_fallback stamp — applyDateAutoFix's no-op (in
    // this default-mock path) leaves review_status null.
    expect(inserted[0].review_status ?? null).toBeNull();
  });

  it("propagates start_time / end_time / auto_resolved set by applyDateAutoFix", async () => {
    const itemWithUnparsableInfo = {
      title: "Mystery Event",
      info: "",
      url: "/en/things-to-do/calendar-of-events/mystery.html",
    };

    mockFetch.mockResolvedValue({
      ok: true,
      json: async () => makeGBTBResponse([itemWithUnparsableInfo]),
    });

    // Simulate a confident DeepSeek response: applyDateAutoFix mutates
    // the in-memory event before upsertEvents sees it.
    vi.mocked(applyDateAutoFix).mockImplementationOnce(async (ev) => {
      ev.start_time = "2026-04-18T19:45:00+08:00";
      ev.end_time = "2026-04-18T20:15:00+08:00";
      ev.review_status = "auto_resolved";
    });

    await scrapeGBTB();

    const inserted = (upsertEvents as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(inserted[0].start_time).toBe("2026-04-18T19:45:00+08:00");
    expect(inserted[0].end_time).toBe("2026-04-18T20:15:00+08:00");
    expect(inserted[0].review_status).toBe("auto_resolved");
  });

  it("does NOT call applyDateAutoFix on the 'until X' branch (preserves historical start_time)", async () => {
    // 'Until 30 Jun 2026' takes the long-running-exhibition branch: it
    // checks supabase for an existing start_time and skips the
    // extractDateTime pipeline entirely, so applyDateAutoFix never fires.
    const untilItem = {
      title: "Long Exhibition",
      info: '<span class="gbb-event">Until 30 Jun 2026</span>',
      url: "/en/things-to-do/calendar-of-events/long-exhibition.html",
    };

    mockFetch.mockResolvedValue({
      ok: true,
      json: async () => makeGBTBResponse([untilItem]),
    });

    await scrapeGBTB();

    expect(applyDateAutoFix).not.toHaveBeenCalled();
  });

  it("does NOT call applyDateAutoFix when extractDateTime pipeline succeeds", async () => {
    // Standard date range info text — pipeline returns a valid ScheduleResult,
    // so the scraper takes the happy path and does NOT mark fallback.
    const okItem = {
      title: "Garden Rhapsody",
      info: '<span class="gbb-event">Mon, 04 May 2026</span><span class="gbb-hours">7.45pm - 8.15pm</span>',
      url: "/en/things-to-do/calendar-of-events/garden-rhapsody.html",
    };

    mockFetch.mockResolvedValue({
      ok: true,
      json: async () => makeGBTBResponse([okItem]),
    });

    await scrapeGBTB();
    const inserted = (upsertEvents as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(inserted[0].title).toBe("Garden Rhapsody");
    expect(inserted[0].review_status ?? null).toBeNull();
    expect(applyDateAutoFix).not.toHaveBeenCalled();
  });
});

// The real classifier, text parser and generator read the info text (the
// row's raw_date_text); the note is not part of it.
function occurrenceSummary(row: Record<string, unknown>) {
  const occ = (row._pendingOccurrences ?? []) as { date: string; start_time: string | null }[];
  return {
    is_recurring: row.is_recurring,
    raw_date_text: row.raw_date_text,
    count: occ.length,
    first: occ[0] ?? null,
    last: occ.at(-1) ?? null,
  };
}

describe("scrapeGBTB occurrence integration", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-04-01T04:00:00Z"));
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("sets is_recurring and _pendingOccurrences for recurring events", async () => {
    const recurringItem = {
      title: "Orchid Show",
      info: '<span class="gbb-event">Fri, 1 May - Sun, 30 Jun 2026</span> <span class="gbb-hours">9.00am - 6.00pm</span>',
      url: "/en/things-to-do/calendar-of-events/orchid-show.html",
      note: "Every Friday to Sunday, Orchid exhibition",
    };

    mockFetch.mockResolvedValue({
      ok: true,
      json: async () => makeGBTBResponse([recurringItem]),
    });

    const result = await scrapeGBTB();
    expect(result.found).toBe(1);
    const [row] = (upsertEvents as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(occurrenceSummary(row)).toEqual({
      count: 61,
      first: {
        date: "2026-05-01",
        end_time: "18:00",
        start_time: "09:00",
      },
      is_recurring: true,
      last: {
        date: "2026-06-30",
        end_time: "18:00",
        start_time: "09:00",
      },
      raw_date_text: "Fri, 1 May - Sun, 30 Jun 2026   9.00am - 6.00pm",
    });
  });

  // Botero and four other IMBA Theatre shows: the weekend closes an hour later,
  // and showed the hours of Mon–Thu (#336).
  it("gives the weekend its own opening hours", async () => {
    const item = {
      title: "Botero",
      info: '<span class="gbb-event">Thu, 2 Apr - Sat, 4 Apr 2026</span> <span class="gbb-hours">Mon–Thu: 10.00am - 7.00pm Fri–Sun &amp; PH: 10.00am - 08.00pm</span>',
      url: "/en/things-to-do/calendar-of-events/botero.html",
    };
    mockFetch.mockResolvedValue({ ok: true, json: async () => makeGBTBResponse([item]) });

    await scrapeGBTB();

    const [row] = (upsertEvents as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(row._pendingOccurrences).toEqual([
      { date: "2026-04-02", start_time: "10:00", end_time: "19:00" },
      { date: "2026-04-03", start_time: "10:00", end_time: "20:00" },
      { date: "2026-04-04", start_time: "10:00", end_time: "20:00" },
    ]);
  });

  // PR #487 review: with "closed" in the text the run opened only on the day it
  // names, which is the day that is closed.
  it.each([
    ["Closed on the last Monday of the month"],
    ["Flower Dome is closed for maintenance on Monday"],
    ["Closed for a private event on Sunday"],
    ["Closed on Mondays"],
    ["Closed on 3 & 4 May 2026"],
  ])("keeps a run open every day beside: %s", async (sentence) => {
    const item = {
      title: "Orchid Show",
      info: `<span class="gbb-event">Sat, 2 May - Tue, 5 May 2026</span> <span class="gbb-hours">10.00am - 6.00pm \n ${sentence}</span>`,
      url: "/en/things-to-do/calendar-of-events/orchid-show.html",
    };
    mockFetch.mockResolvedValue({ ok: true, json: async () => makeGBTBResponse([item]) });

    await scrapeGBTB();

    const [row] = (upsertEvents as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(row._pendingOccurrences.map((o: { date: string }) => o.date)).toEqual([
      "2026-05-02",
      "2026-05-03",
      "2026-05-04",
      "2026-05-05",
    ]);
  });

  // The text parser reads weekdays only with a time, so a weekday run with no
  // hours is marked recurring and gets no sessions (persistPendingOccurrences
  // then demotes it). The mocked version of this test had the parser return
  // weekdays and no time, a result the real parser never gives.
  it("marks a weekday run with no hours recurring but gives it no sessions", async () => {
    const recurringItem = {
      title: "Nature Walk",
      info: '<span class="gbb-event">Every Sat & Sun, 1 - 30 Jun 2026</span>',
      url: "/en/things-to-do/calendar-of-events/nature-walk.html",
      note: "Every Saturday and Sunday",
    };

    mockFetch.mockResolvedValue({
      ok: true,
      json: async () => makeGBTBResponse([recurringItem]),
    });

    const result = await scrapeGBTB();
    expect(result.found).toBe(1);
    const [row] = (upsertEvents as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(occurrenceSummary(row)).toEqual({
      count: 0,
      first: null,
      is_recurring: true,
      last: null,
      raw_date_text: "Every Sat & Sun, 1 - 30 Jun 2026",
    });
  });

  // An ordinal is the one weekday that the parser reads without a time.
  it("gives an ordinal weekday with no hours its days of the run, without hours", async () => {
    const item = {
      title: "Nature Walk",
      info: '<span class="gbb-event">Sat, 2 May - Sun, 31 May 2026</span> every last Saturday of the month',
      url: "/en/things-to-do/calendar-of-events/nature-walk.html",
    };
    mockFetch.mockResolvedValue({ ok: true, json: async () => makeGBTBResponse([item]) });

    await scrapeGBTB();

    const [row] = vi.mocked(upsertEvents).mock.calls[0][0];
    expect(row.is_recurring).toBe(true);
    expect(row._pendingOccurrences).toEqual(
      ["02", "09", "16", "23", "30"].map((day) => ({
        date: `2026-05-${day}`,
        start_time: null,
        end_time: null,
      })),
    );
  });

  it("does not set is_recurring for a single evening", async () => {
    const singleItem = {
      title: "One Night Concert",
      info: '<span class="gbb-event">20 May 2026</span> <span class="gbb-hours">7.00pm - 9.00pm</span>',
      url: "/en/things-to-do/calendar-of-events/concert.html",
    };

    mockFetch.mockResolvedValue({
      ok: true,
      json: async () => makeGBTBResponse([singleItem]),
    });

    const result = await scrapeGBTB();
    expect(result.found).toBe(1);
    const inserted = (upsertEvents as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(inserted[0].is_recurring).toBeUndefined();
    expect((inserted[0] as Record<string, unknown>)._pendingOccurrences).toBeUndefined();
  });
});

describe("slugFromUrl", () => {
  it("extracts slug from a standard GBTB page path", () => {
    expect(slugFromUrl("/en/things-to-do/calendar-of-events/sakura.html")).toBe("sakura");
  });

  it("strips .html extension", () => {
    expect(slugFromUrl("/en/events/mid-autumn.html")).toBe("mid-autumn");
  });

  it("returns last path segment for paths without .html", () => {
    expect(slugFromUrl("/en/things-to-do/calendar-of-events/some-event")).toBe("some-event");
  });

  it("handles single segment path", () => {
    expect(slugFromUrl("/sakura.html")).toBe("sakura");
  });

  it("handles path with trailing slash segments filtered out", () => {
    expect(slugFromUrl("/en/events/night-lights.html")).toBe("night-lights");
  });

  it("falls back to sanitized string when path segments are empty", () => {
    // An empty string yields no segments after filter(Boolean), so pop() returns undefined
    // Then fallback: replace non-alphanumeric with dash, slice to 80
    const result = slugFromUrl("");
    expect(typeof result).toBe("string");
  });
});

/**
 * #71: a rejected listing request returned `found: 0` (or kept the pages
 * already read) after only a console line, so the digest's "Fetch failures"
 * block stayed empty and an outage read like a quiet day — the
 * `catch { return null }` shape CLAUDE.md rule 2 forbids.
 */
describe("scrapeGBTB — listing fetch failures must reach the digest", () => {
  beforeEach(() => {
    mockFetch.mockReset();
    resetFetchFailures();
  });

  it("records a non-OK listing response", async () => {
    mockFetch.mockResolvedValue({ ok: false, status: 500 });

    const result = await scrapeGBTB();
    expect(result).toEqual({ found: 0, created: 0, updated: 0 });
    expect(upsertEvents).not.toHaveBeenCalled();

    const [f, ...rest] = drainFetchFailures();
    expect(rest).toHaveLength(0);
    expect(f).toMatchObject({ source: "gbtb", status: 500 });
    expect(f.url).toContain("calendar-of-events");
  });

  it("records a thrown listing error (timeout / DNS)", async () => {
    mockFetch.mockRejectedValue(new Error("socket hang up"));

    const result = await scrapeGBTB();
    expect(result).toEqual({ found: 0, created: 0, updated: 0 });
    expect(upsertEvents).not.toHaveBeenCalled();

    const [f] = drainFetchFailures();
    expect(f).toMatchObject({ source: "gbtb", error: expect.stringContaining("socket hang up") });
    expect(f.status).toBeUndefined();
  });

  it("records a later page's failure even though page 1 succeeded", async () => {
    let listingCalls = 0;
    mockFetch.mockImplementation(async (url: string) => {
      if (!url.includes("calendar-of-events/_jcr_content")) {
        return { ok: true, text: async () => "<html></html>" };
      }
      listingCalls++;
      if (listingCalls === 1) {
        return {
          ok: true,
          json: async () =>
            makeGBTBResponse([sampleItems[0]], { totalPages: 2, currentPageNum: 1 }),
        };
      }
      return { ok: false, status: 503 };
    });

    const result = await scrapeGBTB();
    expect(result.found).toBe(1);

    const [f] = drainFetchFailures();
    expect(f).toMatchObject({ source: "gbtb", status: 503 });
    expect(f.url).toContain(".page.p2.");
  });
});

/**
 * #71 review: the listing answering 200 with a body that is not JSON (a WAF or
 * challenge page, a maintenance page, a moved endpoint) is a parse break, not
 * an access failure. Filing it under "Fetch failures" told the operator the
 * site refused us, and the two need opposite fixes (CLAUDE.md rule 2).
 */
describe("scrapeGBTB — a 200 with a non-JSON body is a structure break, not a fetch failure", () => {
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

    const result = await scrapeGBTB();
    expect(result.found).toBe(0);

    expect(drainFetchFailures()).toEqual([]);
    const warnings = drainStructureWarnings().filter((w) => w.source === "gbtb");
    expect(warnings).toHaveLength(1);
    expect(warnings[0].detail).toMatch(/not JSON/);
    expect(warnings[0].sample).toContain("<!DOCTYPE");
  });
});

/** #574: a failed event page was skipped without a word. */
describe("scrapeGBTB, an event page that fails to load", () => {
  beforeEach(() => {
    mockFetch.mockReset();
    vi.mocked(upsertEvents).mockClear();
    resetFetchFailures();
  });

  const items = Array.from({ length: 12 }, (_, i) => ({
    title: `Flower Show ${i}`,
    info: '<span class="gbb-event">Fri, 5 Mar 2027</span>',
    url: `/en/things-to-do/calendar-of-events/flower-show-${i}.html`,
  }));

  it("is watched when it is one of many, and leaves the other prices and its own stored one alone", async () => {
    mockFetch.mockImplementation(async (url: string) => {
      if (url.includes("_jcr_content")) return Response.json(makeGBTBResponse(items));
      if (url.endsWith("flower-show-3.html")) return new Response("", { status: 500 });
      return new Response("<p>Admission From $12</p>");
    });
    await scrapeGBTB();

    expect(drainFetchFailures()).toMatchObject([
      { source: "gbtb", status: 500, count: 1, scattered: { checked: 12 } },
    ]);
    const rows = vi.mocked(upsertEvents).mock.calls[0][0];
    expect(rows.map((row) => row.price_min ?? "none")).toEqual(
      items.map((_, i) => (i === 3 ? "none" : 12)),
    );
    // A row without the key keeps the price in the database.
    expect(rows[3]).not.toHaveProperty("price_min");
  });
});

/**
 * #88: an `info` with hours and a location but no day ("Ongoing", "Daily")
 * was written as today's UTC date. The daily scrape runs at 03:00 SGT, when the
 * UTC date is still yesterday, so the row had ended before it was written. Live
 * row: "Cloud Forest featuring Jurassic World: The Experience", written
 * 2026-12-20 03:01 SGT as 19 Dec 09:00–21:00.
 */
// The daily scrape runs at 03:00 SGT, when the UTC date is still yesterday.
const AT_0300_SGT_20_DEC = new Date("2026-12-19T19:00:00Z");

function listOne(info: string): void {
  mockFetch.mockImplementation(async (url: string) => {
    if (!url.includes("calendar-of-events/_jcr_content")) {
      return { ok: true, text: async () => "<html></html>" };
    }
    return {
      ok: true,
      json: async () =>
        makeGBTBResponse([
          {
            title: "Cloud Forest featuring Jurassic World: The Experience",
            info,
            url: "/en/things-to-do/calendar-of-events/jurassic-world.html",
          },
        ]),
    };
  });
}

describe("scrapeGBTB — an info text with no readable day", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(AT_0300_SGT_20_DEC);
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  // DeepSeek could only answer this from the clock, and its answer is cached
  // for 60 days, so from day 2 the row would have ended again. A "no day"
  // answer would put the row in /admin/review on every run.
  it("names no day: placed on the SGT date with its hours, without DeepSeek", async () => {
    listOne(
      '<span class="gbb-event">Ongoing</span> <span class="gbb-hours">9.00am - 9.00pm</span> <span class="gbb-location">Cloud Forest</span>',
    );

    await scrapeGBTB();

    expect(applyDateAutoFix).not.toHaveBeenCalled();
    const [row] = vi.mocked(upsertEvents).mock.calls[0][0];
    expect(new Date(row.start_time).toISOString()).toBe(
      new Date("2026-12-20T09:00:00+08:00").toISOString(),
    );
    expect(new Date(row.end_time!).toISOString()).toBe(
      new Date("2026-12-20T21:00:00+08:00").toISOString(),
    );
    expect(row.review_status).toBeUndefined();
  });

  it("names a day the parser cannot read: asks DeepSeek, held on the SGT date meanwhile", async () => {
    listOne(
      '<span class="gbb-event">Sat, 13 Mar</span> <span class="gbb-hours">10.00am - 12.00pm</span> <span class="gbb-location">Flower Dome</span>',
    );

    await scrapeGBTB();

    expect(applyDateAutoFix).toHaveBeenCalledTimes(1);
    expect(vi.mocked(applyDateAutoFix).mock.calls[0][1]).toBe("gbtb");
    const [row] = vi.mocked(upsertEvents).mock.calls[0][0];
    expect(new Date(row.start_time).toISOString()).toBe(
      new Date("2026-12-20T00:00:00+08:00").toISOString(),
    );
    expect(row.end_time).toBeNull();
  });
});

// #121: on Sunday the Saturday session has ended, so the row is next week's.
describe("scrapeGBTB — an 'Every <weekday>' info text at the 03:00 SGT scrape", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(AT_0300_SGT_20_DEC);
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("writes yesterday's weekday as next week's session, not one already over", async () => {
    listOne(
      '<span class="gbb-event">Every Sat</span> <span class="gbb-hours">10.00am - 12.00pm</span> <span class="gbb-location">Supertree Grove</span>',
    );

    await scrapeGBTB();

    const [row] = vi.mocked(upsertEvents).mock.calls[0][0];
    expect(new Date(row.start_time).toISOString()).toBe(
      new Date("2026-12-26T10:00:00+08:00").toISOString(),
    );
    expect(new Date(row.end_time!).toISOString()).toBe(
      new Date("2026-12-26T12:00:00+08:00").toISOString(),
    );
  });
});

describe("scrapeGBTB — occurrence dates", () => {
  // A date-only row starts and ends at SGT midnight, which is 16:00 UTC the day
  // before. Read as a UTC date, the occurrences began a day early and lost the
  // last day.
  // With no dates in its text, the run's sessions fall in the SGT days of the
  // row's start and end. The session is 06:00-07:30 SGT on Sat 4 Apr, which is
  // 22:00-23:30 UTC on Fri 3 Apr: reading the start as a UTC date adds Friday's
  // session, already over, and reading the end as one leaves no session.
  it("falls back to the SGT dates of the row's start and end", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    // 05:00 SGT on Saturday 4 April: the next session is that morning.
    vi.setSystemTime(new Date("2026-04-03T21:00:00Z"));
    mockFetch.mockResolvedValue({
      ok: true,
      json: async () =>
        makeGBTBResponse([
          {
            title: "Orchid Show",
            info: '<span class="gbb-event">Every Fri &amp; Sat</span> <span class="gbb-hours">6.00am - 7.30am</span> <span class="gbb-location">Flower Dome</span>',
            url: "/en/things-to-do/calendar-of-events/orchid-show.html",
          },
        ]),
    });

    await scrapeGBTB();
    vi.useRealTimers();

    const [row] = (upsertEvents as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect({ start: row.start_time, end: row.end_time, ...occurrenceSummary(row) }).toEqual({
      count: 1,
      end: "2026-04-04T07:30:00+08:00",
      first: {
        date: "2026-04-04",
        end_time: "07:30",
        start_time: "06:00",
      },
      is_recurring: true,
      last: {
        date: "2026-04-04",
        end_time: "07:30",
        start_time: "06:00",
      },
      raw_date_text: "Every Fri &amp; Sat   6.00am - 7.30am   Flower Dome",
      start: "2026-04-04T06:00:00+08:00",
    });
  });

  // #399: such a row ends at midnight after its last night, the day after it.
  it.each([
    ["Every Thurs", 1, "2026-04-02"],
    ["27 November 2026 - 3 January 2027", 38, "2027-01-03"],
  ])("gives '%s' open till midnight no session after its last night", async (day, count, last) => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-04-01T04:00:00Z"));
    listOne(
      `<span class="gbb-event">${day}</span> <span class="gbb-hours">6.30pm - 12.00am</span> <span class="gbb-location">Bayfront Plaza</span>`,
    );

    await scrapeGBTB();
    vi.useRealTimers();

    const [row] = (upsertEvents as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(occurrenceSummary(row)).toMatchObject({
      count,
      last: { date: last, start_time: "18:30", end_time: "00:00" },
    });
  });
});
