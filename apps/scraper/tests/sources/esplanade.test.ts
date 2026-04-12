import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("../../src/lib/supabase.js", () => ({ supabase: {} }));
vi.mock("../../src/lib/upsert.js", () => ({
  upsertEvents: vi.fn().mockResolvedValue({ created: 0, updated: 0 }),
}));

const mockFetch = vi.fn();
vi.stubGlobal("fetch", mockFetch);

import { upsertEvents } from "../../src/lib/upsert.js";
import { scrapeEsplanade } from "../../src/sources/esplanade.js";

beforeEach(() => {
  vi.clearAllMocks();
});

/**
 * Strategy 1: JSON embedded in script tags (AEM sling model data).
 */
function makeJsonEmbeddedHtml(events: Record<string, unknown>[]): string {
  const jsonData = JSON.stringify({ events });
  return `
    <html>
    <head><title>Esplanade</title></head>
    <body>
      <script type="application/json" data-component="events-listing">
        ${jsonData}
      </script>
    </body>
    </html>
  `;
}

/**
 * Strategy 2: HTML cards with event/card classes.
 */
function makeHtmlCardPage(cards: string[]): string {
  return `
    <html><body>
      <div class="events-listing">
        ${cards.join("\n")}
      </div>
    </body></html>
  `;
}

function makeHtmlCard(opts: {
  href: string;
  title: string;
  date: string;
  genre?: string;
  description?: string;
  imageUrl?: string;
}): string {
  const genreTag = opts.genre ? `<span class="genre">${opts.genre}</span>` : "";
  const descTag = opts.description ? `<p>${opts.description}</p>` : "";
  const imgTag = opts.imageUrl ? `<img src="${opts.imageUrl}" alt="${opts.title}">` : "";
  return `
    <article class="event-card">
      ${imgTag}
      ${genreTag}
      <a href="${opts.href}">
        <h3>${opts.title}</h3>
      </a>
      <span class="date">${opts.date}</span>
      ${descTag}
    </article>
  `;
}

/**
 * Strategy 3: Anchor-based extraction from whats-on links.
 */
function makeAnchorHtml(
  links: { href: string; title: string; date: string; imageUrl?: string }[],
): string {
  const body = links
    .map(
      (l) =>
        `<div>
          ${l.imageUrl ? `<img src="${l.imageUrl}" alt="">` : ""}
          <span class="date">${l.date}</span>
          <a href="${l.href}">${l.title}</a>
        </div>`,
    )
    .join("\n");
  return `<html><body>${body}</body></html>`;
}

const sampleJsonEvents = [
  {
    title: "Piano Concerto Night",
    date: "18 Apr 2026",
    url: "/whats-on/2026/piano-concerto-night",
    image: "/images/piano-night.jpg",
    description: "A night of classical piano masterpieces",
    genre: "Music",
  },
  {
    title: "Dance Showcase 2026",
    date: "25 Apr 2026",
    url: "/whats-on/2026/dance-showcase",
    image: "/images/dance.jpg",
    description: "Contemporary dance performances",
    genre: "Dance",
  },
];

describe("scrapeEsplanade", () => {
  describe("Strategy 1: JSON extraction", () => {
    it("extracts events from embedded JSON and calls upsertEvents", async () => {
      const html = makeJsonEmbeddedHtml(sampleJsonEvents);
      mockFetch.mockResolvedValue({
        ok: true,
        text: async () => html,
      });

      const result = await scrapeEsplanade();

      expect(result.found).toBe(2);
      expect(upsertEvents).toHaveBeenCalledTimes(1);

      const inserted = (upsertEvents as ReturnType<typeof vi.fn>).mock.calls[0][0];
      expect(inserted).toHaveLength(2);

      const ev1 = inserted[0];
      expect(ev1.title).toBe("Piano Concerto Night");
      expect(ev1.source).toBe("esplanade");
      expect(ev1.start_time).toContain("2026-04-18");
      expect(ev1.image_url).toContain("piano-night.jpg");
      expect(ev1.source_url).toContain("esplanade.com");
      expect(ev1.description).toContain("classical piano");
      expect(ev1.is_free).toBe(false);
      expect(ev1.is_sold_out).toBe(false);
      expect(Array.isArray(ev1.category)).toBe(true);
    });
  });

  describe("Strategy 2: HTML card extraction", () => {
    it("extracts events from HTML cards when no JSON found", async () => {
      const cards = [
        makeHtmlCard({
          href: "/whats-on/2026/theatre-show",
          title: "Theatre Show Live",
          date: "20 Apr 2026",
          genre: "Theatre",
          description: "An immersive theatre experience",
          imageUrl: "/images/theatre.jpg",
        }),
        makeHtmlCard({
          href: "/whats-on/2026/jazz-night",
          title: "Jazz Night Special",
          date: "22 Apr 2026",
          genre: "Music",
          imageUrl: "/images/jazz.jpg",
        }),
      ];
      const html = makeHtmlCardPage(cards);
      mockFetch.mockResolvedValue({
        ok: true,
        text: async () => html,
      });

      const result = await scrapeEsplanade();

      expect(result.found).toBe(2);
      expect(upsertEvents).toHaveBeenCalledTimes(1);

      const inserted = (upsertEvents as ReturnType<typeof vi.fn>).mock.calls[0][0];
      expect(inserted[0].source).toBe("esplanade");
      expect(inserted[0].start_time).toContain("2026-04-20");
    });
  });

  describe("Strategy 3: Anchor extraction", () => {
    it("extracts events from anchor links as last resort", async () => {
      const html = makeAnchorHtml([
        {
          href: "/whats-on/2026/folk-concert",
          title: "Folk Concert Evening",
          date: "28 Apr 2026",
          imageUrl: "/images/folk.jpg",
        },
        {
          href: "/whats-on/2026/comedy-night",
          title: "Comedy Night Special",
          date: "30 Apr 2026",
        },
      ]);
      mockFetch.mockResolvedValue({
        ok: true,
        text: async () => html,
      });

      const result = await scrapeEsplanade();

      expect(result.found).toBe(2);
      expect(upsertEvents).toHaveBeenCalledTimes(1);

      const inserted = (upsertEvents as ReturnType<typeof vi.fn>).mock.calls[0][0];
      expect(inserted[0].source).toBe("esplanade");
      expect(inserted[0].title).toBe("Folk Concert Evening");
      expect(inserted[0].start_time).toContain("2026-04-28");
    });
  });

  it("returns zeros when no events found in any strategy", async () => {
    mockFetch.mockResolvedValue({
      ok: true,
      text: async () => "<html><body><p>No events</p></body></html>",
    });

    const result = await scrapeEsplanade();

    expect(result).toEqual({ found: 0, created: 0, updated: 0 });
    expect(upsertEvents).not.toHaveBeenCalled();
  });

  it("handles HTTP error gracefully", async () => {
    mockFetch.mockResolvedValue({
      ok: false,
      status: 503,
    });

    const result = await scrapeEsplanade();

    expect(result).toEqual({ found: 0, created: 0, updated: 0 });
    expect(upsertEvents).not.toHaveBeenCalled();
  });

  it("handles network failure gracefully", async () => {
    mockFetch.mockRejectedValue(new Error("Connection refused"));

    const result = await scrapeEsplanade();

    expect(result).toEqual({ found: 0, created: 0, updated: 0 });
    expect(upsertEvents).not.toHaveBeenCalled();
  });
});
