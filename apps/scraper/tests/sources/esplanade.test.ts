import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("../../src/lib/supabase.js", () => ({ supabase: {} }));
vi.mock("../../src/lib/upsert.js", () => ({
  upsertEvents: vi.fn().mockResolvedValue({ created: 0, updated: 0 }),
}));

const mockFetch = vi.fn();
vi.stubGlobal("fetch", mockFetch);

import { upsertEvents } from "../../src/lib/upsert.js";
import {
  scrapeEsplanade,
  extractEventObjects,
  extractFromJson,
  extractFromHtml,
  extractFromAnchors,
} from "../../src/sources/esplanade.js";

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

describe("extractEventObjects", () => {
  it("returns empty array for non-object input", () => {
    expect(extractEventObjects(null)).toEqual([]);
    expect(extractEventObjects(undefined)).toEqual([]);
    expect(extractEventObjects("hello")).toEqual([]);
    expect(extractEventObjects(42)).toEqual([]);
  });

  it("finds objects with title-like keys in an array", () => {
    const data = [
      { title: "Concert A", date: "18 Apr 2026" },
      { name: "Show B", startDate: "20 Apr 2026" },
      { unrelated: "value" },
    ];
    const result = extractEventObjects(data);
    // Filters array items that have "title" or "name" keys
    expect(result).toHaveLength(2);
    expect(result[0]).toHaveProperty("title", "Concert A");
    expect(result[1]).toHaveProperty("name", "Show B");
  });

  it("finds objects nested under known collection keys", () => {
    const data = {
      wrapper: {
        events: [{ title: "Nested Event", date: "22 Apr 2026" }],
      },
    };
    const result = extractEventObjects(data);
    expect(result).toHaveLength(1);
    expect(result[0]).toHaveProperty("title", "Nested Event");
  });

  it("respects depth limit", () => {
    // Build a deeply nested structure beyond depth 8
    let obj: unknown = [{ title: "Deep Event" }];
    for (let i = 0; i < 10; i++) {
      obj = { nested: obj };
    }
    // At depth 0, 10 levels of nesting exceeds the depth > 8 guard
    const result = extractEventObjects(obj);
    expect(result).toEqual([]);
  });
});

describe("extractFromJson", () => {
  it("returns empty array for HTML without script tags or JSON", () => {
    const html = "<html><body><p>No events here</p></body></html>";
    expect(extractFromJson(html)).toEqual([]);
  });

  it("returns empty array for script tags with invalid JSON", () => {
    const html = `<script type="application/json" data-component="x">NOT VALID JSON</script>`;
    expect(extractFromJson(html)).toEqual([]);
  });

  it("extracts events from script type=application/json tags", () => {
    const events = [
      {
        title: "Test Concert",
        date: "18 Apr 2026",
        url: "/whats-on/2026/test-concert",
        image: "/images/test.jpg",
        description: "A test event",
      },
    ];
    const html = `
      <html><body>
        <script type="application/json" data-component="listing">
          ${JSON.stringify({ events })}
        </script>
      </body></html>
    `;
    const result = extractFromJson(html);
    expect(result).toHaveLength(1);
    expect(result[0].title).toBe("Test Concert");
    expect(result[0].source).toBe("esplanade");
    expect(result[0].start_time).toContain("2026-04-18");
    expect(result[0].source_url).toContain("esplanade.com");
    expect(result[0].image_url).toContain("test.jpg");
  });

  it("skips events missing a parseable date", () => {
    const events = [{ title: "No Date Event", url: "/whats-on/2026/no-date" }];
    const html = `
      <script type="application/json" data-component="x">
        ${JSON.stringify({ events })}
      </script>
    `;
    expect(extractFromJson(html)).toEqual([]);
  });
});

describe("extractFromHtml", () => {
  it("returns empty array for non-matching HTML", () => {
    const html = "<html><body><div class='normal'>Nothing</div></body></html>";
    expect(extractFromHtml(html)).toEqual([]);
  });

  it("returns empty array for cards without a detail-page link", () => {
    const html = `
      <article class="event-card">
        <h3>No Link Event</h3>
        <span>20 Apr 2026</span>
      </article>
    `;
    expect(extractFromHtml(html)).toEqual([]);
  });

  it("extracts events from card-pattern HTML with event-card classes", () => {
    const html = `
      <article class="event-card">
        <img src="/images/show.jpg" alt="Great Show">
        <span class="genre">Music</span>
        <a href="/whats-on/2026/great-show">
          <h3>Great Show</h3>
        </a>
        <span class="date">20 Apr 2026</span>
        <p>A wonderful performance</p>
      </article>
    `;
    const result = extractFromHtml(html);
    expect(result).toHaveLength(1);
    expect(result[0].title).toBe("Great Show");
    expect(result[0].source).toBe("esplanade");
    expect(result[0].start_time).toContain("2026-04-20");
    expect(result[0].image_url).toContain("show.jpg");
    expect(result[0].description).toContain("wonderful performance");
  });
});

describe("extractFromAnchors", () => {
  it("returns empty array for HTML without relevant anchors", () => {
    const html = `<html><body><a href="/about">About Us</a></body></html>`;
    expect(extractFromAnchors(html)).toEqual([]);
  });

  it("extracts from anchor tags with /whats-on/ hrefs", () => {
    const html = `
      <div>
        <span>25 Apr 2026</span>
        <img src="/images/event.jpg" alt="">
        <a href="/whats-on/2026/anchor-event">Anchor Event Title</a>
      </div>
    `;
    const result = extractFromAnchors(html);
    expect(result).toHaveLength(1);
    expect(result[0].title).toBe("Anchor Event Title");
    expect(result[0].source).toBe("esplanade");
    expect(result[0].start_time).toContain("2026-04-25");
    expect(result[0].image_url).toContain("event.jpg");
  });

  it("skips festivals-and-series links", () => {
    const html = `
      <div>
        <span>25 Apr 2026</span>
        <a href="/whats-on/festivals-and-series/some-festival">Festival Page</a>
      </div>
    `;
    expect(extractFromAnchors(html)).toEqual([]);
  });

  it("skips anchors without a parseable date nearby", () => {
    const html = `
      <div>
        <a href="/whats-on/2026/no-date-nearby">Event Without Date</a>
      </div>
    `;
    expect(extractFromAnchors(html)).toEqual([]);
  });
});
