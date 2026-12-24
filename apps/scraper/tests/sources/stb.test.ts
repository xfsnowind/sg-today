import { readFileSync } from "node:fs";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import type { ScraperEvent } from "@sg-today/types";

// The real STB date parser, tag stripping and categorisation run; only the
// database (the in-memory fake, empty) and the write are stood in for.
const db = await vi.hoisted(async () => {
  const { fakeSupabase } = await import("../helpers/supabase-fake.js");
  return fakeSupabase();
});
vi.mock("../../src/lib/store/supabase.js", () => ({ supabase: db.client }));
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
import {
  decodeEntities,
  toSourceId,
  extractCards,
  isVisitSgFree,
} from "../../src/lib/handlers/visitsg-cards.js";
import type { VisitSGCard } from "../../src/lib/handlers/visitsg-cards.js";
import { scrapeVisitSG } from "../../src/sources/stb.js";
import { renderHealthDigest } from "../lib/render-digest.js";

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

const PAGE_URL = "https://www.visitsingapore.com/whats-happening/all-happenings/";

/**
 * Answer the all-happenings page with `listing`, and any other URL (a venue
 * page) with `venue`: its HTML, or an Error to throw. With no `venue`, a venue
 * request answers 404.
 */
function serve(listing: string, venue?: string | Error) {
  mockFetch.mockImplementation(async (url: string) => {
    if (url === PAGE_URL) return { ok: true, text: () => Promise.resolve(listing) };
    if (venue instanceof Error) throw venue;
    if (venue === undefined) return { ok: false, status: 404, text: () => Promise.resolve("") };
    return { ok: true, text: () => Promise.resolve(venue) };
  });
}

/** The venue pages requested, in no particular order. */
const venueUrls = () =>
  mockFetch.mock.calls.map(([url]) => String(url)).filter((url) => url !== PAGE_URL);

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

    serve(html);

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
    expect(evt1.source_id).toBe("festivals-events-singapore-food-festival");
    expect(evt1.description).toBe("A celebration of local cuisine");
    // The STB card's dates are date-only and land on UTC midnight, 08:00 SGT
    // (#261, open; pinned as it is).
    expect(evt1.start_time).toBe("2026-04-15T00:00:00.000Z");
    expect(evt1.end_time).toBe("2026-04-30T00:00:00.000Z");

    // Verify second event
    const evt2 = insertedEvents[1];
    expect(evt2.title).toBe("Night Festival");
  });

  // #86 — upsertEvents computes the category, so the pill has to reach it.
  it("hands the card's pill categories to upsert as the category hint", async () => {
    const html = makePageHtml([
      makeVisitSGCard({ cardPillCategory: ["Arts & Culture", "Family"] }),
    ]);
    serve(html);

    await scrapeVisitSG();

    const [evt] = (upsertEvents as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(evt._categoryHint).toBe("Arts & Culture Family");
  });

  it("prepends domain to relative image URLs", async () => {
    const card = makeVisitSGCard({
      cardImageUrl: "/content/dam/img/relative.jpg",
    });
    const html = makePageHtml([card]);

    serve(html);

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

    serve(html);

    await scrapeVisitSG();

    const insertedEvents = (upsertEvents as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(insertedEvents[0].image_url).toBe("https://cdn.example.com/img.jpg");
  });

  // #120 changed this deliberately: it returned `{found: 0}` and read like a
  // quiet day. The all-happenings page always lists events, so a 200 with no
  // card is a broken page or a redesign, and the run must fail.
  it("throws when the page holds no event card", async () => {
    const html = "<html><body><p>No events right now</p></body></html>";

    serve(html);

    await expect(scrapeVisitSG()).rejects.toThrow('"cardTitle_t":');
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

    serve(html);

    const result = await scrapeVisitSG();

    expect(result.found).toBe(1);
    const insertedEvents = (upsertEvents as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(insertedEvents[0].title).toBe("Art & Music Festival");
  });

  // #636: the page is an attribute, and the description inside it is HTML of its own.
  it("decodes the entities of a description, which the page holds encoded twice", async () => {
    const card = makeVisitSGCard({
      cardDescription_t:
        "<p>Neil Chua (Ruan &amp; singing bowls)&nbsp;plays &ldquo;ILYSB&rdquo; by P&aacute;n.&nbsp;</p>",
    });
    const attribute = JSON.stringify(card).replace(/&/g, "&amp;").replace(/"/g, "&#34;");

    serve(`<html><body><div data-props="${attribute}"></div></body></html>`);
    await scrapeVisitSG();

    const [event] = (upsertEvents as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(event.description).toBe("Neil Chua (Ruan & singing bowls) plays “ILYSB” by Pán.");
  });

  it("generates source_id from title when ctaUrl is absent", async () => {
    const card = makeVisitSGCard({
      cardTitle_t: "Special Event 2026!",
      ctaUrl: undefined,
    });
    const html = makePageHtml([card]);

    serve(html);

    await scrapeVisitSG();

    const insertedEvents = (upsertEvents as ReturnType<typeof vi.fn>).mock.calls[0][0];
    // toSourceId slugifies the title
    expect(insertedEvents[0].source_id).toBe("special-event-2026");
  });

  it("fetches from the correct URL", async () => {
    serve(makePageHtml([makeVisitSGCard()]));

    await scrapeVisitSG();

    expect(mockFetch.mock.calls.map(([url]) => url)).toEqual([
      "https://www.visitsingapore.com/whats-happening/all-happenings/",
    ]);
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

    serve(visitSgHtml, esplanadeHtml);

    await scrapeVisitSG();

    // The Esplanade page is read WITHOUT the utm query string
    expect(venueUrls()).toEqual(["https://www.esplanade.com/TheBFG"]);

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

    serve(html);

    await scrapeVisitSG();

    // Only the visitsg page fetch — no enrichment
    expect(venueUrls()).toEqual([]);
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

    serve(visitSgHtml, gbtbHtml);

    await scrapeVisitSG();

    expect(venueUrls()).toEqual(["https://www.gardensbythebay.com.sg/whats-on/lilytopia"]);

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

    serve(visitSgHtml, ngHtml);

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

    serve(visitSgHtml, esplanadeHtml);

    await scrapeVisitSG();

    const insertedEvents = (upsertEvents as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(insertedEvents[0].start_time).toBe("2026-05-03T19:30:00.000+08:00");
    expect(insertedEvents[0].end_time).toBe("2026-05-09T22:00:00.000+08:00");
  });

  // #598: it was written as "2027-02-30T…", which Postgres refuses with the batch.
  it("keeps the card's dates when the Esplanade page names a day that does not exist", async () => {
    resetStructureWarnings();
    const card = makeVisitSGCard({
      cardTitle_t: "SOLO",
      ctaUrl: "https://www.esplanade.com/SomeShow",
      eventStartDate: "02-27-2027",
      eventEndDate: "02-28-2027",
    });
    const esplanadeHtml = `<html><body><script type="application/ld+json">
      {"@context":"https://schema.org","@type":"Event",
       "startDate":"2/30/2027 7:30:00 PM +08:00","endDate":"2/31/2027 10:00:00 PM +08:00"}
    </script></body></html>`;
    serve(makePageHtml([card]), esplanadeHtml);

    await scrapeVisitSG();

    const [[row]] = (upsertEvents as ReturnType<typeof vi.fn>).mock.calls[0];
    expect(row.start_time).toBe("2027-02-27T00:00:00.000Z");
    expect(row.end_time).toBe("2027-02-28T00:00:00.000Z");
    expect(drainStructureWarnings().map((w) => [w.source, w.kind, w.detail])).toEqual([
      ["visitsg", "unwritten", expect.stringMatching(/^"30 Feb 2027".*no date was read/)],
      ["visitsg", "unwritten", expect.stringMatching(/^"31 Feb 2027".*no date was read/)],
    ]);
  });

  it("skips a venue page that will not parse, and reads the next one", async () => {
    const pages: Record<string, unknown> = {
      "https://www.esplanade.com/broken": 20270305,
      "https://www.esplanade.com/good": "3/5/2027 8:00:00 PM +08:00",
    };
    const listing = makePageHtml(
      Object.keys(pages).map((ctaUrl) =>
        makeVisitSGCard({ ctaUrl, eventStartDate: "03-01-2027", eventEndDate: "03-31-2027" }),
      ),
    );
    mockFetch.mockImplementation(async (url: string) => ({
      ok: true,
      text: async () =>
        url === PAGE_URL
          ? listing
          : `<script type="application/ld+json">
              ${JSON.stringify({ "@type": "Event", startDate: pages[url] })}</script>`,
    }));

    await scrapeVisitSG();

    const rows = vi.mocked(upsertEvents).mock.calls[0][0] as ScraperEvent[];
    expect(rows.map((row) => row.start_time)).toEqual([
      "2027-03-01T00:00:00.000Z",
      "2027-03-05T20:00:00.000+08:00",
    ]);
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

    serve(visitSgHtml, venueHtml);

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

    serve(visitSgHtml, ebHtml);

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

    serve(visitSgHtml, sisticHtml);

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

    serve(visitSgHtml, acmHtml);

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

    serve(visitSgHtml, venueHtml);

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

    serve(visitSgHtml, venueHtml);

    await scrapeVisitSG();
    const insertedEvents = (upsertEvents as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(insertedEvents[0].price_min).toBe(0);
    expect(insertedEvents[0].price_max).toBe(0);
  });

  // P1d (2026-06-21 audit) — visitsg cards whose ctaUrl points to third-party
  // ticket/venue domains (SAM, bigliveco, lamcpresents, minecraftexperience,
  // science.edu.sg, portals-experience, ruanatworkz) fall through enrichment
  // because their domains aren't in VENUE_PATTERNS. Add them so the existing
  // JSON-LD + body-text price extraction fires on those pages too.

  it("extracts price from SAM (singaporeartmuseum.sg) body prose with LABEL: $X tiers", async () => {
    // Regression: Hiroshi Sugimoto exhibition at SAM. JSON-LD has no offers,
    // body has "Singapore Citizens & PRs: $15 | Tourists and Foreign
    // Residents: $20". The original TIER_PRICE_RE only matched "$X for/per
    // Singaporean"; the SAM page puts the LABEL before the price.
    const card = makeVisitSGCard({
      cardTitle_t: "Hiroshi Sugimoto: Form Is Emptiness",
      ctaUrl: "https://www.singaporeartmuseum.sg/art-events/exhibitions/hiroshi-sugimoto",
    });
    const visitSgHtml = makePageHtml([card]);
    const samHtml = `<html><body>
      <script type="application/ld+json">
        {"@context":"https://schema.org","@type":"Event","name":"Hiroshi Sugimoto",
         "startDate":"2026-06-15T10:00:00+08:00","endDate":"2026-09-15T18:00:00+08:00"}
      </script>
      <p>Plan Your Visit. Singapore Citizens &amp; PRs: $15 | Tourists and Foreign Residents: $20.</p>
    </body></html>`;

    serve(visitSgHtml, samHtml);

    await scrapeVisitSG();
    const insertedEvents = (upsertEvents as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(insertedEvents).toHaveLength(1);
    expect(insertedEvents[0].price_min).toBe(15);
    expect(insertedEvents[0].price_max).toBe(20);
    expect(insertedEvents[0].currency).toBe("SGD");
  });

  it("extracts price from bigliveco.com EventSeries by dropping into Singapore subEvent", async () => {
    // Regression: Dracula 2026 ships JSON-LD as @type EventSeries with a
    // subEvent[] array. The Singapore subEvent has offers.lowPrice=69,
    // highPrice=79 in SGD; the audit verifier was reading the San Francisco
    // subEvent (USD 50-59.78) by mistake. extractEventJsonLd doesn't currently
    // descend into EventSeries.subEvent — enrichFromVenueJsonLd needs the
    // Singapore branch (matched by location.addressCountry/Locality) when the
    // top-level node is a series.
    const card = makeVisitSGCard({
      cardTitle_t: "Dracula",
      ctaUrl: "https://bigliveco.com/performances/dracula/",
    });
    const visitSgHtml = makePageHtml([card]);
    const bigLiveHtml = `<html><body><script type="application/ld+json">
      {"@context":"https://schema.org","@type":"EventSeries","name":"Dracula 2026",
       "startDate":"2026-07-03T19:00:00-07:00",
       "subEvent":[
         {"@type":"DanceEvent","name":"Dracula - San Francisco",
          "startDate":"2026-07-03T19:00:00-07:00",
          "location":{"@type":"PerformingArtsTheater","name":"Orpheum Theatre",
            "address":{"addressLocality":"San Francisco","addressCountry":"USA"}},
          "offers":{"@type":"AggregateOffer","lowPrice":50,"highPrice":59.78,"priceCurrency":"USD"}},
         {"@type":"DanceEvent","name":"Singapore - Dracula",
          "startDate":"2026-07-15T20:00:00+08:00","endDate":"2026-07-15T22:00:00+08:00",
          "location":{"@type":"PerformingArtsTheater","name":"Esplanade Theatre - Singapore",
            "address":{"addressLocality":"Singapore","addressCountry":"Singapore"}},
          "offers":{"@type":"AggregateOffer","lowPrice":69,"highPrice":79,"priceCurrency":"SGD"}}
       ]}
    </script></body></html>`;

    serve(visitSgHtml, bigLiveHtml);

    await scrapeVisitSG();
    const insertedEvents = (upsertEvents as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(insertedEvents).toHaveLength(1);
    expect(insertedEvents[0].price_min).toBe(69);
    expect(insertedEvents[0].price_max).toBe(79);
    expect(insertedEvents[0].currency).toBe("SGD");
  });

  // #448 review: a venue page the extractor only started reading with #448.
  describe("a venue page whose event is an Event subtype", () => {
    const venueCard = (overrides: Record<string, unknown> = {}) =>
      makeVisitSGCard({ ctaUrl: "https://www.nhb.gov.sg/acm/whats-on/x", ...overrides });
    const written = async (card: Record<string, unknown>, ld: object) => {
      serve(
        makePageHtml([card]),
        `<html><body><script type="application/ld+json">${JSON.stringify(ld)}</script></body></html>`,
      );
      await scrapeVisitSG();
      const [row] = vi.mocked(upsertEvents).mock.calls[0][0] as ScraperEvent[];
      return row;
    };

    // The card's end is UTC midnight of its date (08:00 SGT, #261), so keeping
    // it next to a 21:00 start ends the event before it begins.
    it("has no end time when the page gives a start and no end", async () => {
      const row = await written(
        venueCard({ eventStartDate: "12-31-2026", eventEndDate: "12-31-2026" }),
        { "@type": "SocialEvent", startDate: "2026-12-31T21:00:00+08:00" },
      );
      expect(row.start_time).toBe("2026-12-31T21:00:00+08:00");
      expect(row.end_time).toBeNull();
    });

    // Not ISO 8601, but it names one instant, and it was read before #448.
    it("reads a date the page writes in another format", async () => {
      const row = await written(
        venueCard({ eventStartDate: "03-05-2027", eventEndDate: "03-05-2027" }),
        { "@type": "Event", startDate: "Fri, 05 Mar 2027 20:00:00 +0800" },
      );
      expect(row.start_time).toBe("Fri, 05 Mar 2027 20:00:00 +0800");
    });

    it("keeps the card's end time when the page's end is a placeholder", async () => {
      const row = await written(
        venueCard({ eventStartDate: "03-05-2027", eventEndDate: "03-10-2027" }),
        {
          "@type": "DanceEvent",
          startDate: "2027-03-05T20:00:00+08:00",
          endDate: "2099-12-31T00:00:00+08:00",
        },
      );
      expect(row.start_time).toBe("2027-03-05T20:00:00+08:00");
      expect(row.end_time).toBe("2027-03-10T00:00:00.000Z");
    });
  });

  it("extracts 'Standard: S$X' tier price from lamcpresents.com body prose", async () => {
    // Regression: Ash 1977 30th Anniversary Tour at LAMC presents. Page has
    // no JSON-LD offers; body prose is "Standard: S$158 (Free Standing)
    // Priority Entry Add On: S$30 Meet & Greet Add-On: S$150". Only the
    // Standard tier is a ticket price — the others are add-ons. The new
    // LABEL: S$X pattern picks up the "Standard" tier; "Priority Entry Add On"
    // and "Meet & Greet" are explicitly filtered as add-on noise.
    const card = makeVisitSGCard({
      cardTitle_t: "Ash 1977 30th Anniversary Tour",
      ctaUrl: "https://lamcpresents.com/ash-live-in-singapore/",
    });
    const visitSgHtml = makePageHtml([card]);
    const lamcHtml = `<html><body>
      <p>Standard: S$158 (Free Standing). Priority Entry Add On: S$30.
      Meet &amp; Greet Add-On: S$150.</p>
    </body></html>`;

    serve(visitSgHtml, lamcHtml);

    await scrapeVisitSG();
    const insertedEvents = (upsertEvents as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(insertedEvents).toHaveLength(1);
    expect(insertedEvents[0].price_min).toBe(158);
    expect(insertedEvents[0].price_max).toBe(158);
    expect(insertedEvents[0].currency).toBe("SGD");
  });

  it("extracts 'From $X for adult and $Y for child' price from minecraftexperience.com", async () => {
    // Regression: Minecraft Experience Singapore at Mandai. Page emits no
    // JSON-LD offers; body has "Price: From $46 for adult and $40 for child".
    // The existing TIER regex matches "$46 for adult" / "$40 for child" once
    // minecraftexperience.com is in VENUE_PATTERNS.
    const card = makeVisitSGCard({
      cardTitle_t: "Minecraft Experience: Villager Rescue at Mandai",
      ctaUrl: "https://www.minecraftexperience.com/singapore/",
    });
    const visitSgHtml = makePageHtml([card]);
    const minecraftHtml = `<html><body>
      <p>Price: From $46 for adult and $40 for child.</p>
    </body></html>`;

    serve(visitSgHtml, minecraftHtml);

    await scrapeVisitSG();
    const insertedEvents = (upsertEvents as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(insertedEvents).toHaveLength(1);
    expect(insertedEvents[0].price_min).toBe(40);
    expect(insertedEvents[0].price_max).toBe(46);
    expect(insertedEvents[0].currency).toBe("SGD");
  });

  // #345: the body price reader took the text of inline scripts for prose. A
  // SISTIC event page is a client-rendered Next.js page with no price in it;
  // its flight payload names its rows "$1" and "$17".
  const FLIGHT_SCRIPT =
    '<script nonce="x">self.__next_f.push([1,"3:[[\\"$\\",\\"$1\\",\\"c\\",{\\"error\\":\\"$17\\"}]]"])</script>';
  const sisticCard = makeVisitSGCard({
    cardTitle_t: "Bach Collegium Japan: Handel's Messiah",
    ctaUrl: "https://www.sistic.com.sg/events/bcj1226",
  });
  const writtenPrice = () => {
    const [row] = vi.mocked(upsertEvents).mock.calls[0][0] as ScraperEvent[];
    return [row.price_min ?? null, row.price_max ?? null];
  };

  it("does not read the $1 and $17 of an inline script as a price", async () => {
    serve(
      makePageHtml([sisticCard]),
      `<html><body><h1>Handel's Messiah</h1>${FLIGHT_SCRIPT}</body></html>`,
    );

    await scrapeVisitSG();

    expect(writtenPrice()).toEqual([null, null]);
  });

  it("reads the price a page shows next to such a script", async () => {
    serve(
      makePageHtml([sisticCard]),
      `<html><body>${FLIGHT_SCRIPT}<p>Standard seats S$88, box seats S$128.</p></body></html>`,
    );

    await scrapeVisitSG();

    expect(writtenPrice()).toEqual([88, 128]);
  });

  // A Sentosa page shows no text of its own (20 characters on the recorded
  // events page): its content is the JSON in `__JSS_STATE__`, so that is where
  // its price is. Dropping every script would lose it.
  for (const type of [
    'type="application/json"',
    'type = "application/json"',
    "type='application/ld+json'",
    'type="application/vnd.api+json"',
  ]) {
    it(`still reads a price from a JSON data script: ${type}`, async () => {
      const state = { fields: { content: { value: "<p>Tickets from $30 per pax.</p>" } } };
      serve(
        makePageHtml([
          makeVisitSGCard({ ctaUrl: "https://www.sentosa.com.sg/en/things-to-do/events/a-party/" }),
        ]),
        `<html><body><div id="root"></div>
        <script ${type} id="__JSS_STATE__">${JSON.stringify(state)}</script>
      </body></html>`,
      );

      await scrapeVisitSG();

      expect(writtenPrice()).toEqual([30, 30]);
    });
  }

  // #449: a page that says "free" and also sells a ticket.
  describe("free admission wording on a venue page", () => {
    const GALLERY_URL =
      "https://www.nationalgallery.sg/sg/en/exhibitions/Lai-Foong-Moi-Crossings.html";

    async function priceOn(html: string, ctaUrl = "https://www.nhb.gov.sg/acm/whats-on/x") {
      serve(makePageHtml([makeVisitSGCard({ ctaUrl })]), html);
      await scrapeVisitSG();
      return writtenPrice();
    }

    const gallery = readFileSync(
      new URL(
        "../fixtures/recorded/visitsg/003-www-nationalgallery-sg-sg-en-exhibitions-Lai-Foong-Moi-Crossings-html.html",
        import.meta.url,
      ),
      "utf8",
    );
    // The booking-widget config of the live page, which the recording dropped.
    const widget =
      "<script>window.cfg = { selectionFamilyDescription: ' We charge $436 per group of 8 people (including GST). ' };</script>";

    // The page sells a General Admission ticket and names no amount, so there
    // is no price to read instead of the 0. #449 stays open for it.
    it("is still 0 on the recorded National Gallery page", async () => {
      expect(await priceOn(gallery, GALLERY_URL)).toEqual([0, 0]);
    });

    it("is still 0 on that page with its booking-widget script", async () => {
      expect(await priceOn(gallery + widget, GALLERY_URL)).toEqual([0, 0]);
    });

    it.each([
      "Free admission to most programmes during the festival.",
      "Free admission for all visitors.",
      // Free for everybody, though the sentence starts like the ones below.
      "Free admission for children and their guardians.",
      "Free entry for Kids Carnival 2027. Ride tickets $5 each.",
      // These sell a ticket and are wrong at 0. #449 stays open for them.
      "Tickets $25. Free entry for children under 3.",
      "Entry $15. Complimentary parking after 5pm.",
    ])("is 0 on a page that says: %s", async (html) => {
      expect(await priceOn(`<div>${html}</div>`)).toEqual([0, 0]);
    });
  });

  // #449 review: `FROM_PRICE_RE` kept its `lastIndex` between pages, so the
  // second page of a run was read from where the first one matched.
  it("reads the 'from' price of every venue page of one run", async () => {
    const pages: Record<string, string> = {
      "https://www.nhb.gov.sg/acm/whats-on/a": "<p>Cost: From $10</p>",
      "https://www.nhb.gov.sg/acm/whats-on/b": "<p>Tickets from $30</p>",
    };
    const listing = makePageHtml(
      Object.keys(pages).map((ctaUrl) => makeVisitSGCard({ ctaUrl, cardTitle_t: ctaUrl })),
    );
    mockFetch.mockImplementation(async (url: string) => ({
      ok: true,
      text: async () => (url === PAGE_URL ? listing : pages[url]),
    }));

    await scrapeVisitSG();

    const rows = vi.mocked(upsertEvents).mock.calls[0][0] as ScraperEvent[];
    expect(rows.map((row) => row.price_min)).toEqual([10, 30]);
  });

  it.each<[html: string, min: number | null, max?: number | null]>([
    ["<p>Adults $20. Concession rate of $5 off for seniors.</p>", 20],
    ["<p>Concession rates of $5 off apply to all pass types. Pass $20.</p>", 20],
    ["<p>Tickets $20. Get $5 off your second ticket.</p>", 20],
    ["<p>Early bird $40 ($10 off), door $50.</p>", 40, 50],
    ["<p>Adults $20.</p><p>Members: $5 off</p>", 20],
    // "off" with a place, a time or a menu after it is not a discount.
    ["<p>Entry $20 off-peak, $25 peak.</p>", 20, 25],
    ["<p>Entry $20 off peak, $25 peak.</p>", 20, 25],
    ["<p>Weekday $18 off peak hours.</p>", 18],
    ["<p>$20 off season, $30 in season.</p>", 20, 30],
    ["<p>Tickets $15 Off-Broadway show.</p>", 15],
    ["<p>Tickets $15 off Broadway style show.</p>", 15],
    ["<p>Lunch set $30 off the menu.</p>", 30],
    ["<p>Entry $20 off-site, $25 at the door.</p>", 20, 25],
    ["<p>Tickets $20.</p><p>Minimum spending of $50++ per person at the bar.</p>", null],
    // A `++` price is a restaurant's, so it is not the event's ticket tier.
    ["<p>Set menu S$88++ per person. Corkage S$30.</p>", 30, 88],
    ["<p>Free entry to the light-up. Festive buffet at S$88++ per person.</p>", 0],
    ["<p>Show ticket $45. Dinner and show S$88++ per person.</p>", 45, 88],
    // Amounts that are not a ticket price, and hide the ones beside them.
    ["<p>Minimum order $30 at the bar.</p>", null],
    ["<p>Gift card $50.</p>", null],
    ["<p>Free shipping on orders over $50.</p>", null],
    ["<p>Festival pass US$80.</p>", null],
    ["<p>Festival pass USD $80.</p>", null],
    ["<p>Win S$1000 worth of vouchers. Pass $20.</p>", null],
    // The audit verifier skips these two (`price-verify-generic.test.ts`).
    ["<p>A prize pool of $500.</p>", 500],
    ["<p>PLUS$ card accepted. Pass $20.</p>", 20],
  ])("reads the ticket price in %s", async (html, min, max = min) => {
    serve(
      makePageHtml([makeVisitSGCard({ ctaUrl: "https://www.nhb.gov.sg/acm/whats-on/x" })]),
      html,
    );

    await scrapeVisitSG();

    expect(writtenPrice()).toEqual([min, max]);
  });

  it("falls back to VisitSG dates when Esplanade fetch fails", async () => {
    const card = makeVisitSGCard({
      cardTitle_t: "Some Esplanade Show",
      eventStartDate: "04-22-2026",
      eventEndDate: "05-02-2026",
      ctaUrl: "https://www.esplanade.com/SomeShow",
    });
    const visitSgHtml = makePageHtml([card]);

    serve(visitSgHtml, new Error("network down"));

    await scrapeVisitSG();

    const insertedEvents = (upsertEvents as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(insertedEvents).toHaveLength(1);
    // Falls back to VisitSG's (incorrect but available) end date
    expect(insertedEvents[0].end_time).toBe("2026-05-02T00:00:00.000Z");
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

  // #478 — 3 of the 10 stored rows marked free were ticketed events.
  it.each([
    "360° spatial projection, free-roaming VR adventure and hands-on wow moments",
    "An evening of free-flow drinks and canapés",
    "An exciting range of free and ticketed programmes for families",
    "This includes free and ticketed family-friendly programmes",
    "A mix of ticketed and free performances",
    "Free & paid workshops all weekend",
    "Free &amp; paid workshops all weekend",
  ])("does not read as a free event: %s", (cardDescription_t) => {
    expect(isVisitSgFree({ cardTitle_t: "X", cardDescription_t })).toBe(false);
  });

  it.each([
    "Join the orchestra for free pop-up performances at the Botanic Gardens",
    "this free programme blends contemporary dance with pop culture",
    "raising funds for the Breast Cancer Foundation. Free entry.",
    "homegrown brand booths. Free admission, fun for all ages!",
    "a vibrant programme of free live performances.",
    "a series of talks, workshops, and free public programmes.",
    "Free four-day event to explore Singapore's history",
    "Free admission, with free-flow popcorn",
    "Free entry to the fair, with free and ticketed workshops",
    "Admission is free and open to all",
    "A free-admission concert on the lawn",
    "This is a free-of-charge event",
    "Talks that are free-to-attend",
    "Admission is free and ticketed",
    "Admission is free and paid parking is available",
    "The event is ticketed and free to attend",
    "Ticketed and free of charge",
    "This is a free and ticketed event",
  ])("still reads as a free event: %s", (cardDescription_t) => {
    expect(isVisitSgFree({ cardTitle_t: "X", cardDescription_t })).toBe(true);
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

  // #263: a home page has no path, so every one of them had the id "". So had
  // a link whose path has no ASCII letter or digit.
  for (const [link, id] of [
    ["https://christmaswonderland.sg/", "christmaswonderland-sg"],
    ["https://www.d23asia.com", "d23asia-com"],
    ["http://d23asia.com/", "d23asia-com"],
    ["https://www.catch.sg/?utm_source=visitsingapore", "catch-sg-utm-source-visitsingapore"],
    ["https://www.example.sg/#tickets", "example-sg-tickets"],
    ["https://a.sg//", "a-sg"],
    ["https://www.a.sg/活动/", "a-sg"],
    ["https://a.sg/活动/?page=2", "a-sg-page-2"],
  ]) {
    it(`names the site of a link whose path names nothing: ${link}`, () => {
      expect(toSourceId(link)).toBe(id);
    });
  }

  // Stored rows (2026-12-23). A changed id would leave the stored row behind
  // and write a second one, so a path that names anything keeps its bare slug.
  for (const [link, id] of [
    ["https://www.d23asia.com/sg", "sg"],
    ["https://singaporen.sg/ce", "ce"],
    ["https://afcc.com.sg/2026", "2026"],
    ["https://www.minecraftexperience.com/singapore/", "singapore"],
    ["https://destinations.visa.com/singapore/#discover", "singapore-discover"],
    [
      "https://sg.mofa.go.kr/sg-en/brd/m_2435/view.do?seq=761601",
      "sg-en-brd-m-2435-view-do-seq-761601",
    ],
  ]) {
    it(`keeps the stored id of ${link}`, () => {
      expect(toSourceId(link)).toBe(id);
    });
  }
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

/**
 * #71: a rejected listing request returned `found: 0` after only a console
 * line, so the digest's "Fetch failures" block stayed empty and an outage read
 * like a quiet day — the `catch { return null }` shape CLAUDE.md rule 2 forbids.
 */
describe("scrapeVisitSG — listing fetch failures must reach the digest", () => {
  beforeEach(() => {
    mockFetch.mockReset();
    vi.mocked(upsertEvents).mockClear();
    resetFetchFailures();
  });

  it("records a non-OK listing response", async () => {
    mockFetch.mockResolvedValue({ ok: false, status: 500 });

    const result = await scrapeVisitSG();
    expect(result).toEqual({ found: 0, created: 0, updated: 0 });
    expect(upsertEvents).not.toHaveBeenCalled();

    const [f, ...rest] = drainFetchFailures();
    expect(rest).toHaveLength(0);
    expect(f).toMatchObject({ source: "visitsg", status: 500 });
    expect(f.url).toContain("visitsingapore.com");
  });

  it("records a thrown listing error (timeout / DNS)", async () => {
    mockFetch.mockRejectedValue(new Error("socket hang up"));

    const result = await scrapeVisitSG();
    expect(result).toEqual({ found: 0, created: 0, updated: 0 });
    expect(upsertEvents).not.toHaveBeenCalled();

    const [f] = drainFetchFailures();
    expect(f).toMatchObject({
      source: "visitsg",
      error: expect.stringContaining("socket hang up"),
    });
    expect(f.status).toBeUndefined();
  });
});

/**
 * #120: a 200 with a full page body and no readable card returned `found: 0`
 * after one console.log, the silent zero CLAUDE.md rule 1 forbids. The digest
 * then showed a quiet day, as esplanade, mandai and sportshub did for 39 to 60
 * days in 2026-08.
 */
describe("scrapeVisitSG — a page with no readable card fails the run", () => {
  beforeEach(() => {
    mockFetch.mockReset();
    vi.mocked(upsertEvents).mockClear();
  });

  it("throws, naming the card marker, when a 60 KB page carries none", async () => {
    const redesigned =
      "<html><head><title>What's On | Visit Singapore</title></head><body>" +
      '<div class="event-grid" data-props="{&quot;items&quot;:[]}"></div>' +
      "<p>".padEnd(60_000, "x") +
      "</p></body></html>";
    mockFetch.mockResolvedValue({ ok: true, status: 200, text: async () => redesigned });

    await expect(scrapeVisitSG()).rejects.toThrow(/0 of 0 cards read.*"cardTitle_t":/);
    expect(upsertEvents).not.toHaveBeenCalled();
  });

  it("throws when every card on the page is unreadable", async () => {
    const html =
      "<html><body>" +
      `<div data-card="${JSON.stringify({ cardTitle_t: "" }).replace(/"/g, "&#34;")}"></div>` +
      '<div data-card="{&#34;cardTitle_t&#34;: &#34;Light Festival&#34; oops}"></div>' +
      "</body></html>";
    mockFetch.mockResolvedValue({ ok: true, status: 200, text: async () => html });

    await expect(scrapeVisitSG()).rejects.toThrow(/0 of 2 cards read/);
    expect(upsertEvents).not.toHaveBeenCalled();
  });
});

/**
 * #96: ENRICH_FETCH_LIMIT counted the venue pages that changed an event, not
 * the pages fetched, so a run of failing venue pages had no bound: 120
 * venue-linked cards meant 120 serial requests of up to 10 s each. The cap is
 * our own budget, so cutting the list must reach the digest as a budget
 * truncation (CLAUDE.md: our own fetch caps still escalate).
 */
describe("scrapeVisitSG — venue page fetch budget", () => {
  const ENRICH_FETCH_LIMIT = 50;

  beforeEach(() => {
    mockFetch.mockReset();
    resetStructureWarnings();
  });

  function listVenueCards(n: number) {
    const cards = Array.from({ length: n }, (_, i) =>
      makeVisitSGCard({
        cardTitle_t: `Esplanade show ${i}`,
        ctaUrl: `https://www.esplanade.com/whats-on/2027/show-${i}`,
      }),
    );
    mockFetch.mockImplementation(async (url: string) =>
      url === PAGE_URL
        ? { ok: true, text: () => Promise.resolve(makePageHtml(cards)) }
        : { ok: false, status: 500, text: () => Promise.resolve("") },
    );
  }

  const venueRequests = () =>
    mockFetch.mock.calls.filter(([url]) => String(url).includes("esplanade.com"));
  const visitsgWarnings = () => drainStructureWarnings().filter((w) => w.source === "visitsg");

  it("reads at most ENRICH_FETCH_LIMIT venue pages when none of them enrich", async () => {
    listVenueCards(120);

    await scrapeVisitSG();

    expect(venueRequests()).toHaveLength(ENRICH_FETCH_LIMIT);
  });

  it("reports the venue pages it did not read as a budget truncation", async () => {
    listVenueCards(120);

    await scrapeVisitSG();

    const [w, ...rest] = visitsgWarnings();
    expect(rest).toHaveLength(0);
    expect(w).toMatchObject({ source: "visitsg", truncation: "budget" });
    expect(w.detail).toContain("70 not read");
  });

  it("reads every venue page and reports nothing when they fit the budget", async () => {
    listVenueCards(ENRICH_FETCH_LIMIT);

    await scrapeVisitSG();

    expect(venueRequests()).toHaveLength(ENRICH_FETCH_LIMIT);
    expect(visitsgWarnings()).toHaveLength(0);
  });
});

/**
 * #263: `toSourceId` drops the site, so cards linking to two sites' home pages,
 * or to the same path on two sites, got one id, and upsert's batch dedupe kept
 * the first card and dropped the other without a word. On 2026-12-22 Christmas
 * Wonderland was written and D23 Asia was not.
 */
describe("scrapeVisitSG — cards of different sites get different ids (#263)", () => {
  beforeEach(() => {
    mockFetch.mockReset();
    vi.mocked(upsertEvents).mockClear();
    resetStructureWarnings();
  });

  const card = (title: string, ctaUrl: string, overrides = {}) =>
    makeVisitSGCard({ cardTitle_t: title, ctaUrl, eventStartDate: "01-10-2027", ...overrides });
  const writtenIds = async (cards: Record<string, unknown>[]) => {
    serve(makePageHtml(cards));
    await scrapeVisitSG();
    const rows = vi.mocked(upsertEvents).mock.calls[0][0] as ScraperEvent[];
    return rows.map((r) => [r.title, r.source_id]);
  };

  it("two home pages", async () => {
    expect(
      await writtenIds([
        card("Christmas Wonderland", "https://christmaswonderland.sg/"),
        card("D23 Asia", "https://www.d23asia.com/"),
      ]),
    ).toEqual([
      ["Christmas Wonderland", "christmaswonderland-sg"],
      ["D23 Asia", "d23asia-com"],
    ]);
  });

  it("the same path on two sites: the first card keeps the id it is stored under", async () => {
    expect(
      await writtenIds([
        card("A Festival", "https://a-festival.sg/events/"),
        card("Another Festival", "https://www.another-festival.com/events/"),
      ]),
    ).toEqual([
      ["A Festival", "events"],
      ["Another Festival", "another-festival-com-events"],
    ]);
  });

  it("an undated card, which is not written, still holds its id", async () => {
    expect(
      await writtenIds([
        card("A Festival", "https://a-festival.sg/events/", { eventStartDate: "" }),
        card("Another Festival", "https://www.another-festival.com/events/"),
      ]),
    ).toEqual([["Another Festival", "another-festival-com-events"]]);
  });

  it("one page linked twice is one event, as before", async () => {
    expect(
      await writtenIds([
        card("A Festival", "https://a-festival.sg/events/"),
        card("A Festival", "https://www.a-festival.sg/events"),
      ]),
    ).toEqual([
      ["A Festival", "events"],
      ["A Festival", "events"],
    ]);
  });

  it("an empty ctaUrl falls back to the title, as a missing one does", async () => {
    expect(await writtenIds([card("Special Event", "")])).toEqual([
      ["Special Event", "special-event"],
    ]);
  });
});

/**
 * #264: a card whose `eventStartDate` was missing or not MM-DD-YYYY was stored
 * as starting at scrape time (`startIso ?? new Date().toISOString()`), so it
 * showed as starting today on every run and the digest said nothing. Such a
 * card is not written and the digest names it under Watch; a page where no
 * card has a readable start (a format change at STB) fails the run.
 */
describe("scrapeVisitSG — a card with no readable start date (#264)", () => {
  const SCRAPE_AT = new Date("2026-12-22T19:05:00.000Z"); // 03:05 SGT, the daily run

  beforeEach(() => {
    mockFetch.mockReset();
    vi.mocked(upsertEvents).mockClear();
    resetStructureWarnings();
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(SCRAPE_AT);
  });
  afterEach(() => vi.useRealTimers());

  const dated = makeVisitSGCard({ cardTitle_t: "Dated Show", eventStartDate: "01-10-2027" });
  const writtenRows = () => (vi.mocked(upsertEvents).mock.calls[0]?.[0] ?? []) as ScraperEvent[];

  for (const [label, start, shown] of [
    ["no eventStartDate", undefined, "none"],
    // The shape the hand-written fixture listing-embedded-cards-2026-06-21 carries.
    ["an ISO eventStartDate", "2027-07-26T00:00:00+08:00", '"2027-07-26T00:00:00+08:00"'],
  ] as const) {
    it(`${label}: the card is not written, and the digest watches it without escalating`, async () => {
      const undated: Record<string, unknown> = makeVisitSGCard({
        cardTitle_t: "Heritage Open House",
        ctaUrl: "/festivals-events/heritage-open-house",
      });
      if (start === undefined) delete undated.eventStartDate;
      else undated.eventStartDate = start;
      serve(makePageHtml([dated, undated]));

      expect((await scrapeVisitSG()).found).toBe(1);

      expect(writtenRows().map((r) => r.title)).toEqual(["Dated Show"]);
      expect(writtenRows().map((r) => r.start_time)).not.toContain(SCRAPE_AT.toISOString());
      const { subject, text } = await renderHealthDigest({
        expectedEmptySources: ["activesg"],
        structureWarnings: drainStructureWarnings(),
      });
      expect(text).toContain(
        "⚠️ Watch (1):\n" +
          "  - visitsg: 1 of 2 cards have no readable eventStartDate (expected MM-DD-YYYY), so " +
          `this run did not write them: Heritage Open House (eventStartDate: ${shown}).\n`,
      );
      expect(text).not.toContain("Needs action");
      expect(subject).toBe("[SG Today] Scrape: 0 events, 0 auto-fixed, 0 need review");
    });
  }

  it("fails the run when no card on the page has a readable start date", async () => {
    serve(
      makePageHtml([
        makeVisitSGCard({ cardTitle_t: "A", eventStartDate: "2027-01-10" }),
        makeVisitSGCard({ cardTitle_t: "B", eventStartDate: "" }),
      ]),
    );

    await expect(scrapeVisitSG()).rejects.toThrow(
      /0 of 2 cards have a readable eventStartDate \(expected MM-DD-YYYY\).*A \(eventStartDate: "2027-01-10"\)/,
    );
    expect(upsertEvents).not.toHaveBeenCalled();
  });

  // PR #391 review: a format change at STB that leaves one MM-DD-YYYY card read
  // `found: 1` and a Watch line, so the subject stayed calm while the source
  // was all but gone. More than half the cards undated is a parse break.
  const card = (title: string, eventStartDate: string) =>
    makeVisitSGCard({
      cardTitle_t: title,
      ctaUrl: `/festivals-events/${title.toLowerCase().replace(/ /g, "-")}`,
      eventStartDate,
    });
  const mmdd = (title: string) => card(title, "01-10-2027");
  const iso = (title: string) => card(title, "2027-01-10");

  it("watches half the cards undated without escalating", async () => {
    serve(makePageHtml([mmdd("Dated A"), iso("Iso A"), mmdd("Dated B"), iso("Iso B")]));

    expect((await scrapeVisitSG()).found).toBe(2);

    const { subject, text } = await renderHealthDigest({
      expectedEmptySources: ["activesg"],
      structureWarnings: drainStructureWarnings(),
    });
    expect(text).toContain(
      "⚠️ Watch (1):\n" +
        "  - visitsg: 2 of 4 cards have no readable eventStartDate (expected MM-DD-YYYY), so " +
        'this run did not write them: Iso A (eventStartDate: "2027-01-10"); ' +
        'Iso B (eventStartDate: "2027-01-10").\n',
    );
    expect(text).not.toContain("Needs action");
    expect(subject).not.toContain("ACTION REQUIRED");
  });

  it("escalates more than half the cards undated as a date format change", async () => {
    serve(makePageHtml([mmdd("Dated A"), iso("Iso A"), iso("Iso B")]));

    expect((await scrapeVisitSG()).found).toBe(1);

    const warnings = drainStructureWarnings().filter((w) => w.selector === "eventStartDate");
    expect(warnings).toHaveLength(1);
    expect(warnings[0].kind).toBeUndefined();
    const { subject, text } = await renderHealthDigest({
      expectedEmptySources: ["activesg"],
      structureWarnings: warnings,
    });
    expect(text).toContain(
      "⛔ Needs action (1):\n" +
        "  - visitsg: the page loaded, but the parser could not read it (2 of 3 cards have no " +
        "readable eventStartDate (expected MM-DD-YYYY), more than half, so the date format " +
        'likely changed at STB and this run did not write them). Saw "Iso A ' +
        '(eventStartDate: "2027-01-10"); Iso B (eventStartDate: "2027-01-10")".',
    );
    expect(text).not.toContain("⚠️ Watch");
    expect(subject).toContain("ACTION REQUIRED");
  });

  // PR #391 review: before #264 the venue page's JSON-LD replaced the made-up
  // start of a card that links to an allow-listed venue. Such a card is read
  // from its venue page first, and left out only if that page has no date.
  const venueCard = makeVisitSGCard({
    cardTitle_t: "Princes of the Night",
    eventStartDate: "",
    eventEndDate: "06-20-2027",
    ctaUrl: "https://www.sistic.com.sg/events/princes0627",
  });

  it("writes an undated card whose venue page gives its start", async () => {
    serve(
      makePageHtml([dated, venueCard]),
      `<html><body><script type="application/ld+json">
        {"@context":"https://schema.org","@type":"Event","name":"Princes of the Night",
         "startDate":"2027-06-20T14:00:00+08:00","endDate":"2027-06-20T16:30:00+08:00"}
      </script></body></html>`,
    );

    expect((await scrapeVisitSG()).found).toBe(2);

    expect(venueUrls()).toEqual(["https://www.sistic.com.sg/events/princes0627"]);
    expect(writtenRows().map((r) => [r.title, r.start_time, r.end_time])).toEqual([
      ["Dated Show", expect.any(String), expect.any(String)],
      ["Princes of the Night", "2027-06-20T14:00:00+08:00", "2027-06-20T16:30:00+08:00"],
    ]);
    expect(drainStructureWarnings().filter((w) => w.selector === "eventStartDate")).toEqual([]);
  });

  it("leaves out an undated venue card whose venue page has no date either", async () => {
    serve(makePageHtml([dated, venueCard]), "<html><body>No JSON-LD here</body></html>");

    expect((await scrapeVisitSG()).found).toBe(1);

    expect(venueUrls()).toEqual(["https://www.sistic.com.sg/events/princes0627"]);
    expect(writtenRows().map((r) => r.title)).toEqual(["Dated Show"]);
    expect(drainStructureWarnings().filter((w) => w.selector === "eventStartDate")).toEqual([
      expect.objectContaining({
        detail:
          "1 of 2 cards have no readable eventStartDate (expected MM-DD-YYYY), so this run did " +
          "not write them",
        sample: 'Princes of the Night (eventStartDate: "")',
        kind: "unwritten",
      }),
    ]);
  });
});

// PR #475 review: an end date the calendar does not have used to roll over a
// day ("04-31-2026" read 1 May). Read as nothing, it left a months-long show
// listed on its first day only, and no line in the digest said so.
describe("scrapeVisitSG — a card with an unreadable end date (#269)", () => {
  beforeEach(() => {
    mockFetch.mockReset();
    vi.mocked(upsertEvents).mockClear();
    resetStructureWarnings();
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-22T19:05:00.000Z"));
  });
  afterEach(() => vi.useRealTimers());

  const card = (title: string, eventEndDate: string) =>
    makeVisitSGCard({
      cardTitle_t: title,
      ctaUrl: `/festivals-events/${title.toLowerCase().replace(/ /g, "-")}`,
      eventStartDate: "01-10-2027",
      eventEndDate,
    });
  const ends = () =>
    Object.fromEntries(
      (vi.mocked(upsertEvents).mock.calls[0][0] as ScraperEvent[]).map((r) => [
        r.title,
        r.end_time,
      ]),
    );
  const digest = () =>
    renderHealthDigest({
      expectedEmptySources: ["activesg"],
      structureWarnings: drainStructureWarnings(),
    });

  it("keeps the show on until that month's last day, and names it in the digest", async () => {
    serve(
      makePageHtml([
        card("Good Show", "04-30-2027"),
        card("Long Show", "04-31-2027"),
        card("Leap Show", "02-29-2027"),
        card("Fine Show", "06-20-2027"),
      ]),
    );

    await scrapeVisitSG();

    expect(ends()).toEqual({
      "Good Show": "2027-04-30T00:00:00.000Z",
      "Long Show": "2027-04-30T00:00:00.000Z",
      "Leap Show": "2027-02-28T00:00:00.000Z",
      "Fine Show": "2027-06-20T00:00:00.000Z",
    });
    const { subject, text } = await digest();
    expect(text).toContain(
      "⚠️ Watch (1):\n" +
        "  - visitsg: 2 of 4 cards have no readable eventEndDate (expected MM-DD-YYYY), so they " +
        "end on the last day of that month, or have no end: " +
        'Long Show (eventEndDate: "04-31-2027"); Leap Show (eventEndDate: "02-29-2027").\n',
    );
    expect(subject).not.toContain("ACTION REQUIRED");
  });

  it("stores no end for one that names no month, and escalates when most cards do", async () => {
    serve(
      makePageHtml([
        card("A", "15-04-2027"),
        card("B", "2027-04-15T00:00:00+08:00"),
        card("C", "06-20-2027"),
      ]),
    );

    await scrapeVisitSG();

    expect(ends()).toEqual({ A: null, B: null, C: "2027-06-20T00:00:00.000Z" });
    const { subject, text } = await digest();
    expect(text).toContain("2 of 3 cards have no readable eventEndDate");
    expect(subject).toContain("ACTION REQUIRED");
  });

  it("says nothing about a card with no end date, or one the venue page ends", async () => {
    serve(
      makePageHtml([
        card("No End", ""),
        makeVisitSGCard({
          cardTitle_t: "Princes of the Night",
          eventStartDate: "06-20-2027",
          eventEndDate: "06-31-2027",
          ctaUrl: "https://www.sistic.com.sg/events/princes0627",
        }),
      ]),
      `<html><body><script type="application/ld+json">
        {"@context":"https://schema.org","@type":"Event","name":"Princes of the Night",
         "startDate":"2027-06-20T14:00:00+08:00","endDate":"2027-06-20T16:30:00+08:00"}
      </script></body></html>`,
    );

    await scrapeVisitSG();

    expect(ends()["Princes of the Night"]).toBe("2027-06-20T16:30:00+08:00");
    expect(drainStructureWarnings().filter((w) => w.selector === "eventEndDate")).toEqual([]);
  });
});
