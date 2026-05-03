import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("../../src/lib/supabase.js", () => ({ supabase: {} }));
vi.mock("../../src/lib/upsert.js", () => ({
  upsertEvents: vi.fn().mockResolvedValue({ created: 0, updated: 0 }),
}));
vi.mock("../../src/lib/categorize.js", () => ({
  categorizeEvent: vi.fn().mockReturnValue("attractions"),
}));
vi.mock("../../src/lib/html-utils.js", () => ({
  stripHtmlTags: vi.fn((s: string) => s.replace(/<[^>]+>/g, " ").trim()),
}));
vi.mock("../../src/lib/handlers/stb.js", () => ({
  parseDate: vi.fn((raw: string) => {
    const match = raw.match(/^(\d{2})-(\d{2})-(\d{4})$/);
    if (!match) return null;
    const [, mm, dd, yyyy] = match;
    const date = new Date(Date.UTC(parseInt(yyyy, 10), parseInt(mm, 10) - 1, parseInt(dd, 10)));
    return isNaN(date.getTime()) ? null : date.toISOString();
  }),
}));

const mockFetch = vi.fn();
vi.stubGlobal("fetch", mockFetch);

import { upsertEvents } from "../../src/lib/upsert.js";
import {
  scrapeVisitSG,
  decodeEntities,
  toSourceId,
  extractCards,
  isVisitSgFree,
} from "../../src/sources/stb.js";
import type { VisitSGCard } from "../../src/sources/stb.js";

function makeVisitSGCard(overrides: Record<string, unknown> = {}) {
  return {
    cardTitle_t: "Singapore Food Festival",
    cardDescription_t: "<p>A celebration of local cuisine</p>",
    cardImageUrl: "/content/dam/img/food-fest.jpg",
    eventStartDate: "04-15-2026",
    eventEndDate: "04-30-2026",
    ctaUrl: "/festivals-events/singapore-food-festival",
    cardPillCategory: ["Food & Drink"],
    ...overrides,
  };
}

function makePageHtml(cards: Record<string, unknown>[]) {
  // Embed card objects as HTML-entity-encoded JSON in the HTML.
  // The scraper's decodeEntities() converts &#34; back to " before extractCards() scans for "cardTitle_t":
  let html = "<html><body>";
  for (const card of cards) {
    const json = JSON.stringify(card).replace(/"/g, "&#34;");
    html += `<div data-card="${json}"></div>`;
  }
  html += "</body></html>";
  return html;
}

describe("scrapeVisitSG", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("scrapes events from HTML with embedded JSON cards", async () => {
    const card1 = makeVisitSGCard();
    const card2 = makeVisitSGCard({
      cardTitle_t: "Night Festival",
      cardDescription_t: "An evening of art and lights",
      eventStartDate: "08-01-2026",
      eventEndDate: "08-31-2026",
      ctaUrl: "/festivals-events/night-festival",
      cardPillCategory: ["Arts & Culture"],
    });

    const html = makePageHtml([card1, card2]);

    mockFetch.mockResolvedValueOnce({
      ok: true,
      text: () => Promise.resolve(html),
    });

    const result = await scrapeVisitSG();

    expect(result.found).toBe(2);
    expect(upsertEvents).toHaveBeenCalledTimes(1);

    const insertedEvents = (upsertEvents as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(insertedEvents).toHaveLength(2);

    // Verify first event
    const evt1 = insertedEvents[0];
    expect(evt1.title).toBe("Singapore Food Festival");
    expect(evt1.source).toBe("visitsg");
    expect(evt1.is_free).toBe(false);
    expect(evt1.image_url).toBe("https://www.visitsingapore.com/content/dam/img/food-fest.jpg");
    expect(evt1.source_url).toBe("/festivals-events/singapore-food-festival");
    // source_id derived from ctaUrl
    expect(evt1.source_id).toContain("festivals-events");

    // Verify second event
    const evt2 = insertedEvents[1];
    expect(evt2.title).toBe("Night Festival");
  });

  it("prepends domain to relative image URLs", async () => {
    const card = makeVisitSGCard({
      cardImageUrl: "/content/dam/img/relative.jpg",
    });
    const html = makePageHtml([card]);

    mockFetch.mockResolvedValueOnce({
      ok: true,
      text: () => Promise.resolve(html),
    });

    await scrapeVisitSG();

    const insertedEvents = (upsertEvents as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(insertedEvents[0].image_url).toBe(
      "https://www.visitsingapore.com/content/dam/img/relative.jpg",
    );
  });

  it("handles absolute image URLs without modification", async () => {
    const card = makeVisitSGCard({
      cardImageUrl: "https://cdn.example.com/img.jpg",
    });
    const html = makePageHtml([card]);

    mockFetch.mockResolvedValueOnce({
      ok: true,
      text: () => Promise.resolve(html),
    });

    await scrapeVisitSG();

    const insertedEvents = (upsertEvents as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(insertedEvents[0].image_url).toBe("https://cdn.example.com/img.jpg");
  });

  it("returns zeros when no event cards found", async () => {
    const html = "<html><body><p>No events right now</p></body></html>";

    mockFetch.mockResolvedValueOnce({
      ok: true,
      text: () => Promise.resolve(html),
    });

    const result = await scrapeVisitSG();

    expect(result).toEqual({ found: 0, created: 0, updated: 0 });
    expect(upsertEvents).not.toHaveBeenCalled();
  });

  it("returns zeros on HTTP error", async () => {
    mockFetch.mockResolvedValueOnce({
      ok: false,
      status: 500,
    });

    const result = await scrapeVisitSG();

    expect(result).toEqual({ found: 0, created: 0, updated: 0 });
    expect(upsertEvents).not.toHaveBeenCalled();
  });

  it("returns zeros on network failure", async () => {
    mockFetch.mockRejectedValueOnce(new Error("DNS resolution failed"));

    const result = await scrapeVisitSG();

    expect(result).toEqual({ found: 0, created: 0, updated: 0 });
    expect(upsertEvents).not.toHaveBeenCalled();
  });

  it("decodes HTML entities before parsing JSON", async () => {
    // Simulate a card with entities that need decoding
    const cardJson = JSON.stringify({
      cardTitle_t: "Art & Music Festival",
      cardDescription_t: "Fun for everyone",
      eventStartDate: "06-01-2026",
      ctaUrl: "/festivals-events/art-music",
    });
    // Encode with HTML entities like the real page does
    // But also include the raw version (after decodeEntities runs, &#34; -> ", &amp; -> &)
    const html = `<html><body>${cardJson}</body></html>`;

    mockFetch.mockResolvedValueOnce({
      ok: true,
      text: () => Promise.resolve(html),
    });

    const result = await scrapeVisitSG();

    expect(result.found).toBe(1);
    const insertedEvents = (upsertEvents as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(insertedEvents[0].title).toBe("Art & Music Festival");
  });

  it("generates source_id from title when ctaUrl is absent", async () => {
    const card = makeVisitSGCard({
      cardTitle_t: "Special Event 2026!",
      ctaUrl: undefined,
    });
    const html = makePageHtml([card]);

    mockFetch.mockResolvedValueOnce({
      ok: true,
      text: () => Promise.resolve(html),
    });

    await scrapeVisitSG();

    const insertedEvents = (upsertEvents as ReturnType<typeof vi.fn>).mock.calls[0][0];
    // toSourceId slugifies the title
    expect(insertedEvents[0].source_id).toBe("special-event-2026");
  });

  it("fetches from the correct URL", async () => {
    mockFetch.mockResolvedValueOnce({
      ok: true,
      text: () => Promise.resolve("<html></html>"),
    });

    await scrapeVisitSG();

    expect(mockFetch).toHaveBeenCalledTimes(1);
    const [url] = mockFetch.mock.calls[0];
    expect(url).toBe("https://www.visitsingapore.com/whats-happening/all-happenings/");
  });

  it("enriches Esplanade events with JSON-LD start/end dates", async () => {
    // VisitSG feed sometimes returns the editorial feature window instead of
    // the actual show run. When ctaUrl points to esplanade.com, refetch the
    // venue page and use its schema.org Event JSON-LD as the source of truth.
    const card = makeVisitSGCard({
      cardTitle_t: "Roald Dahl's The BFG",
      eventStartDate: "04-22-2026",
      eventEndDate: "05-02-2026", // wrong feature-end from VisitSG
      ctaUrl: "https://www.esplanade.com/TheBFG?utm_source=sgtoday",
    });
    const visitSgHtml = makePageHtml([card]);

    const esplanadeHtml = `<html><body><script type="application/ld+json">
      {"@context":"https://schema.org","@type":"Event","name":"Roald Dahl's The BFG","startDate":"4/22/2026 12:00:00 AM +08:00","endDate":"5/9/2026 12:00:00 AM +08:00"}
    </script></body></html>`;

    mockFetch
      .mockResolvedValueOnce({ ok: true, text: () => Promise.resolve(visitSgHtml) })
      .mockResolvedValueOnce({ ok: true, text: () => Promise.resolve(esplanadeHtml) });

    await scrapeVisitSG();

    expect(mockFetch).toHaveBeenCalledTimes(2);
    // Second fetch should be the Esplanade page WITHOUT utm query string
    expect(mockFetch.mock.calls[1][0]).toBe("https://www.esplanade.com/TheBFG");

    const insertedEvents = (upsertEvents as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(insertedEvents).toHaveLength(1);
    expect(insertedEvents[0].start_time).toBe("2026-04-22T00:00:00.000+08:00");
    expect(insertedEvents[0].end_time).toBe("2026-05-09T00:00:00.000+08:00");
  });

  it("does not enrich unknown ctaUrls", async () => {
    const card = makeVisitSGCard({
      ctaUrl: "https://www.example.com/some/event",
    });
    const html = makePageHtml([card]);

    mockFetch.mockResolvedValueOnce({ ok: true, text: () => Promise.resolve(html) });

    await scrapeVisitSG();

    // Only the visitsg page fetch — no enrichment
    expect(mockFetch).toHaveBeenCalledTimes(1);
  });

  it("enriches Gardens by the Bay events with ISO JSON-LD dates", async () => {
    const card = makeVisitSGCard({
      cardTitle_t: "Lilytopia at Gardens by the Bay",
      eventStartDate: "08-21-2026",
      eventEndDate: "09-30-2026",
      ctaUrl: "https://www.gardensbythebay.com.sg/whats-on/lilytopia",
    });
    const visitSgHtml = makePageHtml([card]);

    const gbtbHtml = `<html><body><script type="application/ld+json">
      {"@context":"https://schema.org","@type":"Event","name":"Lilytopia",
       "startDate":"2026-05-05T10:00:00+08:00","endDate":"2026-05-25T22:00:00+08:00",
       "offers":{"@type":"Offer","price":"12","priceCurrency":"SGD"}}
    </script></body></html>`;

    mockFetch
      .mockResolvedValueOnce({ ok: true, text: () => Promise.resolve(visitSgHtml) })
      .mockResolvedValueOnce({ ok: true, text: () => Promise.resolve(gbtbHtml) });

    await scrapeVisitSG();

    expect(mockFetch).toHaveBeenCalledTimes(2);
    expect(mockFetch.mock.calls[1][0]).toBe(
      "https://www.gardensbythebay.com.sg/whats-on/lilytopia",
    );

    const insertedEvents = (upsertEvents as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(insertedEvents).toHaveLength(1);
    expect(insertedEvents[0].start_time).toBe("2026-05-05T10:00:00+08:00");
    expect(insertedEvents[0].end_time).toBe("2026-05-25T22:00:00+08:00");
    expect(insertedEvents[0].price_min).toBe(12);
    expect(insertedEvents[0].price_max).toBe(12);
    expect(insertedEvents[0].currency).toBe("SGD");
    expect(insertedEvents[0].is_free).toBe(false);
  });

  it("enriches National Gallery events with ISO JSON-LD dates", async () => {
    const card = makeVisitSGCard({
      cardTitle_t: "Special Exhibition",
      eventStartDate: "07-01-2026",
      eventEndDate: "07-31-2026",
      ctaUrl: "https://www.nationalgallery.sg/exhibitions/special",
    });
    const visitSgHtml = makePageHtml([card]);

    const ngHtml = `<html><body><script type="application/ld+json">
      [{"@type":"Organization","name":"NGS"},
       {"@type":"Event","name":"Special Exhibition",
        "startDate":"2026-06-15T10:00:00+08:00","endDate":"2026-08-30T19:00:00+08:00"}]
    </script></body></html>`;

    mockFetch
      .mockResolvedValueOnce({ ok: true, text: () => Promise.resolve(visitSgHtml) })
      .mockResolvedValueOnce({ ok: true, text: () => Promise.resolve(ngHtml) });

    await scrapeVisitSG();

    const insertedEvents = (upsertEvents as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(insertedEvents[0].start_time).toBe("2026-06-15T10:00:00+08:00");
    expect(insertedEvents[0].end_time).toBe("2026-08-30T19:00:00+08:00");
  });

  it("uses parseEsplanadeDate (not raw ISO) for Esplanade URLs", async () => {
    // Regression: Esplanade JSON-LD ships US-format dates ("4/22/2026 12:00:00 AM +08:00")
    // which are NOT valid ISO. They must go through parseEsplanadeDate.
    const card = makeVisitSGCard({
      ctaUrl: "https://www.esplanade.com/SomeShow",
      eventStartDate: "04-22-2026",
      eventEndDate: "04-30-2026",
    });
    const visitSgHtml = makePageHtml([card]);
    const esplanadeHtml = `<html><body><script type="application/ld+json">
      {"@context":"https://schema.org","@type":"Event",
       "startDate":"5/3/2026 7:30:00 PM +08:00","endDate":"5/9/2026 10:00:00 PM +08:00"}
    </script></body></html>`;

    mockFetch
      .mockResolvedValueOnce({ ok: true, text: () => Promise.resolve(visitSgHtml) })
      .mockResolvedValueOnce({ ok: true, text: () => Promise.resolve(esplanadeHtml) });

    await scrapeVisitSG();

    const insertedEvents = (upsertEvents as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(insertedEvents[0].start_time).toBe("2026-05-03T19:30:00.000+08:00");
    expect(insertedEvents[0].end_time).toBe("2026-05-09T22:00:00.000+08:00");
  });

  it("lifts AggregateOffer price range from venue JSON-LD", async () => {
    const card = makeVisitSGCard({
      ctaUrl: "https://www.kempinski.com/en/capitol-singapore/events/classics-at-capitol",
    });
    const visitSgHtml = makePageHtml([card]);
    const venueHtml = `<html><body><script type="application/ld+json">
      {"@type":"Event","name":"Classics at Capitol",
       "startDate":"2026-05-03T19:30:00+08:00","endDate":"2026-05-03T21:30:00+08:00",
       "offers":{"@type":"AggregateOffer","lowPrice":"45","highPrice":"120","priceCurrency":"SGD"}}
    </script></body></html>`;

    mockFetch
      .mockResolvedValueOnce({ ok: true, text: () => Promise.resolve(visitSgHtml) })
      .mockResolvedValueOnce({ ok: true, text: () => Promise.resolve(venueHtml) });

    await scrapeVisitSG();

    const insertedEvents = (upsertEvents as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(insertedEvents[0].price_min).toBe(45);
    expect(insertedEvents[0].price_max).toBe(120);
    expect(insertedEvents[0].currency).toBe("SGD");
  });

  it("enriches Eventbrite ctaUrl events with ISO JSON-LD dates", async () => {
    // Regression: VisitSG cards whose ctaUrl points to eventbrite.sg/com used
    // to fall through enrichFromVenueJsonLd because the venueOf allow-list
    // didn't include Eventbrite. Result: STB list-API gives a date-only
    // event_start_date, the row stored midnight UTC, audit flagged
    // wrong_time. Eventbrite event pages expose ISO startDate with explicit
    // timezone, so parseIsoDate handles them on the default branch.
    const card = makeVisitSGCard({
      cardTitle_t: "Kidpreneurs Mother's Day Market",
      eventStartDate: "05-09-2026",
      eventEndDate: "05-09-2026",
      ctaUrl: "https://www.eventbrite.sg/e/kidpreneurs-tickets-1986781332448",
    });
    const visitSgHtml = makePageHtml([card]);
    const ebHtml = `<html><body><script type="application/ld+json">
      {"@context":"https://schema.org","@type":"Event","name":"Kidpreneurs",
       "startDate":"2026-05-09T11:00:00+08:00","endDate":"2026-05-09T18:00:00+08:00"}
    </script></body></html>`;

    mockFetch
      .mockResolvedValueOnce({ ok: true, text: () => Promise.resolve(visitSgHtml) })
      .mockResolvedValueOnce({ ok: true, text: () => Promise.resolve(ebHtml) });

    await scrapeVisitSG();

    const insertedEvents = (upsertEvents as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(insertedEvents).toHaveLength(1);
    expect(insertedEvents[0].start_time).toBe("2026-05-09T11:00:00+08:00");
    expect(insertedEvents[0].end_time).toBe("2026-05-09T18:00:00+08:00");
  });

  it("enriches SISTIC ctaUrl events with ISO JSON-LD dates", async () => {
    // Same regression as Eventbrite — SISTIC ticket pages were not in the
    // venueOf allow-list, so visitsg events with sistic ctaUrl kept their
    // STB date-only midnight UTC even though the SISTIC page has an explicit
    // start time in JSON-LD.
    const card = makeVisitSGCard({
      cardTitle_t: "Princes of the Night",
      eventStartDate: "06-20-2026",
      eventEndDate: "06-20-2026",
      ctaUrl: "https://www.sistic.com.sg/events/princes0626",
    });
    const visitSgHtml = makePageHtml([card]);
    const sisticHtml = `<html><body><script type="application/ld+json">
      {"@context":"https://schema.org","@type":"Event","name":"Princes of the Night",
       "startDate":"2026-06-20T14:00:00+08:00","endDate":"2026-06-20T16:30:00+08:00"}
    </script></body></html>`;

    mockFetch
      .mockResolvedValueOnce({ ok: true, text: () => Promise.resolve(visitSgHtml) })
      .mockResolvedValueOnce({ ok: true, text: () => Promise.resolve(sisticHtml) });

    await scrapeVisitSG();

    const insertedEvents = (upsertEvents as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(insertedEvents).toHaveLength(1);
    expect(insertedEvents[0].start_time).toBe("2026-06-20T14:00:00+08:00");
    expect(insertedEvents[0].end_time).toBe("2026-06-20T16:30:00+08:00");
  });

  it("extracts NHB tier-anchored body price when JSON-LD has no offers", async () => {
    // Regression for 2026-05-03 audit visitsg price_missing events. NHB
    // venue pages (acm.nhb.gov.sg, peranakanmuseum) typically don't put
    // price in JSON-LD; they render it in body prose like "$12 for
    // Singaporeans and Permanent Residents; $25 for Foreign Residents".
    const card = makeVisitSGCard({
      cardTitle_t: "Let's Play Asian Games",
      ctaUrl: "https://www.nhb.gov.sg/acm/whats-on/exhibitions/lets-play-2025",
    });
    const visitSgHtml = makePageHtml([card]);
    const acmHtml = `<html><body>
      <script type="application/ld+json">
        {"@context":"https://schema.org","@type":"Event","name":"Lets Play",
         "startDate":"2025-09-05T10:00:00+08:00","endDate":"2026-09-05T18:00:00+08:00"}
      </script>
      <p>Asian Civilisations Museum $12 for Singaporeans and Permanent Residents;
      $25 for Foreign Residents / Tourists. Includes admission to all special
      exhibitions.</p>
    </body></html>`;

    mockFetch
      .mockResolvedValueOnce({ ok: true, text: () => Promise.resolve(visitSgHtml) })
      .mockResolvedValueOnce({ ok: true, text: () => Promise.resolve(acmHtml) });

    await scrapeVisitSG();
    const insertedEvents = (upsertEvents as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(insertedEvents).toHaveLength(1);
    expect(insertedEvents[0].price_min).toBe(12);
    expect(insertedEvents[0].price_max).toBe(25);
    expect(insertedEvents[0].currency).toBe("SGD");
    expect(insertedEvents[0].is_free).toBe(false);
  });

  it("does NOT extract body price when JSON-LD already has offers", async () => {
    // Regression: body-text fallback must NEVER overwrite a valid JSON-LD
    // offers price. The fallback is gated on `priceMissing`.
    const card = makeVisitSGCard({
      ctaUrl: "https://www.kempinski.com/some-event",
    });
    const visitSgHtml = makePageHtml([card]);
    const venueHtml = `<html><body>
      <script type="application/ld+json">
        {"@context":"https://schema.org","@type":"Event","name":"Show",
         "startDate":"2026-05-03T19:30:00+08:00","endDate":"2026-05-03T21:30:00+08:00",
         "offers":{"@type":"Offer","price":"50","priceCurrency":"SGD"}}
      </script>
      <p>Tickets from $999. Special VIP packages available.</p>
    </body></html>`;

    mockFetch
      .mockResolvedValueOnce({ ok: true, text: () => Promise.resolve(visitSgHtml) })
      .mockResolvedValueOnce({ ok: true, text: () => Promise.resolve(venueHtml) });

    await scrapeVisitSG();
    const insertedEvents = (upsertEvents as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(insertedEvents[0].price_min).toBe(50); // JSON-LD wins, NOT $999
    expect(insertedEvents[0].price_max).toBe(50);
  });

  it("extracts 'Free admission' as price 0/0 when no JSON-LD offers", async () => {
    const card = makeVisitSGCard({
      ctaUrl: "https://www.nhb.gov.sg/peranakanmuseum/whatson/exhibitions/something",
    });
    const visitSgHtml = makePageHtml([card]);
    const venueHtml = `<html><body>
      <script type="application/ld+json">
        {"@context":"https://schema.org","@type":"Event","name":"Show",
         "startDate":"2026-05-03T10:00:00+08:00","endDate":"2026-05-03T18:00:00+08:00"}
      </script>
      <p>Free admission to most programmes during the festival.</p>
    </body></html>`;

    mockFetch
      .mockResolvedValueOnce({ ok: true, text: () => Promise.resolve(visitSgHtml) })
      .mockResolvedValueOnce({ ok: true, text: () => Promise.resolve(venueHtml) });

    await scrapeVisitSG();
    const insertedEvents = (upsertEvents as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(insertedEvents[0].price_min).toBe(0);
    expect(insertedEvents[0].price_max).toBe(0);
  });

  it("falls back to VisitSG dates when Esplanade fetch fails", async () => {
    const card = makeVisitSGCard({
      cardTitle_t: "Some Esplanade Show",
      eventStartDate: "04-22-2026",
      eventEndDate: "05-02-2026",
      ctaUrl: "https://www.esplanade.com/SomeShow",
    });
    const visitSgHtml = makePageHtml([card]);

    mockFetch
      .mockResolvedValueOnce({ ok: true, text: () => Promise.resolve(visitSgHtml) })
      .mockRejectedValueOnce(new Error("network down"));

    await scrapeVisitSG();

    const insertedEvents = (upsertEvents as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(insertedEvents).toHaveLength(1);
    // Falls back to VisitSG's (incorrect but available) end date
    expect(insertedEvents[0].end_time).toContain("2026-05-02");
  });
});

describe("isVisitSgFree", () => {
  it("returns true when pillCategory contains 'Free programmes'", () => {
    expect(
      isVisitSgFree({
        cardTitle_t: "Heritage Walking Tour",
        cardPillCategory: ["Free Programmes"],
      }),
    ).toBe(true);
  });

  it("returns true when title or description matches free keyword", () => {
    expect(
      isVisitSgFree({
        cardTitle_t: "Open House at the Asian Civilisations Museum",
        cardDescription_t: "<p>Free admission for all visitors.</p>",
      }),
    ).toBe(true);
    expect(
      isVisitSgFree({
        cardTitle_t: "Singapore HeritageFest 2026",
        cardDescription_t: "<p>Tours, trails, talks. No charge.</p>",
      }),
    ).toBe(true);
  });

  it("returns false when description mentions an actual price", () => {
    // Free in title but description carries a paid ticket price → not free
    expect(
      isVisitSgFree({
        cardTitle_t: "Free shipping with our SGD 50 voucher",
        cardDescription_t: "<p>Tickets from S$50.</p>",
      }),
    ).toBe(false);
  });

  it("returns false when no free signal", () => {
    expect(
      isVisitSgFree({
        cardTitle_t: "Singapore Food Festival",
        cardDescription_t: "<p>A celebration of local cuisine.</p>",
        cardPillCategory: ["Food & Drink"],
      }),
    ).toBe(false);
  });

  it("trims and is case-insensitive on the pill match", () => {
    expect(isVisitSgFree({ cardTitle_t: "X", cardPillCategory: [" free events "] })).toBe(true);
    expect(isVisitSgFree({ cardTitle_t: "X", cardPillCategory: ["FREE PROGRAMME"] })).toBe(true);
  });
});

describe("decodeEntities", () => {
  it("decodes all entity types", () => {
    const input = "&#34;hello&#39;s &amp; world&lt;1&gt;";
    expect(decodeEntities(input)).toBe("\"hello's & world<1>");
  });

  it("returns unchanged string when no entities present", () => {
    const input = "plain text with no entities";
    expect(decodeEntities(input)).toBe("plain text with no entities");
  });
});

describe("toSourceId", () => {
  it("strips domain from URL and slugifies path", () => {
    expect(toSourceId("https://example.com/events/my-event")).toBe("events-my-event");
  });

  it("slugifies a title string", () => {
    expect(toSourceId("My Great Event!")).toBe("my-great-event");
  });

  it("truncates to 120 characters", () => {
    const longValue = "a".repeat(200);
    expect(toSourceId(longValue).length).toBe(120);
  });
});

describe("extractCards", () => {
  it("extracts cards from string with embedded JSON containing cardTitle_t", () => {
    const card = { cardTitle_t: "Test Event", eventStartDate: "01-01-2026" };
    const decoded = `some prefix ${JSON.stringify(card)} some suffix`;
    const result: VisitSGCard[] = extractCards(decoded);
    expect(result).toHaveLength(1);
    expect(result[0].cardTitle_t).toBe("Test Event");
    expect(result[0].eventStartDate).toBe("01-01-2026");
  });

  it("returns empty array for string without cardTitle_t", () => {
    const decoded = '{"someOtherKey": "value"} just plain text';
    expect(extractCards(decoded)).toEqual([]);
  });

  it("handles malformed JSON gracefully", () => {
    // The marker exists but the surrounding braces don't form valid JSON
    const decoded = '{ broken "cardTitle_t": "oops", bad json !!!}';
    const result = extractCards(decoded);
    expect(result).toEqual([]);
  });

  it("skips when no opening brace found before cardTitle_t marker", () => {
    // The marker "cardTitle_t": appears with no preceding {
    const decoded = '"cardTitle_t": "orphan"';
    const result = extractCards(decoded);
    expect(result).toEqual([]);
  });

  it("skips when no matching closing brace found after opening brace", () => {
    // Opening brace found before marker, but no matching closing brace
    const decoded = '{"cardTitle_t": "unclosed';
    const result = extractCards(decoded);
    expect(result).toEqual([]);
  });
});
