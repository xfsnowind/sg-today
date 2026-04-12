import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("../../src/lib/supabase.js", () => ({ supabase: {} }));
vi.mock("../../src/lib/upsert.js", () => ({
  upsertEvents: vi.fn().mockResolvedValue({ created: 0, updated: 0 }),
}));

const mockFetch = vi.fn();
vi.stubGlobal("fetch", mockFetch);

import { upsertEvents } from "../../src/lib/upsert.js";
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
});

describe("scrapeSportsHub", () => {
  it("scrapes events successfully and calls upsertEvents with correct shape", async () => {
    let callCount = 0;
    mockFetch.mockImplementation(async (url: string) => {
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
      if (callCount === 2) {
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
});
