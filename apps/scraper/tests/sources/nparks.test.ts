import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("../../src/lib/supabase.js", () => ({ supabase: {} }));
vi.mock("../../src/lib/upsert.js", () => ({
  upsertEvents: vi.fn().mockResolvedValue({ created: 0, updated: 0 }),
}));

const mockFetch = vi.fn();
vi.stubGlobal("fetch", mockFetch);

import { upsertEvents } from "../../src/lib/upsert.js";
import { scrapeNParks } from "../../src/sources/nparks.js";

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
