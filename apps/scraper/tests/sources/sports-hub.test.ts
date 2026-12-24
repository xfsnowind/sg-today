import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("../../src/lib/store/supabase.js", () => ({
  supabase: {
    from: () => ({
      select: () => ({
        eq: () => ({
          eq: () => ({
            single: () => Promise.resolve({ data: null }),
          }),
          // These cards reach the source through a fallback parser, which writes only rows
          // that are stored (#293). Here every one is.
          in: (_column: string, ids: string[]) =>
            Promise.resolve({ data: ids.map((source_id) => ({ source_id })), error: null }),
        }),
      }),
    }),
  },
}));
vi.mock("../../src/lib/store/upsert.js", () => ({
  upsertEvents: vi.fn().mockResolvedValue({ created: 0, updated: 0 }),
  upsertOccurrences: vi.fn().mockResolvedValue({ created: 0 }),
}));
// PR 4: mock applyDateAutoFix at the source-test boundary so the
// sportshub scraper test verifies call shape, not the inline-autofix
// behaviour (covered by tests/lib/backstops.test.ts).
vi.mock("../../src/lib/autofix/date-backstop.js", () => ({
  applyDateAutoFix: vi.fn().mockResolvedValue(undefined),
}));

const mockShouldGenerate = vi.fn().mockReturnValue(false);
const mockParseOccurrenceText = vi.fn().mockReturnValue(null);
const mockGenerateOccurrences = vi.fn().mockReturnValue([]);

vi.mock("../../src/lib/occurrences/occurrence-classifier.js", () => ({
  shouldGenerateOccurrences: (...args: unknown[]) => mockShouldGenerate(...args),
}));
vi.mock("../../src/lib/occurrences/occurrence-text-parser.js", () => ({
  parseOccurrenceText: (...args: unknown[]) => mockParseOccurrenceText(...args),
}));
vi.mock("../../src/lib/occurrences/occurrence-generator.js", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("../../src/lib/occurrences/occurrence-generator.js")>();
  return {
    ...actual,
    generateOccurrences: (...args: unknown[]) => mockGenerateOccurrences(...args),
  };
});

const mockExtractDateTime = vi.fn();
const mockScheduleToISO = vi.fn();
vi.mock("../../src/lib/dates/date-handler.js", () => ({
  extractDateTime: (...args: unknown[]) => mockExtractDateTime(...args),
  scheduleToISO: (...args: unknown[]) => mockScheduleToISO(...args),
}));

const mockFetch = vi.fn();
vi.stubGlobal("fetch", mockFetch);

import { upsertEvents } from "../../src/lib/store/upsert.js";
import { applyDateAutoFix } from "../../src/lib/autofix/date-backstop.js";
import {
  scrapeSportsHub,
  resolveUrl,
  slugFromHref,
  parseEventCards,
} from "../../src/sources/sports-hub.js";

/**
 * Generates a realistic Sports Hub / Kallang event card HTML.
 * Card structure follows the <div class="event-card col-lg-4"> pattern.
 */
function makeSportsHubCard(opts: {
  href: string;
  title: string;
  date: string;
  location?: string;
  description?: string;
  imageUrl?: string;
  category?: string;
}): string {
  const imgTag = opts.imageUrl
    ? `<a class="event-card__link" href="${opts.href}"><img class="event-card__img" src="${opts.imageUrl}" alt="${opts.title}"></a>`
    : "";
  const locTag = opts.location ? `<div class="event-card__location">${opts.location}</div>` : "";
  const descTag = opts.description ? `<div class="event-card__desc">${opts.description}</div>` : "";
  const catTag = opts.category ? `<span class="tags__item events">${opts.category}</span>` : "";

  return `
    <div class="event-card col-lg-4">
      <div class="event-card__banner">
        ${catTag}
        ${imgTag}
      </div>
      <div class="event-card__body">
        <a class="event-card__title" href="${opts.href}">${opts.title}</a>
        ${locTag}
        <div class="event-card__time">${opts.date}</div>
        ${descTag}
      </div>
    </div>
  `;
}

function makeSportsHubPage(cards: string[]): string {
  return `
    <html><body>
      <div class="events-listing">
        ${cards.join("\n")}
      </div>
    </body></html>
  `;
}

/**
 * `isListingUrl` — the scraper's listing fetch(es) vs. its per-event detail
 * fetches. Added 2026-08-24 with the AEM listing migration: these tests used
 * to distinguish the two positionally (`callCount === 2` was "the empty second
 * listing page"), but the AEM path issues ONE listing request instead of three,
 * so the positional stub silently swallowed the first DETAIL fetch and every
 * enrichment assertion in this file went red without the enrichment code
 * having changed. Matching on the URL is what the tests actually mean.
 */
function isListingUrl(url: unknown): boolean {
  return typeof url === "string" && /\/events(?:\.html)?(?:\?|$)/.test(url);
}

const sampleCards = [
  makeSportsHubCard({
    href: "/events/coldplay-live-2026",
    title: "Coldplay: Music of the Spheres World Tour",
    date: "31 Jan 2026 - 2 Feb 2026",
    location: "National Stadium",
    description: "Coldplay returns to Singapore for 3 nights of music",
    imageUrl: "/sites/default/files/coldplay-banner.jpg",
    category: "Concerts",
  }),
  makeSportsHubCard({
    href: "/events/hsbc-rugby-sevens-2026",
    title: "HSBC Singapore Rugby Sevens",
    date: "4 Apr 2026",
    location: "National Stadium",
    description: "World class rugby action returns to Singapore",
    imageUrl: "/sites/default/files/rugby-sevens.jpg",
    category: "Sports",
  }),
];

beforeEach(() => {
  vi.clearAllMocks();
  // Default: extractDateTime returns null (no pipeline match)
  mockExtractDateTime.mockResolvedValue(null);
  mockScheduleToISO.mockReturnValue(null);
});

describe("scrapeSportsHub", () => {
  it("scrapes events successfully and calls upsertEvents with correct shape", async () => {
    let callCount = 0;
    mockFetch.mockImplementation(async (_url: string) => {
      callCount++;
      // First page returns cards, second page returns empty
      if (callCount === 1) {
        return { ok: true, text: async () => makeSportsHubPage(sampleCards) };
      }
      return { ok: true, text: async () => "<html><body>empty</body></html>" };
    });

    const result = await scrapeSportsHub();

    expect(result.found).toBe(2);
    expect(upsertEvents).toHaveBeenCalledTimes(1);

    const inserted = (upsertEvents as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(inserted).toHaveLength(2);

    // Verify first event shape
    const ev1 = inserted[0];
    expect(ev1.title).toBe("Coldplay: Music of the Spheres World Tour");
    expect(ev1.source).toBe("sportshub");
    expect(ev1.source_id).toBe("coldplay-live-2026");
    expect(ev1.start_time).toContain("2026-01-31");
    expect(ev1.end_time).toContain("2026-02-02");
    expect(ev1.is_free).toBe(false);
    expect(ev1.is_sold_out).toBe(false);
    expect(ev1.image_url).toContain("coldplay-banner.jpg");
    expect(ev1.source_url).toContain("thekallang.com.sg");
    expect(ev1.ticket_url).toBe(ev1.source_url);
    expect(ev1.description).toContain("Coldplay");
    expect(ev1.raw_date_text).toBe("31 Jan 2026 - 2 Feb 2026");
    expect(Array.isArray(ev1.category)).toBe(true);

    // Verify second event — single date
    const ev2 = inserted[1];
    expect(ev2.title).toBe("HSBC Singapore Rugby Sevens");
    expect(ev2.source_id).toBe("hsbc-rugby-sevens-2026");
    expect(ev2.start_time).toContain("2026-04-04");
    expect(ev2.end_time).toBeNull();
  });

  it("returns zeros when no events found", async () => {
    mockFetch.mockResolvedValue({
      ok: true,
      text: async () => "<html><body><p>No events available</p></body></html>",
    });

    const result = await scrapeSportsHub();

    expect(result).toEqual({ found: 0, created: 0, updated: 0 });
    expect(upsertEvents).not.toHaveBeenCalled();
  });

  it("handles HTTP error gracefully", async () => {
    mockFetch.mockResolvedValue({
      ok: false,
      status: 500,
    });

    const result = await scrapeSportsHub();

    expect(result).toEqual({ found: 0, created: 0, updated: 0 });
    expect(upsertEvents).not.toHaveBeenCalled();
  });

  it("handles network failure gracefully", async () => {
    mockFetch.mockRejectedValue(new Error("ECONNREFUSED"));

    const result = await scrapeSportsHub();

    expect(result).toEqual({ found: 0, created: 0, updated: 0 });
    expect(upsertEvents).not.toHaveBeenCalled();
  });

  it("deduplicates events across pages", async () => {
    const duplicateCard = makeSportsHubCard({
      href: "/events/dup-event",
      title: "Duplicate Event",
      date: "10 May 2026",
      imageUrl: "/sites/default/files/dup.jpg",
    });
    const page = makeSportsHubPage([duplicateCard]);

    let callCount = 0;
    mockFetch.mockImplementation(async () => {
      callCount++;
      if (callCount <= 2) {
        return { ok: true, text: async () => page };
      }
      return { ok: true, text: async () => "<html><body>empty</body></html>" };
    });

    const result = await scrapeSportsHub();

    // Should only have 1 event despite appearing on multiple pages
    expect(result.found).toBe(1);
  });

  // PR 4 — Inline autofix migration. Replaces the old `extraction_fallback`
  // flag-and-forget pattern (Issue #4 Solution A). The scraper now invokes
  // `applyDateAutoFix(event, "sportshub")` directly when the date pipeline
  // returns null and raw_date_text is present.
  it("calls applyDateAutoFix when extractDateTime returns null", async () => {
    let callCount = 0;
    mockFetch.mockImplementation(async () => {
      callCount++;
      if (callCount === 1) return { ok: true, text: async () => makeSportsHubPage(sampleCards) };
      return { ok: true, text: async () => "<html><body>empty</body></html>" };
    });

    await scrapeSportsHub();

    // Both sample cards have raw_date_text, so applyDateAutoFix should
    // be called for each (default mock: extractDateTime returns null).
    expect(applyDateAutoFix).toHaveBeenCalledTimes(2);
    const calls = vi.mocked(applyDateAutoFix).mock.calls;
    for (const [event, source] of calls) {
      expect(source).toBe("sportshub");
      expect(event.raw_date_text).toBeTruthy();
    }

    const inserted = (upsertEvents as ReturnType<typeof vi.fn>).mock.calls[0][0];
    // No more extraction_fallback stamp — applyDateAutoFix's default mock
    // is a no-op so review_status stays null.
    expect(inserted[0].review_status ?? null).toBeNull();
    expect(inserted[1].review_status ?? null).toBeNull();
  });

  it("propagates start_time / end_time / auto_resolved set by applyDateAutoFix", async () => {
    let callCount = 0;
    mockFetch.mockImplementation(async () => {
      callCount++;
      if (callCount === 1)
        return { ok: true, text: async () => makeSportsHubPage([sampleCards[0]]) };
      return { ok: true, text: async () => "<html><body>empty</body></html>" };
    });

    vi.mocked(applyDateAutoFix).mockImplementationOnce(async (ev) => {
      ev.start_time = "2026-04-04T20:00:00+08:00";
      ev.end_time = "2026-04-04T22:30:00+08:00";
      ev.review_status = "auto_resolved";
    });

    await scrapeSportsHub();

    const inserted = (upsertEvents as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(inserted[0].start_time).toBe("2026-04-04T20:00:00+08:00");
    expect(inserted[0].end_time).toBe("2026-04-04T22:30:00+08:00");
    expect(inserted[0].review_status).toBe("auto_resolved");
  });

  it("does NOT call applyDateAutoFix when the pipeline resolves a REAL time", async () => {
    // The pipeline must yield a real (non-midnight) time to suppress the
    // deferred autofix fallback. A midnight pipeline result is NOT a resolved
    // time and still falls through (covered by the next test).
    let callCount = 0;
    mockFetch.mockImplementation(async () => {
      callCount++;
      if (callCount === 1)
        return { ok: true, text: async () => makeSportsHubPage([sampleCards[1]]) };
      return { ok: true, text: async () => "<html><body>empty</body></html>" };
    });

    mockExtractDateTime.mockResolvedValueOnce({
      start: "19:00",
      end: null,
      date: "2026-04-04",
      endDate: null,
    });
    mockScheduleToISO.mockReturnValueOnce(["2026-04-04T19:00:00+08:00", null]);

    await scrapeSportsHub();
    const inserted = (upsertEvents as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(inserted[0].review_status ?? null).toBeNull();
    expect(applyDateAutoFix).not.toHaveBeenCalled();
  });

  it("DOES call applyDateAutoFix when the pipeline result is still midnight (no real time)", async () => {
    // Regression for audit 2026-06-23: a midnight pipeline result + a detail
    // page with no time signal must still reach the deferred autofix fallback.
    let callCount = 0;
    mockFetch.mockImplementation(async () => {
      callCount++;
      if (callCount === 1)
        return { ok: true, text: async () => makeSportsHubPage([sampleCards[1]]) };
      return { ok: true, text: async () => "<html><body>no time</body></html>" };
    });

    mockExtractDateTime.mockResolvedValueOnce({
      start: "00:00",
      end: null,
      date: "2026-04-04",
      endDate: null,
    });
    mockScheduleToISO.mockReturnValueOnce(["2026-04-04T00:00:00+08:00", null]);

    await scrapeSportsHub();
    expect(applyDateAutoFix).toHaveBeenCalledTimes(1);
    expect(vi.mocked(applyDateAutoFix).mock.calls[0][1]).toBe("sportshub");
  });

  it("skips events without parseable dates", async () => {
    const neDateCard = makeSportsHubCard({
      href: "/events/no-date",
      title: "Event Without Date",
      date: "TBC",
      imageUrl: "/sites/default/files/nodate.jpg",
    });
    const validCard = makeSportsHubCard({
      href: "/events/valid-event",
      title: "Valid Event",
      date: "15 May 2026",
      imageUrl: "/sites/default/files/valid.jpg",
    });
    const page = makeSportsHubPage([neDateCard, validCard]);

    let callCount = 0;
    mockFetch.mockImplementation(async () => {
      callCount++;
      if (callCount === 1) {
        return { ok: true, text: async () => page };
      }
      return { ok: true, text: async () => "<html><body>empty</body></html>" };
    });

    const result = await scrapeSportsHub();

    // Only the valid event should be included
    expect(result.found).toBe(1);
    const inserted = (upsertEvents as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(inserted[0].title).toBe("Valid Event");
  });

  it("enriches midnight-UTC events with detail page show times", async () => {
    // Event with a date but no time -> midnight UTC
    const midnightCard = makeSportsHubCard({
      href: "/events/concert-2026",
      title: "Night Concert",
      date: "15 May 2026",
      imageUrl: "/sites/default/files/concert.jpg",
    });
    const page = makeSportsHubPage([midnightCard]);

    let callCount = 0;
    mockFetch.mockImplementation(async (url: string) => {
      callCount++;
      if (callCount === 1) {
        return { ok: true, text: async () => page };
      }
      // Empty second page
      if (callCount === 2 && isListingUrl(url)) {
        return { ok: true, text: async () => "<html><body>empty</body></html>" };
      }
      // Detail page fetch for enrichment
      if (typeof url === "string" && url.includes("concert-2026")) {
        return {
          ok: true,
          text: async () =>
            "<html><body>DOORS OPEN TIME: 6:30 PM. Show starts at 7:30 PM</body></html>",
        };
      }
      return { ok: false, status: 404 };
    });

    const result = await scrapeSportsHub();

    expect(result.found).toBe(1);
    const inserted = (upsertEvents as ReturnType<typeof vi.fn>).mock.calls[0][0];
    // Should be enriched with show time from detail page
    expect(inserted[0].start_time).toContain("19:30:00+08:00");
  });

  // Audit 2026-06-23: the digest reported sportshub concerts at midnight + a
  // daily wall of I8 "Rule Save Failures", even though the DB rows ended up
  // correct (20:00). Root cause: applyDateAutoFix (DeepSeek) ran on the
  // date-only card text BEFORE detail enrichment, producing a midnight
  // answer + a midnight rule that I8 rightly rejected — pure waste, because
  // the authoritative detail-page JSON-LD supplies the real time anyway.
  // Fix: detail enrichment runs first; applyDateAutoFix is the LAST-RESORT
  // fallback, invoked only for events that STILL lack a real clock time
  // after enrichment.
  it("does NOT call applyDateAutoFix when detail JSON-LD supplies the time (no wasteful DeepSeek / I8 noise)", async () => {
    const card = makeSportsHubCard({
      href: "/events/exo-2026",
      title: "EXO PLANET #6",
      date: "24 & 26 Jul 2026, Friday & Sunday", // date-only, no time
      imageUrl: "/sites/default/files/exo.jpg",
    });
    const page = makeSportsHubPage([card]);
    const detailJsonLd = `<html><head><script type="application/ld+json">${JSON.stringify({
      "@type": "MusicEvent",
      name: "EXO PLANET #6",
      startDate: "2026-07-24T20:00:00+08:00",
      endDate: "2026-07-26T22:00:00+08:00",
    })}</script></head><body>EXO</body></html>`;

    let callCount = 0;
    mockFetch.mockImplementation(async (url: string) => {
      callCount++;
      if (callCount === 1) return { ok: true, text: async () => page };
      if (callCount === 2 && isListingUrl(url))
        return { ok: true, text: async () => "<html><body>empty</body></html>" };
      if (typeof url === "string" && url.includes("exo-2026")) {
        return { ok: true, text: async () => detailJsonLd };
      }
      return { ok: false, status: 404 };
    });

    await scrapeSportsHub();

    // Enrichment resolved the time → autofix must NOT have run.
    expect(applyDateAutoFix).not.toHaveBeenCalled();
    const inserted = (upsertEvents as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(inserted[0].start_time).toBe("2026-07-24T20:00:00+08:00");
  });

  it("STILL calls applyDateAutoFix as fallback when detail page has no time signal", async () => {
    const card = makeSportsHubCard({
      href: "/events/mystery-2026",
      title: "Mystery Event",
      date: "15 May 2026", // date-only
      imageUrl: "/sites/default/files/m.jpg",
    });
    const page = makeSportsHubPage([card]);

    let callCount = 0;
    mockFetch.mockImplementation(async () => {
      callCount++;
      if (callCount === 1) return { ok: true, text: async () => page };
      // every subsequent fetch (page 2 + detail) has no time signal
      return { ok: true, text: async () => "<html><body>no time here</body></html>" };
    });

    await scrapeSportsHub();

    // Detail page gave no time → event still at midnight → autofix fallback fires.
    expect(applyDateAutoFix).toHaveBeenCalledTimes(1);
    expect(vi.mocked(applyDateAutoFix).mock.calls[0][1]).toBe("sportshub");
  });

  it("enriches midnight-UTC events with Strategy 2: daily operating hours", async () => {
    const midnightCard = makeSportsHubCard({
      href: "/events/exhibition-2026",
      title: "Dinosaur Exhibition",
      date: "15 May 2026",
      imageUrl: "/sites/default/files/dino.jpg",
    });
    const page = makeSportsHubPage([midnightCard]);

    let callCount = 0;
    mockFetch.mockImplementation(async (url: string) => {
      callCount++;
      if (callCount === 1) {
        return { ok: true, text: async () => page };
      }
      if (callCount === 2 && isListingUrl(url)) {
        return { ok: true, text: async () => "<html><body>empty</body></html>" };
      }
      // Detail page with operating hours (no DOORS OPEN section)
      if (typeof url === "string" && url.includes("exhibition-2026")) {
        return {
          ok: true,
          text: async () => "<html><body>Open daily 11:00AM - 10:00PM. Come visit!</body></html>",
        };
      }
      return { ok: false, status: 404 };
    });

    const result = await scrapeSportsHub();

    expect(result.found).toBe(1);
    const inserted = (upsertEvents as ReturnType<typeof vi.fn>).mock.calls[0][0];
    // Strategy 2 should set start_time to 11:00 SGT
    expect(inserted[0].start_time).toContain("11:00:00+08:00");
  });

  it("enriches Strategy 2 with end_time when event has end_time", async () => {
    // Event with a date range -> has end_time, midnight UTC on both
    const rangeCard = makeSportsHubCard({
      href: "/events/fair-2026",
      title: "Sports Fair",
      date: "15 May 2026 - 20 May 2026",
      imageUrl: "/sites/default/files/fair.jpg",
    });
    const page = makeSportsHubPage([rangeCard]);

    let callCount = 0;
    mockFetch.mockImplementation(async (url: string) => {
      callCount++;
      if (callCount === 1) {
        return { ok: true, text: async () => page };
      }
      if (callCount === 2 && isListingUrl(url)) {
        return { ok: true, text: async () => "<html><body>empty</body></html>" };
      }
      // Detail page with operating hours
      if (typeof url === "string" && url.includes("fair-2026")) {
        return {
          ok: true,
          text: async () => "<html><body>Operating Hours: 10:00AM - 9:00PM daily.</body></html>",
        };
      }
      return { ok: false, status: 404 };
    });

    const result = await scrapeSportsHub();

    expect(result.found).toBe(1);
    const inserted = (upsertEvents as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(inserted[0].start_time).toContain("10:00:00+08:00");
    // end_time should be enriched with closing time
    expect(inserted[0].end_time).toContain("21:00:00+08:00");
  });

  it("enriches midnight-UTC events with Strategy 3: 'held/scheduled at Xpm'", async () => {
    const midnightCard = makeSportsHubCard({
      href: "/events/gala-2026",
      title: "Charity Gala",
      date: "20 May 2026",
      imageUrl: "/sites/default/files/gala.jpg",
    });
    const page = makeSportsHubPage([midnightCard]);

    let callCount = 0;
    mockFetch.mockImplementation(async (url: string) => {
      callCount++;
      if (callCount === 1) {
        return { ok: true, text: async () => page };
      }
      if (callCount === 2 && isListingUrl(url)) {
        return { ok: true, text: async () => "<html><body>empty</body></html>" };
      }
      // Detail page with "happening at ... at Xpm" text (no DOORS OPEN, no operating hours range)
      if (typeof url === "string" && url.includes("gala-2026")) {
        return {
          ok: true,
          text: async () =>
            "<html><body>This event is happening at the National Stadium at 8pm. Don't miss it!</body></html>",
        };
      }
      return { ok: false, status: 404 };
    });

    const result = await scrapeSportsHub();

    expect(result.found).toBe(1);
    const inserted = (upsertEvents as ReturnType<typeof vi.fn>).mock.calls[0][0];
    // Strategy 3 should set start_time to 20:00 SGT
    expect(inserted[0].start_time).toContain("20:00:00+08:00");
  });

  it("handles enrichment fetch failure gracefully (catch block)", async () => {
    const midnightCard = makeSportsHubCard({
      href: "/events/crash-2026",
      title: "Crash Event",
      date: "25 May 2026",
      imageUrl: "/sites/default/files/crash.jpg",
    });
    const page = makeSportsHubPage([midnightCard]);

    let callCount = 0;
    mockFetch.mockImplementation(async (url: string) => {
      callCount++;
      if (callCount === 1) {
        return { ok: true, text: async () => page };
      }
      if (callCount === 2 && isListingUrl(url)) {
        return { ok: true, text: async () => "<html><body>empty</body></html>" };
      }
      // Detail page fetch throws an error
      if (typeof url === "string" && url.includes("crash-2026")) {
        throw new Error("Connection reset");
      }
      return { ok: false, status: 404 };
    });

    const result = await scrapeSportsHub();

    // Should still succeed — error caught silently
    expect(result.found).toBe(1);
    const inserted = (upsertEvents as ReturnType<typeof vi.fn>).mock.calls[0][0];
    // start_time should remain unchanged (midnight UTC)
    expect(inserted[0].start_time).toContain("2026-05-25");
  });

  // ----------------------------------------------------------------
  // Audit 2026-06-21 — P0a: sportshub T+1 timezone bug.
  // When applyDateAutoFix writes start_time = "<date>T00:00:00+08:00"
  // (SGT-midnight literal), the subsequent mergeDateWithTime helper
  // used getUTCHours/Minutes on that value (= 16, 0) and wrote a
  // literal Z, producing "<date>T16:00:00.000Z" = SGT next-day
  // midnight. needsTime then saw UTC hour 16 and skipped JSON-LD
  // enrichment, so the real 20:00 SGT show time was never recovered.
  // Affected 14 events including Xinyao 44th Reunion, Power Station,
  // MAMAMOO World Tour. Fix: needsTime + mergeDateWithTime treat
  // SGT-midnight literals the same as UTC midnight — preserve the
  // +08:00 offset rather than coercing through new Date() → UTC → Z.
  // ----------------------------------------------------------------
  it("preserves SGT-midnight start_time set by autofix and lets JSON-LD enrichment win (audit P0a)", async () => {
    // Xinyao 44th Reunion Concert — card date "3 Jul 2026", autofix
    // writes SGT-midnight literal, JSON-LD detail page advertises
    // 20:00 SGT. Without the fix, final start_time would be the
    // T+1 bug value "2026-07-03T16:00:00.000Z".
    const midnightCard = makeSportsHubCard({
      href: "/events/xinyao-44th-reunion",
      title: "Xinyao 44th Reunion Concert",
      date: "3 Jul 2026",
      imageUrl: "/sites/default/files/xinyao.jpg",
    });
    const page = makeSportsHubPage([midnightCard]);

    let callCount = 0;
    mockFetch.mockImplementation(async (url: string) => {
      callCount++;
      if (callCount === 1) return { ok: true, text: async () => page };
      if (callCount === 2 && isListingUrl(url))
        return { ok: true, text: async () => "<html><body>empty</body></html>" };
      if (typeof url === "string" && url.includes("xinyao-44th-reunion")) {
        const ld = {
          "@context": "https://schema.org",
          "@type": "MusicEvent",
          name: "Xinyao 44th Reunion",
          startDate: "2026-07-03T20:00:00+08:00",
          endDate: "2026-07-03T22:30:00+08:00",
        };
        return {
          ok: true,
          text: async () =>
            `<html><head><script type="application/ld+json">${JSON.stringify(ld)}</script></head><body></body></html>`,
        };
      }
      return { ok: false, status: 404 };
    });

    // Seed the pre-enrichment SGT-midnight base via the deterministic date
    // pipeline (loop A runs before detail enrichment). Mirrors how a date-only
    // card lands at SGT midnight; enrichment then overrides with the real time.
    mockExtractDateTime.mockResolvedValueOnce({
      start: "00:00",
      end: null,
      date: "2026-07-03",
      endDate: null,
    });
    mockScheduleToISO.mockReturnValueOnce(["2026-07-03T00:00:00+08:00", null]);

    await scrapeSportsHub();
    const inserted = (upsertEvents as ReturnType<typeof vi.fn>).mock.calls[0][0];
    // JSON-LD 20:00 SGT must win. Pre-fix, this was "2026-07-03T16:00:00.000Z"
    // (SGT 2026-07-04 00:00) because mergeDateWithTime mis-handled the
    // SGT-midnight literal.
    expect(inserted[0].start_time).toBe("2026-07-03T20:00:00+08:00");
    expect(inserted[0].start_time).not.toContain("T16:00:00.000Z");
  });

  it("mergeDateWithTime preserves SGT-midnight literal instead of producing T+1 UTC (audit P0a regression)", async () => {
    // Power Station "Life Goes On" — same autofix-set SGT midnight;
    // detail page emits date-only JSON-LD (no time component). After
    // the date-correction merge fires, start_time must NOT be the
    // T+1 bug value "2026-08-22T16:00:00.000Z" — it must remain at
    // SGT midnight so subsequent enrichment strategies can write the
    // real show time (here: 20:00 from JSON-LD).
    const midnightCard = makeSportsHubCard({
      href: "/events/power-station-life-goes-on",
      title: 'Power Station "Life Goes On"',
      date: "22 Aug 2026",
      imageUrl: "/sites/default/files/powerstation.jpg",
    });
    const page = makeSportsHubPage([midnightCard]);

    let callCount = 0;
    mockFetch.mockImplementation(async (url: string) => {
      callCount++;
      if (callCount === 1) return { ok: true, text: async () => page };
      if (callCount === 2 && isListingUrl(url))
        return { ok: true, text: async () => "<html><body>empty</body></html>" };
      if (typeof url === "string" && url.includes("power-station-life-goes-on")) {
        const ld = {
          "@context": "https://schema.org",
          "@type": "MusicEvent",
          name: "Power Station",
          startDate: "2026-08-22T20:00:00+08:00",
        };
        return {
          ok: true,
          text: async () =>
            `<html><head><script type="application/ld+json">${JSON.stringify(ld)}</script></head><body></body></html>`,
        };
      }
      return { ok: false, status: 404 };
    });

    mockExtractDateTime.mockResolvedValueOnce({
      start: "00:00",
      end: null,
      date: "2026-08-22",
      endDate: null,
    });
    mockScheduleToISO.mockReturnValueOnce(["2026-08-22T00:00:00+08:00", null]);

    await scrapeSportsHub();
    const inserted = (upsertEvents as ReturnType<typeof vi.fn>).mock.calls[0][0];
    // The T+1 bug signature: a literal UTC string at 16:00. Must NOT happen.
    expect(inserted[0].start_time).not.toBe("2026-08-22T16:00:00.000Z");
    expect(inserted[0].start_time).not.toMatch(/T16:00:00\.0+Z$/);
    // And, because the JSON-LD instant strategy reaches the event, the
    // real 20:00 SGT show time should be written.
    expect(inserted[0].start_time).toBe("2026-08-22T20:00:00+08:00");
  });

  it("needsTime treats SGT-midnight literal as 'no time' and triggers prose enrichment (audit P0a)", async () => {
    // MAMAMOO World Tour — prose enrichment path. Card has only a date;
    // autofix writes SGT-midnight literal; detail page has no date-bearing
    // JSON-LD, just an "Event Time: 8PM" label. needsTime must return true
    // for the SGT-midnight literal so Strategy 0 fires and writes 20:00 SGT.
    // (Note: Strategy 0 derives the calendar date from start_time's UTC
    // components — a separate latent issue out of scope for this fix —
    // so the date may shift by one day when start_time is an SGT-midnight
    // literal. The behaviour under test is purely that the time component
    // becomes a real show time, not midnight, proving needsTime fired.)
    const midnightCard = makeSportsHubCard({
      href: "/events/mamamoo-2026",
      title: "MAMAMOO 2026 World Tour",
      date: "31 Jul 2026",
      imageUrl: "/sites/default/files/mamamoo.jpg",
    });
    const page = makeSportsHubPage([midnightCard]);

    let callCount = 0;
    mockFetch.mockImplementation(async (url: string) => {
      callCount++;
      if (callCount === 1) return { ok: true, text: async () => page };
      if (callCount === 2 && isListingUrl(url))
        return { ok: true, text: async () => "<html><body>empty</body></html>" };
      if (typeof url === "string" && url.includes("mamamoo-2026")) {
        return {
          ok: true,
          text: async () => "<html><body><p>Event Time: 8PM. Doors open at 7PM.</p></body></html>",
        };
      }
      return { ok: false, status: 404 };
    });

    mockExtractDateTime.mockResolvedValueOnce({
      start: "00:00",
      end: null,
      date: "2026-07-31",
      endDate: null,
    });
    mockScheduleToISO.mockReturnValueOnce(["2026-07-31T00:00:00+08:00", null]);

    await scrapeSportsHub();
    const inserted = (upsertEvents as ReturnType<typeof vi.fn>).mock.calls[0][0];
    // Strategy 0 fires (because needsTime treats SGT-midnight as "no time")
    // and writes 20:00 SGT on the EXACT calendar date — the prior softened
    // assertion `/T20:00:00\+08:00$/` allowed a date-shift by one day
    // (latent bug now fixed via the SGT-aware date-components helper).
    expect(inserted[0].start_time).toBe("2026-07-31T20:00:00+08:00");
    expect(inserted[0].start_time).not.toMatch(/T16:00:00\.0+Z$/);
  });

  it("Strategy 0 builds correct SGT calendar date from SGT-midnight start_time literal (audit P0a follow-up)", async () => {
    // Regression for the latent issue called out in P0a: Strategy 0 read
    // event.start_time via getUTCDate() on an SGT-midnight literal
    // ("2026-08-22T00:00:00+08:00"), which resolves to UTC 2026-08-21T16:00
    // and yields date 21 — one day BEFORE the real SGT date. Result: real
    // show time written to the wrong calendar day.
    const midnightCard = makeSportsHubCard({
      href: "/events/strategy-0-date-shift",
      title: "Strategy 0 SGT date test",
      date: "22 Aug 2026",
      imageUrl: "/sites/default/files/test.jpg",
    });
    const page = makeSportsHubPage([midnightCard]);

    let callCount = 0;
    mockFetch.mockImplementation(async (url: string) => {
      callCount++;
      if (callCount === 1) return { ok: true, text: async () => page };
      if (callCount === 2 && isListingUrl(url))
        return { ok: true, text: async () => "<html><body>empty</body></html>" };
      if (typeof url === "string" && url.includes("strategy-0-date-shift")) {
        return {
          ok: true,
          text: async () => "<html><body><p>Event Time: 8PM</p></body></html>",
        };
      }
      return { ok: false, status: 404 };
    });

    mockExtractDateTime.mockResolvedValueOnce({
      start: "00:00",
      end: null,
      date: "2026-08-22",
      endDate: null,
    });
    mockScheduleToISO.mockReturnValueOnce(["2026-08-22T00:00:00+08:00", null]);

    await scrapeSportsHub();
    const inserted = (upsertEvents as ReturnType<typeof vi.fn>).mock.calls[0][0];
    // Must be Aug 22 (the SGT date), NOT Aug 21 (UTC date).
    expect(inserted[0].start_time).toBe("2026-08-22T20:00:00+08:00");
  });

  it("Strategy 1 (DOORS OPEN) builds correct SGT calendar date from SGT-midnight start_time", async () => {
    // Same bug surface as Strategy 0 — Strategy 1 also reads getUTCDate().
    const midnightCard = makeSportsHubCard({
      href: "/events/strategy-1-date-shift",
      title: "Strategy 1 SGT date test",
      date: "22 Aug 2026",
      imageUrl: "/sites/default/files/test.jpg",
    });
    const page = makeSportsHubPage([midnightCard]);

    let callCount = 0;
    mockFetch.mockImplementation(async (url: string) => {
      callCount++;
      if (callCount === 1) return { ok: true, text: async () => page };
      if (callCount === 2 && isListingUrl(url))
        return { ok: true, text: async () => "<html><body>empty</body></html>" };
      if (typeof url === "string" && url.includes("strategy-1-date-shift")) {
        return {
          ok: true,
          text: async () =>
            "<html><body>DOORS OPEN TIME: 6:30 PM. Show starts at 7:30 PM</body></html>",
        };
      }
      return { ok: false, status: 404 };
    });

    mockExtractDateTime.mockResolvedValueOnce({
      start: "00:00",
      end: null,
      date: "2026-08-22",
      endDate: null,
    });
    mockScheduleToISO.mockReturnValueOnce(["2026-08-22T00:00:00+08:00", null]);

    await scrapeSportsHub();
    const inserted = (upsertEvents as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(inserted[0].start_time).toBe("2026-08-22T19:30:00+08:00");
  });

  it("Strategy 2 (operating hours range) builds correct SGT calendar date from SGT-midnight start_time", async () => {
    const midnightCard = makeSportsHubCard({
      href: "/events/strategy-2-date-shift",
      title: "Strategy 2 SGT date test",
      date: "22 Aug 2026 - 25 Aug 2026",
      imageUrl: "/sites/default/files/test.jpg",
    });
    const page = makeSportsHubPage([midnightCard]);

    let callCount = 0;
    mockFetch.mockImplementation(async (url: string) => {
      callCount++;
      if (callCount === 1) return { ok: true, text: async () => page };
      if (callCount === 2 && isListingUrl(url))
        return { ok: true, text: async () => "<html><body>empty</body></html>" };
      if (typeof url === "string" && url.includes("strategy-2-date-shift")) {
        return {
          ok: true,
          text: async () => "<html><body>Open daily 11:00AM - 10:00PM</body></html>",
        };
      }
      return { ok: false, status: 404 };
    });

    mockExtractDateTime.mockResolvedValueOnce({
      start: "00:00",
      end: null,
      date: "2026-08-22",
      endDate: "2026-08-25",
    });
    mockScheduleToISO.mockReturnValueOnce([
      "2026-08-22T00:00:00+08:00",
      "2026-08-25T00:00:00+08:00",
    ]);

    await scrapeSportsHub();
    const inserted = (upsertEvents as ReturnType<typeof vi.fn>).mock.calls[0][0];
    // Both start AND end must use SGT dates, not UTC-shifted dates.
    expect(inserted[0].start_time).toBe("2026-08-22T11:00:00+08:00");
    expect(inserted[0].end_time).toBe("2026-08-25T22:00:00+08:00");
  });

  it("uses JSON-LD instant to fix midnight events even when prose times disagree (G.E.M. audit)", async () => {
    // G.E.M. audit (2026-05-21): card had only a date so start_time landed
    // at SGT midnight; detail page advertises "Doors Open Time: 5:30PM"
    // and "Event time: 7:30PM" but JSON-LD startDate is 20:00 (the canonical
    // schedule). JSON-LD must win — it's the structured signal the CMS
    // guarantees, while the visible label is editor-typed copy that may lag.
    const midnightCard = makeSportsHubCard({
      href: "/events/gem-i-am-gloria-world-tour-20-singapore",
      title: "G.E.M. I AM GLORIA World Tour 2.0",
      date: "23 May 2026",
      imageUrl: "/sites/default/files/gem.jpg",
    });
    const page = makeSportsHubPage([midnightCard]);

    let callCount = 0;
    mockFetch.mockImplementation(async (url: string) => {
      callCount++;
      if (callCount === 1) return { ok: true, text: async () => page };
      if (callCount === 2 && isListingUrl(url))
        return { ok: true, text: async () => "<html><body>empty</body></html>" };
      if (typeof url === "string" && url.includes("gem-i-am-gloria")) {
        const ld = {
          "@context": "https://schema.org",
          "@type": "MusicEvent",
          name: "G.E.M.",
          startDate: "2026-05-23T20:00:00+08:00",
          endDate: "2026-05-23T20:00:00+08:00",
        };
        return {
          ok: true,
          text: async () => `<html><head>
            <script type="application/ld+json">${JSON.stringify(ld)}</script>
            </head><body>
            <p>Doors Open Time: 5:30PM</p>
            <p>Event time: 7:30PM</p>
            </body></html>`,
        };
      }
      return { ok: false, status: 404 };
    });

    await scrapeSportsHub();
    const inserted = (upsertEvents as ReturnType<typeof vi.fn>).mock.calls[0][0];
    // JSON-LD 20:00 wins over prose 17:30 / 19:30.
    expect(inserted[0].start_time).toContain("20:00:00+08:00");
  });

  it("enriches midnight-UTC events with Strategy 0: 'Event Time: 8PM'", async () => {
    const midnightCard = makeSportsHubCard({
      href: "/events/show-2026",
      title: "Evening Show",
      date: "15 May 2026",
      imageUrl: "/sites/default/files/show.jpg",
    });
    const page = makeSportsHubPage([midnightCard]);

    let callCount = 0;
    mockFetch.mockImplementation(async (url: string) => {
      callCount++;
      if (callCount === 1) {
        return { ok: true, text: async () => page };
      }
      if (callCount === 2 && isListingUrl(url)) {
        return { ok: true, text: async () => "<html><body>empty</body></html>" };
      }
      // Detail page with "Event Time: 8PM" (no DOORS OPEN section)
      if (typeof url === "string" && url.includes("show-2026")) {
        return {
          ok: true,
          text: async () =>
            "<html><body>Event Time: 8PM. Come early for the best seats!</body></html>",
        };
      }
      return { ok: false, status: 404 };
    });

    const result = await scrapeSportsHub();

    expect(result.found).toBe(1);
    const inserted = (upsertEvents as ReturnType<typeof vi.fn>).mock.calls[0][0];
    // Should be enriched to 20:00 SGT (not 08:00)
    expect(inserted[0].start_time).toContain("20:00:00+08:00");
  });

  it("enriches midnight-UTC events with 'Show Time: 7.30PM'", async () => {
    const midnightCard = makeSportsHubCard({
      href: "/events/concert-show-2026",
      title: "Concert Show",
      date: "20 Jun 2026",
      imageUrl: "/sites/default/files/concertshow.jpg",
    });
    const page = makeSportsHubPage([midnightCard]);

    let callCount = 0;
    mockFetch.mockImplementation(async (url: string) => {
      callCount++;
      if (callCount === 1) {
        return { ok: true, text: async () => page };
      }
      if (callCount === 2 && isListingUrl(url)) {
        return { ok: true, text: async () => "<html><body>empty</body></html>" };
      }
      if (typeof url === "string" && url.includes("concert-show-2026")) {
        return {
          ok: true,
          text: async () => "<html><body>Show Time: 7.30PM. VIP doors open at 6PM.</body></html>",
        };
      }
      return { ok: false, status: 404 };
    });

    const result = await scrapeSportsHub();

    expect(result.found).toBe(1);
    const inserted = (upsertEvents as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(inserted[0].start_time).toContain("19:30:00+08:00");
  });

  it("handles detail page returning !res.ok during enrichment", async () => {
    const midnightCard = makeSportsHubCard({
      href: "/events/notfound-2026",
      title: "Not Found Event",
      date: "28 May 2026",
      imageUrl: "/sites/default/files/nf.jpg",
    });
    const page = makeSportsHubPage([midnightCard]);

    let callCount = 0;
    mockFetch.mockImplementation(async (url: string) => {
      callCount++;
      if (callCount === 1) {
        return { ok: true, text: async () => page };
      }
      if (callCount === 2 && isListingUrl(url)) {
        return { ok: true, text: async () => "<html><body>empty</body></html>" };
      }
      // Detail page returns 404
      if (typeof url === "string" && url.includes("notfound-2026")) {
        return { ok: false, status: 404 };
      }
      return { ok: false, status: 404 };
    });

    const result = await scrapeSportsHub();

    expect(result.found).toBe(1);
    const inserted = (upsertEvents as ReturnType<typeof vi.fn>).mock.calls[0][0];
    // start_time should remain unchanged (midnight)
    expect(inserted[0].start_time).toContain("2026-05-28");
  });

  // ----------------------------------------------------------------
  // Price extraction from Kallang detail pages. The card listing has
  // no price, so detail-fetch is the only source.
  // ----------------------------------------------------------------
  it("extracts price_min/price_max/currency from 'Price S$NN - S$MM' panel", async () => {
    const card = makeSportsHubCard({
      href: "/events/exo-planet",
      title: "EXO PLANET 6",
      date: "15 Jun 2026",
      imageUrl: "/sites/default/files/exo.jpg",
    });
    const page = makeSportsHubPage([card]);

    let callCount = 0;
    mockFetch.mockImplementation(async (url: string) => {
      callCount++;
      if (callCount === 1) return { ok: true, text: async () => page };
      if (callCount === 2 && isListingUrl(url))
        return { ok: true, text: async () => "<html><body>empty</body></html>" };
      if (typeof url === "string" && url.includes("exo-planet")) {
        return {
          ok: true,
          text: async () => "<html><body><div>Price S$248 - S$388 View Pricing</div></body></html>",
        };
      }
      return { ok: false, status: 404 };
    });

    await scrapeSportsHub();
    const inserted = (upsertEvents as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(inserted[0].price_min).toBe(248);
    expect(inserted[0].price_max).toBe(388);
    expect(inserted[0].currency).toBe("SGD");
  });

  it("does not set price when detail page lacks a Price panel (avoids fee false positive)", async () => {
    const card = makeSportsHubCard({
      href: "/events/lany-tour",
      title: "LANY Tour",
      date: "20 Jun 2026",
      imageUrl: "/sites/default/files/lany.jpg",
    });
    const page = makeSportsHubPage([card]);

    let callCount = 0;
    mockFetch.mockImplementation(async (url: string) => {
      callCount++;
      if (callCount === 1) return { ok: true, text: async () => page };
      if (callCount === 2 && isListingUrl(url))
        return { ok: true, text: async () => "<html><body>empty</body></html>" };
      if (typeof url === "string" && url.includes("lany-tour")) {
        // No Price panel — only the standard non-refundable fee policy. The
        // 2026-04-29 audit's generic $-scan stored S$10 as ticket price for
        // 4 events. extractKallangPrice should refuse this.
        return {
          ok: true,
          text: async () =>
            "<html><body>For a non-refundable fee of S$10 per item, the Stadium ...</body></html>",
        };
      }
      return { ok: false, status: 404 };
    });

    await scrapeSportsHub();
    const inserted = (upsertEvents as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(inserted[0].price_min ?? null).toBeNull();
    expect(inserted[0].price_max ?? null).toBeNull();
  });

  it("extracts price even when start_time has a real time (not just midnight events)", async () => {
    // Cards with a parsed time in the listing previously skipped detail-fetch,
    // so price never landed. Ensure the price loop is independent of time.
    const card = makeSportsHubCard({
      href: "/events/timed-show",
      title: "Timed Show",
      date: "15 Jun 2026, 7:30 PM - 10:00 PM",
      imageUrl: "/sites/default/files/timed.jpg",
    });
    const page = makeSportsHubPage([card]);

    let callCount = 0;
    mockFetch.mockImplementation(async (url: string) => {
      callCount++;
      if (callCount === 1) return { ok: true, text: async () => page };
      if (callCount === 2 && isListingUrl(url))
        return { ok: true, text: async () => "<html><body>empty</body></html>" };
      if (typeof url === "string" && url.includes("timed-show")) {
        return {
          ok: true,
          text: async () => "<html><body><div>Price S$50 - S$80</div></body></html>",
        };
      }
      return { ok: false, status: 404 };
    });

    await scrapeSportsHub();
    const inserted = (upsertEvents as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(inserted[0].price_min).toBe(50);
    expect(inserted[0].price_max).toBe(80);
  });

  it("corrects card date when detail page JSON-LD startDate differs (audit: PGL Major)", async () => {
    // Card lists 10 Dec 2026 but the actual run is 13 Dec 2026 per JSON-LD.
    const card = makeSportsHubCard({
      href: "/events/pgl-major-2026",
      title: "PGL Major Singapore 2026",
      date: "10 Dec 2026",
      imageUrl: "/sites/default/files/pgl.jpg",
    });
    const page = makeSportsHubPage([card]);

    let callCount = 0;
    mockFetch.mockImplementation(async (url: string) => {
      callCount++;
      if (callCount === 1) return { ok: true, text: async () => page };
      if (callCount === 2 && isListingUrl(url))
        return { ok: true, text: async () => "<html><body>empty</body></html>" };
      if (typeof url === "string" && url.includes("pgl-major-2026")) {
        const ld = {
          "@context": "https://schema.org",
          "@type": "SportsEvent",
          name: "PGL Major Singapore 2026",
          startDate: "2026-12-13T10:00:00+08:00",
          endDate: "2026-12-21T22:00:00+08:00",
        };
        return {
          ok: true,
          text: async () =>
            `<html><body><script type="application/ld+json">${JSON.stringify(ld)}</script></body></html>`,
        };
      }
      return { ok: false, status: 404 };
    });

    await scrapeSportsHub();
    const inserted = (upsertEvents as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(inserted[0].start_time).toContain("2026-12-13");
    expect(inserted[0].end_time).toContain("2026-12-21");
  });

  it("corrects card date when detail page has 'Date:' label (audit: Dragon Boat Sprint)", async () => {
    // Card lists 22 May 2026 but actual is 23 May 2026 per detail page.
    const card = makeSportsHubCard({
      href: "/events/dragon-boat-sprint-2026",
      title: "Dragon Boat Sprint @ The Kallang",
      date: "22 May 2026",
      imageUrl: "/sites/default/files/dbs.jpg",
    });
    const page = makeSportsHubPage([card]);

    let callCount = 0;
    mockFetch.mockImplementation(async (url: string) => {
      callCount++;
      if (callCount === 1) return { ok: true, text: async () => page };
      if (callCount === 2 && isListingUrl(url))
        return { ok: true, text: async () => "<html><body>empty</body></html>" };
      if (typeof url === "string" && url.includes("dragon-boat-sprint-2026")) {
        return {
          ok: true,
          text: async () =>
            "<html><body><h2>Saturday, 23 May 2026</h2><p>Date: 23 May 2026</p></body></html>",
        };
      }
      return { ok: false, status: 404 };
    });

    await scrapeSportsHub();
    const inserted = (upsertEvents as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(inserted[0].start_time).toContain("2026-05-23");
  });

  it("does not override card date when detail page lacks clear date evidence", async () => {
    const card = makeSportsHubCard({
      href: "/events/safe-event-2026",
      title: "Safe Event",
      date: "10 May 2026",
      imageUrl: "/sites/default/files/safe.jpg",
    });
    const page = makeSportsHubPage([card]);

    let callCount = 0;
    mockFetch.mockImplementation(async (url: string) => {
      callCount++;
      if (callCount === 1) return { ok: true, text: async () => page };
      if (callCount === 2 && isListingUrl(url))
        return { ok: true, text: async () => "<html><body>empty</body></html>" };
      if (typeof url === "string" && url.includes("safe-event-2026")) {
        // Body has bare dates from past performances but no JSON-LD or "Date:" label.
        return {
          ok: true,
          text: async () =>
            "<html><body><p>Past performances on 1 Jan 2024 were held here.</p></body></html>",
        };
      }
      return { ok: false, status: 404 };
    });

    await scrapeSportsHub();
    const inserted = (upsertEvents as ReturnType<typeof vi.fn>).mock.calls[0][0];
    // Card date preserved
    expect(inserted[0].start_time).toContain("2026-05-10");
  });

  it("uses extractDateTime pipeline result when start time is available", async () => {
    // When extractDateTime returns a result with start, the pipeline result
    // should override the card-parsed start_time/end_time (lines 179-180)
    const card = makeSportsHubCard({
      href: "/events/pipeline-test-2026",
      title: "Pipeline Time Event",
      date: "14 Apr 2026",
      imageUrl: "/sites/default/files/pipeline.jpg",
    });
    const page = makeSportsHubPage([card]);

    let callCount = 0;
    mockFetch.mockImplementation(async () => {
      callCount++;
      if (callCount === 1) {
        return { ok: true, text: async () => page };
      }
      return { ok: true, text: async () => "<html><body>empty</body></html>" };
    });

    // Mock extractDateTime to return a result with start time
    mockExtractDateTime.mockResolvedValue({
      date: "2026-04-14",
      start: "19:30",
      endDate: null,
      end: "21:00",
    });
    mockScheduleToISO.mockReturnValue(["2026-04-14T19:30:00+08:00", "2026-04-14T21:00:00+08:00"]);

    const result = await scrapeSportsHub();

    expect(result.found).toBe(1);
    const inserted = (upsertEvents as ReturnType<typeof vi.fn>).mock.calls[0][0];
    // Pipeline should override card-parsed times
    expect(inserted[0].start_time).toBe("2026-04-14T19:30:00+08:00");
    expect(inserted[0].end_time).toBe("2026-04-14T21:00:00+08:00");
  });
});

describe("scrapeSportsHub occurrence integration", () => {
  it("sets is_recurring and _pendingOccurrences for recurring events", async () => {
    const recurringCard = makeSportsHubCard({
      href: "/events/weekly-swim-2026",
      title: "Weekly Swim Sessions",
      date: "1 Apr 2026 - 30 Jun 2026",
      imageUrl: "/sites/default/files/swim.jpg",
    });
    const page = makeSportsHubPage([recurringCard]);

    let callCount = 0;
    mockFetch.mockImplementation(async () => {
      callCount++;
      if (callCount === 1) {
        return { ok: true, text: async () => page };
      }
      return { ok: true, text: async () => "<html><body>empty</body></html>" };
    });

    mockShouldGenerate.mockReturnValue(true);
    mockParseOccurrenceText.mockReturnValue({
      weekdays: [6], // Saturday
      startTime: "10:00",
      endTime: "12:00",
      startDate: "2026-04-01",
      endDate: "2026-06-30",
    });
    mockGenerateOccurrences.mockReturnValue([
      { date: "2026-04-04", start_time: "10:00", end_time: "12:00" },
      { date: "2026-04-11", start_time: "10:00", end_time: "12:00" },
    ]);

    const result = await scrapeSportsHub();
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

  it("bounds a weekday run with no dates in its text by the SGT days of start and end", async () => {
    // A date-only row starts at SGT midnight: 9 Jan 00:00 SGT is 8 Jan 16:00 UTC.
    const page = makeSportsHubPage([
      makeSportsHubCard({
        href: "/events/daily-open-house-2027",
        title: "Daily Open House",
        date: "9 Jan 2027 - 28 Feb 2027",
      }),
    ]);
    mockFetch.mockImplementation(async () => ({ ok: true, text: async () => page }));
    mockExtractDateTime.mockResolvedValue({ start: "2027-01-09" });
    mockScheduleToISO.mockReturnValue(["2027-01-08T16:00:00.000Z", "2027-02-27T16:00:00.000Z"]);
    const { generateOccurrences } = await vi.importActual<
      typeof import("../../src/lib/occurrences/occurrence-generator.js")
    >("../../src/lib/occurrences/occurrence-generator.js");
    mockShouldGenerate.mockReturnValue(true);
    mockParseOccurrenceText.mockReturnValue({ weekdays: [0, 1, 2, 3, 4, 5, 6] });
    mockGenerateOccurrences.mockImplementationOnce(generateOccurrences);

    await scrapeSportsHub();

    const [row] = (upsertEvents as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(row.start_time).toBe("2027-01-08T16:00:00.000Z");
    const dates = (row._pendingOccurrences as { date: string }[]).map((o) => o.date);
    expect(dates[0]).toBe("2027-01-09");
    expect(dates.at(-1)).toBe("2027-02-28");
    expect(dates).toHaveLength(51);
  });

  it("does not set is_recurring when shouldGenerateOccurrences returns false", async () => {
    const singleCard = makeSportsHubCard({
      href: "/events/one-off-match-2026",
      title: "One-off Football Match",
      date: "15 May 2026",
      imageUrl: "/sites/default/files/football.jpg",
    });
    const page = makeSportsHubPage([singleCard]);

    let callCount = 0;
    mockFetch.mockImplementation(async () => {
      callCount++;
      if (callCount === 1) {
        return { ok: true, text: async () => page };
      }
      return { ok: true, text: async () => "<html><body>empty</body></html>" };
    });

    mockShouldGenerate.mockReturnValue(false);

    const result = await scrapeSportsHub();
    expect(result.found).toBe(1);
    const inserted = (upsertEvents as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(inserted[0].is_recurring).toBeUndefined();
    expect((inserted[0] as Record<string, unknown>)._pendingOccurrences).toBeUndefined();
  });
});

describe("resolveUrl", () => {
  it("returns absolute URL as-is", () => {
    expect(resolveUrl("https://example.com/events/foo")).toBe("https://example.com/events/foo");
  });

  it("prepends base URL for relative path", () => {
    expect(resolveUrl("/events/foo")).toBe("https://www.thekallang.com.sg/events/foo");
  });
});

describe("slugFromHref", () => {
  it("extracts slug from URL path", () => {
    expect(slugFromHref("/events/coldplay-live-2026", "Coldplay Live")).toBe("coldplay-live-2026");
  });

  it("falls back to title-based slug when href is empty", () => {
    expect(slugFromHref("", "My Great Event!")).toBe("my-great-event");
  });
});

describe("parseEventCards", () => {
  it("returns empty array for non-matching HTML", () => {
    expect(parseEventCards("<html><body><p>No events here</p></body></html>")).toEqual([]);
  });

  it("parses realistic Sports Hub event card HTML", () => {
    const html = makeSportsHubPage([
      makeSportsHubCard({
        href: "/events/rugby-sevens-2026",
        title: "HSBC Singapore Rugby Sevens",
        date: "4 Apr 2026",
        location: "National Stadium",
        description: "World class rugby action",
        imageUrl: "/sites/default/files/rugby.jpg",
        category: "Sports",
      }),
    ]);

    const cards = parseEventCards(html);

    expect(cards).toHaveLength(1);
    expect(cards[0].title).toBe("HSBC Singapore Rugby Sevens");
    expect(cards[0].source).toBe("sportshub");
    expect(cards[0].source_id).toBe("rugby-sevens-2026");
    expect(cards[0].start_time).toContain("2026-04-04");
    expect(cards[0].image_url).toBe("https://www.thekallang.com.sg/sites/default/files/rugby.jpg");
    expect(cards[0].source_url).toBe("https://www.thekallang.com.sg/events/rugby-sevens-2026");
    expect(cards[0].raw_date_text).toBe("4 Apr 2026");
    expect(cards[0].description).toContain("World class rugby action");
    expect(cards[0].description).toContain("National Stadium");
  });

  it("parses card with no event-card__title but with event-card__link fallback", () => {
    // Card HTML where the title is NOT in an <a class="event-card__title"> anchor,
    // but the link is available via <a class="event-card__link">
    const cardHtml = `
      <div class="event-card col-lg-4">
        <div class="event-card__banner">
          <a class="event-card__link" href="/events/fallback-link-event">
            <img class="event-card__img" src="/sites/default/files/fallback.jpg" alt="Fallback">
          </a>
        </div>
        <div class="event-card__body">
          <a class="event-card__title" href="/events/fallback-link-event">Fallback Title Event</a>
          <div class="event-card__time">10 Jun 2026</div>
        </div>
      </div>
    `;
    const html = makeSportsHubPage([cardHtml]);
    const cards = parseEventCards(html);

    expect(cards).toHaveLength(1);
    expect(cards[0].title).toBe("Fallback Title Event");
    expect(cards[0].source_url).toContain("fallback-link-event");
  });

  it("skips card with empty/short title", () => {
    // Card where title anchor text is too short (< 2 chars)
    const cardHtml = `
      <div class="event-card col-lg-4">
        <div class="event-card__banner">
          <a class="event-card__link" href="/events/short-title">
            <img class="event-card__img" src="/sites/default/files/short.jpg" alt="">
          </a>
        </div>
        <div class="event-card__body">
          <a class="event-card__title" href="/events/short-title">X</a>
          <div class="event-card__time">10 Jun 2026</div>
        </div>
      </div>
    `;
    const html = makeSportsHubPage([cardHtml]);
    const cards = parseEventCards(html);

    expect(cards).toHaveLength(0);
  });

  it("uses event-card__link fallback when no event-card__title anchor exists", () => {
    // Card has NO event-card__title anchor, only event-card__link.
    // Since rawTitle will be empty, the event gets skipped (title < 2 chars).
    // This test exercises the fallback path at line 61.
    const cardHtml = `
      <div class="event-card col-lg-4">
        <div class="event-card__banner">
          <a class="event-card__link" href="/events/link-only-event">
            <img class="event-card__img" src="/sites/default/files/linkonly.jpg" alt="">
          </a>
        </div>
        <div class="event-card__body">
          <div class="event-card__time">10 Jun 2026</div>
        </div>
      </div>
    `;
    const html = makeSportsHubPage([cardHtml]);
    const cards = parseEventCards(html);

    // No title anchor means rawTitle is empty, so card is skipped
    expect(cards).toHaveLength(0);
  });
});
