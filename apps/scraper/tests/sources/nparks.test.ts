import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("../../src/lib/supabase.js", () => ({ supabase: {} }));
vi.mock("../../src/lib/upsert.js", () => ({
  upsertEvents: vi.fn().mockResolvedValue({ created: 0, updated: 0 }),
}));
vi.mock("../../src/lib/date-handler.js", () => ({
  extractDateTime: vi.fn().mockResolvedValue(null),
  scheduleToISO: vi.fn().mockReturnValue(null),
}));
// PR 3: mock applyDateAutoFix at the source-level test boundary so the
// nparks scraper test verifies the call shape, not the inline-autofix
// behaviour (that's covered separately in tests/lib/inline-autofix.test.ts).
vi.mock("../../src/lib/inline-autofix.js", () => ({
  applyDateAutoFix: vi.fn().mockResolvedValue(undefined),
}));

const mockFetch = vi.fn();
vi.stubGlobal("fetch", mockFetch);

import { upsertEvents } from "../../src/lib/upsert.js";
import { drainFetchFailures, resetFetchFailures } from "../../src/lib/fetch-failure-stats.js";
import { applyDateAutoFix } from "../../src/lib/inline-autofix.js";
import { scrapeNParks, slugFromPath, parseEventCards } from "../../src/sources/nparks.js";

/**
 * Generates a realistic NParks event card HTML.
 * The cards use event-card-title class with href and title attributes.
 */
function makeNParksCard(opts: {
  href: string;
  title: string;
  date: string;
  imageUrl: string;
  isFree?: boolean;
  eventType?: string;
}): string {
  const freeTag = opts.isFree ? '<span class="badge">Free</span>' : "";
  const typeBlock = opts.eventType
    ? `<div class="event-card-type-cost"><p>${opts.eventType}${opts.isFree ? "<span>Free</span>" : ""}</p></div>`
    : "";
  return `
    <div class="card-wrapper event-card">
      <img class="event-card-img" src="${opts.imageUrl}" alt="${opts.title}">
      ${typeBlock}
      ${freeTag}
      <a class="event-card-title" href="${opts.href}" title="${opts.title}">
        ${opts.title}
      </a>
      <div class="event-card-particular">${opts.date}</div>
    </div>
  `;
}

function makeNParksPage(cards: string[]): string {
  // Add significant padding between cards to exceed the 1200-char context window
  // used by the parseEventCards indexOf approach
  const padding = "<!-- " + "x".repeat(1500) + " -->";
  return `<div class="event-list">${cards.join(padding)}</div>`;
}

const sampleCards = [
  makeNParksCard({
    href: "/visit/events/nature-walk-botanic-gardens",
    title: "Nature Walk at Botanic Gardens",
    date: "Sat, 18 Apr 2026 09:00AM - 11:00AM",
    imageUrl: "/images/events/nature-walk.jpg",
    isFree: true,
  }),
  makeNParksCard({
    href: "/visit/events/bird-watching-sungei-buloh",
    title: "Bird Watching at Sungei Buloh",
    date: "10 Apr 2026 - 30 Jun 2026 08:00AM - 06:00PM",
    imageUrl: "/images/events/bird-watching.jpg",
    isFree: false,
  }),
];

beforeEach(() => {
  vi.clearAllMocks();
});

describe("scrapeNParks", () => {
  it("scrapes events successfully and calls upsertEvents with correct shape", async () => {
    const pageHtml = makeNParksPage(sampleCards);
    let callCount = 0;
    mockFetch.mockImplementation(async () => {
      callCount++;
      if (callCount === 1) {
        return { ok: true, text: async () => pageHtml };
      }
      // Second page returns no event cards
      return { ok: true, text: async () => "<div>empty</div>" };
    });

    const result = await scrapeNParks();

    expect(result.found).toBe(2);
    expect(upsertEvents).toHaveBeenCalledTimes(1);

    const insertedEvents = (upsertEvents as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(insertedEvents).toHaveLength(2);

    // Verify first event shape
    const ev1 = insertedEvents[0];
    expect(ev1.title).toBe("Nature Walk at Botanic Gardens");
    expect(ev1.source).toBe("nparks");
    expect(ev1.source_id).toBe("nature-walk-botanic-gardens");
    expect(ev1.start_time).toContain("2026-04-18");
    expect(ev1.is_free).toBe(true);
    expect(ev1.is_sold_out).toBe(false);
    expect(ev1.image_url).toContain("/images/events/nature-walk.jpg");
    expect(ev1.source_url).toContain("nparks.gov.sg");
    expect(ev1.ticket_url).toBe(ev1.source_url);
    expect(Array.isArray(ev1.category)).toBe(true);
    expect(ev1.raw_date_text).toBeTruthy();

    // Verify second event — date range
    const ev2 = insertedEvents[1];
    expect(ev2.title).toBe("Bird Watching at Sungei Buloh");
    expect(ev2.source_id).toBe("bird-watching-sungei-buloh");
  });

  it("returns zeros when no events found", async () => {
    mockFetch.mockResolvedValue({
      ok: true,
      text: async () => "<div>No events</div>",
    });

    const result = await scrapeNParks();

    expect(result).toEqual({ found: 0, created: 0, updated: 0 });
    expect(upsertEvents).not.toHaveBeenCalled();
  });

  it("handles HTTP errors gracefully", async () => {
    mockFetch.mockResolvedValue({
      ok: false,
      status: 500,
    });

    // fetchPage throws on non-ok, which causes break in loop
    const result = await scrapeNParks();

    expect(result).toEqual({ found: 0, created: 0, updated: 0 });
    expect(upsertEvents).not.toHaveBeenCalled();
  });

  it("handles network failure gracefully", async () => {
    mockFetch.mockRejectedValue(new Error("Network error"));

    const result = await scrapeNParks();

    expect(result).toEqual({ found: 0, created: 0, updated: 0 });
    expect(upsertEvents).not.toHaveBeenCalled();
  });

  it("deduplicates events by source_id across pages", async () => {
    const duplicateCard = makeNParksCard({
      href: "/visit/events/duplicate-event",
      title: "Duplicate Event",
      date: "Sat, 18 Apr 2026",
      imageUrl: "/images/events/dup.jpg",
    });
    const pageHtml = makeNParksPage([duplicateCard, duplicateCard]);

    let callCount = 0;
    mockFetch.mockImplementation(async () => {
      callCount++;
      if (callCount <= 2) {
        return { ok: true, text: async () => pageHtml };
      }
      return { ok: true, text: async () => "<div>empty</div>" };
    });

    const result = await scrapeNParks();

    // Should only have 1 event despite duplicate cards
    expect(result.found).toBe(1);
  });

  it("handles JSON-parsed non-string response (e.g. JSON object)", async () => {
    // fetchPage: JSON.parse succeeds but result is not a string → returns raw text
    // The raw text happens to be a JSON object stringified, which is valid JSON but not event HTML
    const jsonObj = JSON.stringify({ status: "ok", html: "<div>no events</div>" });
    mockFetch.mockResolvedValue({
      ok: true,
      text: async () => jsonObj,
    });

    const result = await scrapeNParks();

    // No events found since the returned raw text doesn't contain event cards
    expect(result).toEqual({ found: 0, created: 0, updated: 0 });
  });

  it("handles JSON-encoded HTML response", async () => {
    const pageHtml = makeNParksPage(sampleCards);
    // NParks sometimes returns JSON-encoded HTML string
    const jsonEncoded = JSON.stringify(pageHtml);

    let callCount = 0;
    mockFetch.mockImplementation(async () => {
      callCount++;
      if (callCount === 1) {
        return { ok: true, text: async () => jsonEncoded };
      }
      return { ok: true, text: async () => "<div>empty</div>" };
    });

    const result = await scrapeNParks();

    expect(result.found).toBe(2);
  });

  // PR 3 — Inline autofix migration. Replaces the old `extraction_fallback`
  // flag-and-forget pattern (Issue #4 Solution A): instead of marking the
  // event for the 5:00 SGT cron, the scraper now invokes
  // `applyDateAutoFix(event, "nparks")` directly so DeepSeek runs (subject
  // to throttle + scrape-session dedup) during the scrape.
  it("calls applyDateAutoFix when extractDateTime returns null and raw_date_text is non-empty", async () => {
    const pageHtml = makeNParksPage([sampleCards[0]]);
    let callCount = 0;
    mockFetch.mockImplementation(async () => {
      callCount++;
      if (callCount === 1) return { ok: true, text: async () => pageHtml };
      return { ok: true, text: async () => "<div>empty</div>" };
    });

    await scrapeNParks();

    // The scraper hands the event over to applyDateAutoFix instead of
    // writing review_status="extraction_fallback".
    expect(applyDateAutoFix).toHaveBeenCalledTimes(1);
    const [event, source] = (applyDateAutoFix as ReturnType<typeof vi.fn>).mock.calls[0];
    expect(source).toBe("nparks");
    expect(event.title).toBe("Nature Walk at Botanic Gardens");
    expect(event.raw_date_text).toBeTruthy();

    const inserted = (upsertEvents as ReturnType<typeof vi.fn>).mock.calls[0][0];
    // Default applyDateAutoFix mock is a no-op — review_status stays as
    // whatever the parsed card had (null), no fallback flag stamped.
    expect(inserted[0].review_status ?? null).toBeNull();
  });

  it("propagates start_time / end_time / auto_resolved set by applyDateAutoFix", async () => {
    const pageHtml = makeNParksPage([sampleCards[0]]);
    let callCount = 0;
    mockFetch.mockImplementation(async () => {
      callCount++;
      if (callCount === 1) return { ok: true, text: async () => pageHtml };
      return { ok: true, text: async () => "<div>empty</div>" };
    });

    // Simulate a confident DeepSeek response: applyDateAutoFix mutates the
    // in-memory event before upsertEvents sees it.
    vi.mocked(applyDateAutoFix).mockImplementationOnce(async (ev) => {
      ev.start_time = "2026-04-18T09:00:00+08:00";
      ev.end_time = "2026-04-18T11:00:00+08:00";
      ev.review_status = "auto_resolved";
    });

    await scrapeNParks();

    const inserted = (upsertEvents as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(inserted[0].start_time).toBe("2026-04-18T09:00:00+08:00");
    expect(inserted[0].end_time).toBe("2026-04-18T11:00:00+08:00");
    expect(inserted[0].review_status).toBe("auto_resolved");
  });

  // Audit 2026-06-21 — P0c: 3 NParks events (Fort Canning Heritage Tour,
  // Heritage Guided Walk Rail Corridor, Plants Sounds of Nature S2) landed
  // with `start_time` set to SGT midnight even though raw_date_text and the
  // card-parser HH:MM regex both matched a real morning time. Investigation
  // suggested a poisoned `date_format_rules` DB row whose extract_logic mis-
  // derived start while leaving end_time intact. The pipeline's overwrite at
  // sources/nparks.ts:341 would replace the card-parser's good time with the
  // pipeline's bad time when the pipeline returned `start: "00:00"`.
  it("does not overwrite card-parser real time when pipeline returns midnight (audit P0c)", async () => {
    const pageHtml = makeNParksPage([sampleCards[0]]); // card has "09:00AM - 11:00AM"
    let callCount = 0;
    mockFetch.mockImplementation(async () => {
      callCount++;
      if (callCount === 1) return { ok: true, text: async () => pageHtml };
      return { ok: true, text: async () => "<div>empty</div>" };
    });

    const { extractDateTime, scheduleToISO } = await import("../../src/lib/date-handler.js");
    // Simulate the suspected DB rule poisoning: extracts the date correctly
    // but returns midnight time. Card-parser already set start 09:00 / end 11:00.
    vi.mocked(extractDateTime).mockResolvedValueOnce({
      start: "00:00",
      end: "00:00",
      date: "2026-04-18",
      endDate: null,
    });
    vi.mocked(scheduleToISO).mockReturnValueOnce([
      "2026-04-18T00:00:00+08:00",
      "2026-04-18T00:00:00+08:00",
    ]);

    await scrapeNParks();

    const inserted = (upsertEvents as ReturnType<typeof vi.fn>).mock.calls[0][0];
    // Card-parser's 09:00 must survive — pipeline's midnight must NOT
    // overwrite. Without the guard, start_time would become
    // "2026-04-18T00:00:00+08:00" (the value scheduleToISO returns above).
    // (end_time is null from the card-parser because parseDateRange returns
    // [startISO, null] for a single-date card; only multi-day ranges populate
    // end_time at the card-parser stage. Out of scope for P0c.)
    expect(inserted[0].start_time).toBe("2026-04-18T09:00:00+08:00");
    // applyDateAutoFix should NOT fire — card-parser data is good.
    expect(applyDateAutoFix).not.toHaveBeenCalled();
  });

  it("skips applyDateAutoFix when extractDateTime pipeline succeeds", async () => {
    const pageHtml = makeNParksPage([sampleCards[0]]);
    let callCount = 0;
    mockFetch.mockImplementation(async () => {
      callCount++;
      if (callCount === 1) return { ok: true, text: async () => pageHtml };
      return { ok: true, text: async () => "<div>empty</div>" };
    });

    const { extractDateTime, scheduleToISO } = await import("../../src/lib/date-handler.js");
    vi.mocked(extractDateTime).mockResolvedValueOnce({
      start: "09:00",
      end: "11:00",
      date: "2026-04-18",
      endDate: null,
    });
    vi.mocked(scheduleToISO).mockReturnValueOnce(["2026-04-18T09:00:00+08:00", null]);

    await scrapeNParks();

    expect(applyDateAutoFix).not.toHaveBeenCalled();
    const inserted = (upsertEvents as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(inserted[0].review_status ?? null).toBeNull();
  });

  // I6 (audit 2026-06-21) — detail-page price enrichment loop.
  // The listing card for "June School Holiday Programmes" / "Cyanotype Printing"
  // genuinely says "Free" so the card-level isFree fallback fires; the real
  // fee lives in the event-detail page's <strong>$X</strong> ticket panel.
  // The scraper now fetches detail pages and overrides price_min/max + is_free
  // when the detail page reveals a numeric fee.
  it("enriches price from detail page when listing card says Free but detail says $60-$72 (I6)", async () => {
    const freeCard = makeNParksCard({
      href: "/visit/events/june-school-holiday-programmes",
      title: "June School Holiday Programmes",
      date: "Mon, 15 Jun 2026 09:00AM - 11:00AM",
      imageUrl: "/images/events/junior.jpg",
      isFree: true,
    });
    const listingHtml = makeNParksPage([freeCard]);
    const detailHtml = `
      <html><body>
        <div class="events-header-parts">
          <img src="/images/default-source/default-album/_system/icons/ticket.png" alt="ticket" />
          <div><strong>$60.00 - $72.00 per Child</strong></div>
        </div>
      </body></html>
    `;

    let callCount = 0;
    mockFetch.mockImplementation(async (url: string) => {
      callCount++;
      // First call is the listing POST; second listing call returns empty
      // (so the loop terminates); subsequent calls are detail fetches.
      if (callCount === 1) return { ok: true, text: async () => listingHtml };
      if (typeof url === "string" && url.includes("/visit/events/june-school-holiday-programmes")) {
        return { ok: true, text: async () => detailHtml };
      }
      return { ok: true, text: async () => "<div>empty</div>" };
    });

    await scrapeNParks();

    const inserted = (upsertEvents as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(inserted).toHaveLength(1);
    expect(inserted[0].title).toBe("June School Holiday Programmes");
    // Detail page overrides the listing card's optimistic free flag.
    expect(inserted[0].is_free).toBe(false);
    expect(inserted[0].price_min).toBe(60);
    expect(inserted[0].price_max).toBe(72);
    expect(inserted[0].currency).toBe("SGD");
  });

  it("preserves card is_free when detail page also confirms Free (I6 negative control)", async () => {
    const freeCard = makeNParksCard({
      href: "/visit/events/free-guided-walk",
      title: "Free Guided Walk",
      date: "Sat, 20 Jun 2026 09:00AM - 11:00AM",
      imageUrl: "/images/events/walk.jpg",
      isFree: true,
    });
    const listingHtml = makeNParksPage([freeCard]);
    const detailHtml = `
      <html><body>
        <div class="events-header-parts">
          <img src="/images/default-source/default-album/_system/icons/ticket.png" alt="ticket" />
          <div><strong>Free</strong></div>
        </div>
      </body></html>
    `;

    let callCount = 0;
    mockFetch.mockImplementation(async (url: string) => {
      callCount++;
      if (callCount === 1) return { ok: true, text: async () => listingHtml };
      if (typeof url === "string" && url.includes("/visit/events/free-guided-walk")) {
        return { ok: true, text: async () => detailHtml };
      }
      return { ok: true, text: async () => "<div>empty</div>" };
    });

    await scrapeNParks();

    const inserted = (upsertEvents as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(inserted[0].is_free).toBe(true);
    // No price should be stamped on a confirmed-free event.
    expect(inserted[0].price_min ?? null).toBeNull();
    expect(inserted[0].price_max ?? null).toBeNull();
  });

  it("silently skips detail-page enrichment when the detail fetch fails (I6 best-effort)", async () => {
    const freeCard = makeNParksCard({
      href: "/visit/events/some-event",
      title: "Some Event",
      date: "Sat, 20 Jun 2026 09:00AM - 11:00AM",
      imageUrl: "/images/events/x.jpg",
      isFree: true,
    });
    const listingHtml = makeNParksPage([freeCard]);

    let callCount = 0;
    mockFetch.mockImplementation(async (url: string) => {
      callCount++;
      if (callCount === 1) return { ok: true, text: async () => listingHtml };
      if (typeof url === "string" && url.includes("/visit/events/some-event")) {
        throw new Error("network down");
      }
      return { ok: true, text: async () => "<div>empty</div>" };
    });

    // Should not throw — failures swallowed per sportshub pattern.
    await scrapeNParks();

    const inserted = (upsertEvents as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(inserted).toHaveLength(1);
    // Card-level free preserved since enrichment failed.
    expect(inserted[0].is_free).toBe(true);
  });

  it("skips applyDateAutoFix when raw_date_text is null", async () => {
    // parseEventCards normally populates raw_date_text from the
    // event-card-particular div. To simulate a card with NO date text, we
    // construct one with an empty particular div — `parseDateRange("")`
    // falls back to today's ISO and `raw_date_text` becomes null.
    const noDateCard = `
      <div class="card-wrapper event-card">
        <img class="event-card-img" src="/img.jpg" alt="No Date">
        <a class="event-card-title" href="/visit/events/no-date-event" title="No Date Event">No Date Event</a>
        <div class="event-card-particular"></div>
      </div>
    `;
    const pageHtml = makeNParksPage([noDateCard]);
    let callCount = 0;
    mockFetch.mockImplementation(async () => {
      callCount++;
      if (callCount === 1) return { ok: true, text: async () => pageHtml };
      return { ok: true, text: async () => "<div>empty</div>" };
    });

    await scrapeNParks();

    expect(applyDateAutoFix).not.toHaveBeenCalled();
    const inserted = (upsertEvents as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(inserted[0].raw_date_text ?? null).toBeNull();
    expect(inserted[0].review_status ?? null).toBeNull();
  });
});

describe("slugFromPath", () => {
  it("extracts the last path segment from a URL path", () => {
    expect(slugFromPath("/visit/events/nature-walk", "Fallback Title")).toBe("nature-walk");
  });

  it("falls back to title slugification when path is empty", () => {
    expect(slugFromPath("", "Nature Walk!")).toBe("nature-walk");
  });

  it("falls back to title slugification when path segment is too short", () => {
    expect(slugFromPath("/a/b", "My Event Title")).toBe("my-event-title");
  });

  it("truncates long slugs to 120 characters", () => {
    const longSegment = "a".repeat(200);
    expect(slugFromPath(`/visit/events/${longSegment}`, "Fallback")).toHaveLength(120);
  });

  it("truncates long title-based slugs to 120 characters", () => {
    const longTitle = "word ".repeat(50);
    const slug = slugFromPath("", longTitle);
    expect(slug.length).toBeLessThanOrEqual(120);
  });

  it("handles trailing slashes", () => {
    expect(slugFromPath("/visit/events/garden-tour/", "Fallback")).toBe("garden-tour");
  });

  it("falls back to title when href causes an exception in split", () => {
    // slugFromPath catch: when the path produces only short segments
    // and falls through to the title-based slug
    const result = slugFromPath("/a/", "My Fallback Title");
    expect(result).toBe("my-fallback-title");
  });
});

describe("parseEventCards", () => {
  it("returns empty array for HTML without event cards", () => {
    const result = parseEventCards("<div>No events here</div>");
    expect(result).toEqual([]);
  });

  it("parses a single event card with title, href, image, and date", () => {
    const html = `
      <div class="card-wrapper event-card">
        <img class="event-card-img" src="/img.jpg" alt="Test">
        <a class="event-card-title" href="/visit/events/test-event" title="Test Event">Test Event</a>
        <div class="event-card-particular">18 Apr 2026</div>
      </div>
    `;
    const result = parseEventCards(html);
    expect(result).toHaveLength(1);

    const ev = result[0];
    expect(ev.title).toBe("Test Event");
    expect(ev.source).toBe("nparks");
    expect(ev.source_id).toBe("test-event");
    expect(ev.source_url).toContain("/visit/events/test-event");
    expect(ev.image_url).toContain("/img.jpg");
    expect(ev.raw_date_text).toBe("18 Apr 2026");
    expect(ev.start_time).toContain("2026-04-18");
  });

  it("parses a free event card", () => {
    const html = `
      <div class="card-wrapper event-card">
        <img class="event-card-img" src="/img2.jpg" alt="Free Event">
        <span class="badge"> Free </span>
        <a class="event-card-title" href="/visit/events/free-walk" title="Free Walk">Free Walk</a>
        <div class="event-card-particular">20 Apr 2026</div>
      </div>
    `;
    const result = parseEventCards(html);
    expect(result).toHaveLength(1);
    expect(result[0].is_free).toBe(true);
  });

  it("handles event card where href/title regex doesn't match", () => {
    // Card with event-card-title but without proper href/title attributes
    const html = `
      <div class="card-wrapper event-card">
        <img class="event-card-img" src="/img.jpg" alt="Broken">
        <span class="event-card-title">Broken Card No Attributes</span>
        <div class="event-card-particular">18 Apr 2026</div>
      </div>
    `;
    const result = parseEventCards(html);
    // Should not produce any events since the href/title extraction fails
    expect(result).toHaveLength(0);
  });

  it("handles event card with no date text — falls back to today's date", () => {
    const html = `
      <div class="card-wrapper event-card">
        <img class="event-card-img" src="/img.jpg" alt="No Date">
        <a class="event-card-title" href="/visit/events/no-date-event" title="No Date Event">No Date Event</a>
        <div class="event-card-particular"></div>
      </div>
    `;
    const result = parseEventCards(html);
    expect(result).toHaveLength(1);
    expect(result[0].title).toBe("No Date Event");
    // start_time should be set (fallback to today via parseDateRange of empty string)
    expect(result[0].start_time).toBeTruthy();
  });

  it("handles event card with absolute HTTP href and HTTP image URL", () => {
    const html = `
      <div class="card-wrapper event-card">
        <img class="event-card-img" src="https://cdn.nparks.gov.sg/external-image.jpg" alt="Ext Event">
        <a class="event-card-title" href="https://www.nparks.gov.sg/visit/events/ext-event" title="External Event">External Event</a>
        <div class="event-card-particular">18 Apr 2026</div>
      </div>
    `;
    const result = parseEventCards(html);
    expect(result).toHaveLength(1);
    expect(result[0].source_url).toBe("https://www.nparks.gov.sg/visit/events/ext-event");
    expect(result[0].image_url).toBe("https://cdn.nparks.gov.sg/external-image.jpg");
  });

  it("handles event card with relative image path without leading slash", () => {
    const html = `
      <div class="card-wrapper event-card">
        <img class="event-card-img" src="images/noslash.jpg" alt="No Slash">
        <a class="event-card-title" href="/visit/events/no-slash-img" title="No Slash Image">No Slash Image</a>
        <div class="event-card-particular">18 Apr 2026</div>
      </div>
    `;
    const result = parseEventCards(html);
    expect(result).toHaveLength(1);
    expect(result[0].image_url).toBe("https://www.nparks.gov.sg/images/noslash.jpg");
  });

  it("handles event card without an image", () => {
    const html = `
      <div class="card-wrapper event-card">
        <a class="event-card-title" href="/visit/events/no-img-event" title="No Image Event">No Image Event</a>
        <div class="event-card-particular">18 Apr 2026</div>
      </div>
    `;
    const result = parseEventCards(html);
    expect(result).toHaveLength(1);
    expect(result[0].title).toBe("No Image Event");
    expect(result[0].image_url).toBeNull();
  });

  it("handles event card with single time but no range", () => {
    // Date block has "Sat, 04 Apr 2026 09:00AM" (single time, no range)
    const html = `
      <div class="card-wrapper event-card">
        <img class="event-card-img" src="/img.jpg" alt="Morning Walk">
        <a class="event-card-title" href="/visit/events/morning-walk" title="Morning Walk">Morning Walk</a>
        <div class="event-card-particular">Sat, 04 Apr 2026 09:00AM</div>
      </div>
    `;
    const result = parseEventCards(html);
    expect(result).toHaveLength(1);
    expect(result[0].title).toBe("Morning Walk");
    // Should set start_time with the single time applied
    expect(result[0].start_time).toContain("2026-04-04");
    expect(result[0].start_time).toContain("09:00:00+08:00");
    // No end_time range since there's only a single time
    expect(result[0].end_time).toBeNull();
  });

  it("extracts and normalizes the event type label so the categorizer fires", () => {
    const html = `
      <div class="card-wrapper event-card">
        <img class="event-card-img" src="/img.jpg" alt="Orchid Garden Tour">
        <div class="event-card-type-cost"><p>GUIDED TOURS | RECURRING<span>Free</span></p></div>
        <a class="event-card-title" href="/visit/events/orchid-tour" title="Orchid Garden Tour">Orchid Garden Tour</a>
        <div class="event-card-particular">19 Apr 2026 09:00AM - 10:00AM</div>
      </div>
    `;
    const result = parseEventCards(html);
    expect(result).toHaveLength(1);
    // Plural NParks taxonomy → singular Title Case so word-boundary keyword regex matches
    expect(result[0].description).toBe("Guided Tour | Recurring");
    expect(result[0].category).toContain("arts");
    expect(result[0].category).not.toContain("others");
  });

  it("falls back to null description when type label is missing", () => {
    const html = `
      <div class="card-wrapper event-card">
        <img class="event-card-img" src="/img.jpg" alt="Untyped Event">
        <a class="event-card-title" href="/visit/events/untyped" title="Untyped Event">Untyped Event</a>
        <div class="event-card-particular">19 Apr 2026 09:00AM - 10:00AM</div>
      </div>
    `;
    const result = parseEventCards(html);
    expect(result).toHaveLength(1);
    expect(result[0].description).toBeNull();
  });

  it("strips trailing Free badge and inner span tags, keeps Limited Period qualifier", () => {
    const html = `
      <div class="card-wrapper event-card">
        <img class="event-card-img" src="/img.jpg" alt="Botanic Show">
        <div class="event-card-type-cost"><p>EXHIBITIONS | LIMITED PERIOD <span>Free</span></p></div>
        <a class="event-card-title" href="/visit/events/show" title="Botanic Show">Botanic Show</a>
        <div class="event-card-particular">19 Apr 2026 09:00AM - 10:00AM</div>
      </div>
    `;
    const result = parseEventCards(html);
    expect(result[0].description).toBe("Exhibition | Limited Period");
    expect(result[0].category).toContain("arts");
  });

  it("normalizes WORKSHOP type to Workshop so categorizer assigns workshops", () => {
    const html = `
      <div class="card-wrapper event-card">
        <img class="event-card-img" src="/img.jpg" alt="Botany Class">
        <div class="event-card-type-cost"><p>WORKSHOP | ONE-OFF <span>Paid</span></p></div>
        <a class="event-card-title" href="/visit/events/botany" title="Botany Class">Botany Class</a>
        <div class="event-card-particular">19 Apr 2026 09:00AM - 10:00AM</div>
      </div>
    `;
    const result = parseEventCards(html);
    expect(result[0].description).toBe("Workshop | One-Off");
    expect(result[0].category).toContain("workshops");
  });

  it("extracts price from cost pill wrapped in <p> (audit: Nature Keeper $55.05)", () => {
    const html = `
      <div class="card-wrapper event-card">
        <img class="event-card-img" src="/img.jpg" alt="Nature Keeper">
        <div class="event-card-type-cost"><p>WORKSHOP | ONE-OFF $55.05</p></div>
        <a class="event-card-title" href="/visit/events/nature-keeper" title="Nature Keeper">Nature Keeper</a>
        <div class="event-card-particular">19 Apr 2026 09:00AM - 10:00AM</div>
      </div>
    `;
    const result = parseEventCards(html);
    expect(result).toHaveLength(1);
    expect(result[0].price_min).toBe(55.05);
    expect(result[0].price_max).toBe(55.05);
    expect(result[0].currency).toBe("SGD");
  });

  it("extracts price from cost pill wrapped in <span> (audit: Plant-A-Tree $22.94)", () => {
    const html = `
      <div class="card-wrapper event-card">
        <img class="event-card-img" src="/img.jpg" alt="Plant A Tree">
        <div class="event-card-type-cost"><span>WORKSHOP | RECURRING $22.94</span></div>
        <a class="event-card-title" href="/visit/events/plant-a-tree" title="Plant A Tree">Plant A Tree</a>
        <div class="event-card-particular">22 May 2026 09:00AM - 10:00AM</div>
      </div>
    `;
    const result = parseEventCards(html);
    expect(result).toHaveLength(1);
    expect(result[0].price_min).toBe(22.94);
    expect(result[0].price_max).toBe(22.94);
    expect(result[0].currency).toBe("SGD");
  });

  it("extracts price from cost pill with naked text (no inner tag)", () => {
    const html = `
      <div class="card-wrapper event-card">
        <img class="event-card-img" src="/img.jpg" alt="Naked Cost">
        <div class="event-card-type-cost">WORKSHOP | ONE-OFF $44.00</div>
        <a class="event-card-title" href="/visit/events/naked-cost" title="Naked Cost">Naked Cost</a>
        <div class="event-card-particular">22 May 2026 09:00AM - 10:00AM</div>
      </div>
    `;
    const result = parseEventCards(html);
    expect(result).toHaveLength(1);
    expect(result[0].price_min).toBe(44);
    expect(result[0].price_max).toBe(44);
    expect(result[0].currency).toBe("SGD");
    expect(result[0].description).toBe("Workshop | One-Off");
  });

  it("parses multiple event cards separated by padding", () => {
    const card1 = `
      <div class="card-wrapper event-card">
        <img class="event-card-img" src="/img1.jpg" alt="Event A">
        <a class="event-card-title" href="/visit/events/event-a" title="Event A">Event A</a>
        <div class="event-card-particular">21 Apr 2026</div>
      </div>
    `;
    const card2 = `
      <div class="card-wrapper event-card">
        <img class="event-card-img" src="/img2.jpg" alt="Event B">
        <a class="event-card-title" href="/visit/events/event-b" title="Event B">Event B</a>
        <div class="event-card-particular">22 Apr 2026</div>
      </div>
    `;
    const padding = "<!-- " + "x".repeat(1500) + " -->";
    const html = card1 + padding + card2;

    const result = parseEventCards(html);
    expect(result).toHaveLength(2);
    expect(result[0].title).toBe("Event A");
    expect(result[1].title).toBe("Event B");
  });

  // Audit 2026-06-21 — P2a Pattern A. NParks Plant-A-Tree donation events have
  // a "$300.00" cost pill on the listing card (the suggested donation amount),
  // but the event itself is FREE to attend / no fee charged — the $300 is a
  // tax-deductible contribution per tree planted, not a ticket price. The
  // event-detail page tags these as "Free Admission". Detect the literal
  // "Donation of $X" pattern in title (or "$X per tree" / "$X per donation"
  // in description) and force `is_free=true`, while preserving the donation
  // amount in `price_min`/`price_max` so the UI can still surface it.
  it("treats 'Donation of $X' titled card as free admission while preserving donation amount", () => {
    const html = `
      <div class="card-wrapper event-card">
        <img class="event-card-img" src="/img.jpg" alt="Plant A Tree">
        <div class="event-card-type-cost"><p>WORKSHOP | ONE-OFF <span>$300.00</span></p></div>
        <a class="event-card-title" href="/visit/events/event-detail/PAT_0013/1836_Donation-of-300-per-tree-Plant-A-Tree-Programme-at-Ang-Mo-Kio-Town-Garden-West-on-26-June-2026" title="Donation of $300 per tree: Plant-A-Tree Programme at Ang Mo Kio Town Garden West on 26 June 2026">Donation of $300 per tree: Plant-A-Tree Programme at Ang Mo Kio Town Garden West on 26 June 2026</a>
        <div class="event-card-particular">Fri, 26 Jun 2026 09:30AM - 10:30AM</div>
      </div>
    `;
    const result = parseEventCards(html);
    expect(result).toHaveLength(1);
    expect(result[0].is_free).toBe(true);
    // Preserve the donation amount so the UI can render "Donate $300" etc.
    expect(result[0].price_min).toBe(300);
    expect(result[0].price_max).toBe(300);
    expect(result[0].currency).toBe("SGD");
  });

  it("does not mark non-donation paid workshops as free", () => {
    // Regression guard: the donation override must not bleed into ordinary
    // priced events. A normal "$55.05" workshop card stays paid.
    const html = `
      <div class="card-wrapper event-card">
        <img class="event-card-img" src="/img.jpg" alt="Nature Keeper">
        <div class="event-card-type-cost"><p>WORKSHOP | ONE-OFF $55.05</p></div>
        <a class="event-card-title" href="/visit/events/nature-keeper" title="Nature Keeper Workshop">Nature Keeper Workshop</a>
        <div class="event-card-particular">19 Apr 2026 09:00AM - 10:00AM</div>
      </div>
    `;
    const result = parseEventCards(html);
    expect(result).toHaveLength(1);
    expect(result[0].is_free).toBe(false);
    expect(result[0].price_min).toBe(55.05);
  });
});

/**
 * #71: a rejected listing request was thrown by `fetchPage` and swallowed by
 * the page loop after only a console line, so the digest's "Fetch failures"
 * block stayed empty and an outage read like a quiet day — the
 * `catch { return null }` shape CLAUDE.md rule 2 forbids.
 */
describe("scrapeNParks — listing fetch failures must reach the digest", () => {
  beforeEach(() => {
    mockFetch.mockReset();
    resetFetchFailures();
  });

  it("records a non-OK listing response", async () => {
    mockFetch.mockResolvedValue({ ok: false, status: 500 });

    const result = await scrapeNParks();
    expect(result.found).toBe(0);

    const [f, ...rest] = drainFetchFailures();
    expect(rest).toHaveLength(0);
    expect(f).toMatchObject({ source: "nparks", status: 500 });
    expect(f.url).toContain("EventList");
  });

  it("records a thrown listing error (timeout / DNS)", async () => {
    mockFetch.mockRejectedValue(new Error("socket hang up"));

    const result = await scrapeNParks();
    expect(result.found).toBe(0);

    const [f] = drainFetchFailures();
    expect(f).toMatchObject({ source: "nparks", error: expect.stringContaining("socket hang up") });
    expect(f.status).toBeUndefined();
  });

  it("records a later page's failure even though page 1 succeeded", async () => {
    let listingCalls = 0;
    mockFetch.mockImplementation(async (url: string) => {
      if (!url.includes("EventList")) {
        return { ok: true, text: async () => "<html></html>" };
      }
      listingCalls++;
      if (listingCalls === 1) {
        return { ok: true, text: async () => makeNParksPage(sampleCards) };
      }
      return { ok: false, status: 503 };
    });

    const result = await scrapeNParks();
    expect(result.found).toBe(2);

    const [f] = drainFetchFailures();
    expect(f).toMatchObject({ source: "nparks", status: 503 });
  });
});
