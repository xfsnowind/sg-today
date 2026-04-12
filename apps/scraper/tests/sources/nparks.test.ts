import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("../../src/lib/supabase.js", () => ({ supabase: {} }));
vi.mock("../../src/lib/upsert.js", () => ({
  upsertEvents: vi.fn().mockResolvedValue({ created: 0, updated: 0 }),
}));

const mockFetch = vi.fn();
vi.stubGlobal("fetch", mockFetch);

import { upsertEvents } from "../../src/lib/upsert.js";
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
}): string {
  const freeTag = opts.isFree ? '<span class="badge">Free</span>' : "";
  return `
    <div class="card-wrapper event-card">
      <img class="event-card-img" src="${opts.imageUrl}" alt="${opts.title}">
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
});
