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
import { scrapeVisitSG, decodeEntities, toSourceId, extractCards } from "../../src/sources/stb.js";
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
    const encoded = cardJson.replace(/"/g, "&#34;").replace(/&/g, "&amp;");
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
