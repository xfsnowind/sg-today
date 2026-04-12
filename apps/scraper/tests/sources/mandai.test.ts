import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("../../src/lib/supabase.js", () => ({ supabase: {} }));
vi.mock("../../src/lib/upsert.js", () => ({
  upsertEvents: vi.fn().mockResolvedValue({ created: 0, updated: 0 }),
}));
vi.mock("../../src/lib/categorize.js", () => ({
  categorizeEvent: vi.fn().mockReturnValue("family"),
}));
vi.mock("../../src/lib/handlers/mandai.js", () => ({
  parseMandaiDate: vi.fn((dateLabels: string | string[] | undefined) => {
    if (!dateLabels) return new Date("2026-01-01").toISOString();
    const label = Array.isArray(dateLabels) ? dateLabels[0] : dateLabels;
    if (!label) return new Date("2026-01-01").toISOString();
    try {
      const d = new Date(label);
      if (!isNaN(d.getTime())) return d.toISOString();
    } catch {
      /* ignore */
    }
    return new Date("2026-01-01").toISOString();
  }),
}));

const mockFetch = vi.fn();
vi.stubGlobal("fetch", mockFetch);

import { upsertEvents } from "../../src/lib/upsert.js";
import { scrapeMandai } from "../../src/sources/mandai.js";

function makeMandaiCard(overrides: Record<string, unknown> = {}) {
  return {
    title: "Night Safari Experience",
    dateLabels: "2026-04-20",
    image: { src: "/content/dam/mandai/night-safari.jpg", alt: "Night Safari" },
    ctaLink: "/en/night-safari/events/night-experience",
    shortDescription: "<p>An exciting nighttime adventure</p>",
    ...overrides,
  };
}

function makeMandaiHtml(cards: Record<string, unknown>[], useCardList = true) {
  const props = useCardList ? { cardList: cards } : { items: cards };
  // Encode & first, then " — matching what a real HTML page produces.
  // parseDataProps decodes &quot; → " and &amp; → & in that order.
  const encoded = JSON.stringify(props).replace(/&/g, "&amp;").replace(/"/g, "&quot;");
  return `<html><body>
    <div data-props="${encoded}"></div>
    <p>Some more content to make the response long enough</p>
    ${"<p>padding</p>".repeat(50)}
  </body></html>`;
}

describe("scrapeMandai", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("scrapes events from data-props with cardList", async () => {
    const card1 = makeMandaiCard();
    const card2 = makeMandaiCard({
      title: "Zoo Day Out",
      dateLabels: "2026-05-01",
      image: { src: "/content/dam/mandai/zoo.jpg" },
      ctaLink: "/en/zoo/events/zoo-day",
      shortDescription: "Fun day at the zoo",
    });

    const html = makeMandaiHtml([card1, card2]);

    mockFetch.mockResolvedValueOnce({
      ok: true,
      text: () => Promise.resolve(html),
    });

    const result = await scrapeMandai();

    expect(result.found).toBe(2);
    expect(upsertEvents).toHaveBeenCalledTimes(1);

    const insertedEvents = (upsertEvents as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(insertedEvents).toHaveLength(2);

    // Verify first event
    const evt1 = insertedEvents[0];
    expect(evt1.title).toBe("Night Safari Experience");
    expect(evt1.source).toBe("mandai");
    expect(evt1.source_id).toBe("night-safari-experience");
    expect(evt1.is_free).toBe(false);
    expect(evt1.image_url).toBe("/content/dam/mandai/night-safari.jpg");
    expect(evt1.source_url).toBe("https://www.mandai.com/en/night-safari/events/night-experience");

    // Verify second event
    const evt2 = insertedEvents[1];
    expect(evt2.title).toBe("Zoo Day Out");
    expect(evt2.source_id).toBe("zoo-day-out");
  });

  it("supports data-props with items key", async () => {
    const card = makeMandaiCard({ title: "Bird Paradise Tour" });
    const html = makeMandaiHtml([card], false);

    mockFetch.mockResolvedValueOnce({
      ok: true,
      text: () => Promise.resolve(html),
    });

    const result = await scrapeMandai();

    expect(result.found).toBe(1);
  });

  it("handles image as string instead of object", async () => {
    const card = makeMandaiCard({
      title: "River Wonders",
      image: "https://cdn.mandai.com/river.jpg",
    });
    const html = makeMandaiHtml([card]);

    mockFetch.mockResolvedValueOnce({
      ok: true,
      text: () => Promise.resolve(html),
    });

    await scrapeMandai();

    const insertedEvents = (upsertEvents as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(insertedEvents[0].image_url).toBe("https://cdn.mandai.com/river.jpg");
  });

  it("resolves relative ctaLink to full URL", async () => {
    const card = makeMandaiCard({
      ctaLink: "/en/zoo/events/special",
    });
    const html = makeMandaiHtml([card]);

    mockFetch.mockResolvedValueOnce({
      ok: true,
      text: () => Promise.resolve(html),
    });

    await scrapeMandai();

    const insertedEvents = (upsertEvents as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(insertedEvents[0].source_url).toBe("https://www.mandai.com/en/zoo/events/special");
  });

  it("handles absolute ctaLink correctly", async () => {
    const card = makeMandaiCard({
      ctaLink: "https://tickets.mandai.com/event/123",
    });
    const html = makeMandaiHtml([card]);

    mockFetch.mockResolvedValueOnce({
      ok: true,
      text: () => Promise.resolve(html),
    });

    await scrapeMandai();

    const insertedEvents = (upsertEvents as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(insertedEvents[0].source_url).toBe("https://tickets.mandai.com/event/123");
  });

  it("returns zeros when no cards found in data-props", async () => {
    const html = `<html><body>
      <p>No events available</p>
      ${"<p>padding</p>".repeat(50)}
    </body></html>`;

    mockFetch.mockResolvedValueOnce({
      ok: true,
      text: () => Promise.resolve(html),
    });

    const result = await scrapeMandai();

    expect(result).toEqual({ found: 0, created: 0, updated: 0 });
    expect(upsertEvents).not.toHaveBeenCalled();
  });

  it("returns zeros on HTTP error", async () => {
    mockFetch.mockResolvedValueOnce({
      ok: false,
      status: 500,
    });

    const result = await scrapeMandai();

    expect(result).toEqual({ found: 0, created: 0, updated: 0 });
    expect(upsertEvents).not.toHaveBeenCalled();
  });

  it("returns zeros on 403 Cloudflare protection", async () => {
    mockFetch.mockResolvedValueOnce({
      ok: false,
      status: 403,
    });

    const result = await scrapeMandai();

    expect(result).toEqual({ found: 0, created: 0, updated: 0 });
    expect(upsertEvents).not.toHaveBeenCalled();
  });

  it("returns zeros on network failure", async () => {
    mockFetch.mockRejectedValueOnce(new Error("Connection timeout"));

    const result = await scrapeMandai();

    expect(result).toEqual({ found: 0, created: 0, updated: 0 });
    expect(upsertEvents).not.toHaveBeenCalled();
  });

  it("returns zeros when response is too short", async () => {
    mockFetch.mockResolvedValueOnce({
      ok: true,
      text: () => Promise.resolve("<html></html>"),
    });

    const result = await scrapeMandai();

    expect(result).toEqual({ found: 0, created: 0, updated: 0 });
    expect(upsertEvents).not.toHaveBeenCalled();
  });

  it("skips cards without a title", async () => {
    const noTitle = makeMandaiCard({ title: undefined });
    const valid = makeMandaiCard({ title: "Valid Event" });
    const html = makeMandaiHtml([noTitle, valid]);

    mockFetch.mockResolvedValueOnce({
      ok: true,
      text: () => Promise.resolve(html),
    });

    const result = await scrapeMandai();

    expect(result.found).toBe(1);
    const insertedEvents = (upsertEvents as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(insertedEvents[0].title).toBe("Valid Event");
  });

  it("fetches from the correct URL with browser headers", async () => {
    mockFetch.mockResolvedValueOnce({
      ok: true,
      text: () => Promise.resolve("<html></html>"),
    });

    await scrapeMandai();

    expect(mockFetch).toHaveBeenCalledTimes(1);
    const [url, options] = mockFetch.mock.calls[0];
    expect(url).toBe("https://www.mandai.com/en/discover-mandai/events.html");
    expect(options.headers["User-Agent"]).toContain("Mozilla");
  });

  it("strips HTML from descriptions", async () => {
    const card = makeMandaiCard({
      title: "Event With HTML",
      shortDescription: "<p>This is <strong>bold</strong> text</p>",
    });
    const html = makeMandaiHtml([card]);

    mockFetch.mockResolvedValueOnce({
      ok: true,
      text: () => Promise.resolve(html),
    });

    await scrapeMandai();

    const insertedEvents = (upsertEvents as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(insertedEvents[0].description).not.toContain("<p>");
    expect(insertedEvents[0].description).not.toContain("<strong>");
  });
});
