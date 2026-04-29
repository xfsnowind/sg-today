import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("../../src/lib/supabase.js", () => ({
  supabase: {
    from: () => ({
      select: () => ({
        eq: () => ({
          eq: () => ({
            single: async () => ({ data: { id: "fake-event-id" }, error: null }),
          }),
        }),
      }),
    }),
  },
}));
vi.mock("../../src/lib/upsert.js", () => ({
  upsertEvents: vi.fn().mockResolvedValue({ created: 0, updated: 0 }),
  upsertOccurrences: vi.fn().mockResolvedValue(undefined),
}));

const mockFetch = vi.fn();
vi.stubGlobal("fetch", mockFetch);

import { upsertEvents } from "../../src/lib/upsert.js";
import { scrapeEsplanade, slugFromUrl } from "../../src/sources/esplanade.js";

const SITEMAP_URL = "https://www.esplanade.com/sitemap.xml";
const FAKE_NOW = new Date("2026-04-29T00:00:00Z");

function sitemapXml(urls: string[]): string {
  return `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urls.map((u) => `  <url><loc>${u}</loc></url>`).join("\n")}
</urlset>`;
}

function detailHtml(event: Record<string, unknown>, ticketsFromText?: string): string {
  const ld = {
    "@context": "https://schema.org",
    "@type": "Event",
    ...event,
  };
  const ticketBlock = ticketsFromText ? `<p>${ticketsFromText}</p>` : "";
  return `<html><head><script type="application/ld+json">${JSON.stringify(ld)}</script></head><body>${ticketBlock}</body></html>`;
}

const pixarEvent = {
  name: "Pixar in Concert",
  startDate: "6/25/2026 12:00:00 AM +08:00",
  endDate: "6/27/2026 12:00:00 AM +08:00",
  description: "Pixar Magic in Music",
  location: { "@type": "VirtualLocation", url: "Esplanade Concert Hall" },
  image: ["https://www.esplanade.com/-/media/pixar.jpg"],
};

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(FAKE_NOW);
  vi.clearAllMocks();
});

describe("scrapeEsplanade (sitemap + JSON-LD pipeline)", () => {
  it("fetches sitemap, filters event URLs, parses Event JSON-LD, and upserts events", async () => {
    const urls = [
      "https://www.esplanade.com/whats-on/2026/pixar-in-concert",
      "https://www.esplanade.com/whats-on/2023/old-event", // filtered (year < 2026)
      "https://www.esplanade.com/visit-esplanade/venues", // filtered (not /whats-on)
    ];

    mockFetch.mockImplementation(async (url: string) => {
      if (url === SITEMAP_URL) {
        return { ok: true, status: 200, url, text: async () => sitemapXml(urls) };
      }
      if (url.endsWith("/pixar-in-concert")) {
        return {
          ok: true,
          status: 200,
          url,
          text: async () => detailHtml(pixarEvent, "Tickets from $52.20"),
        };
      }
      throw new Error(`Unexpected fetch: ${url}`);
    });

    const result = await scrapeEsplanade();

    expect(result.found).toBe(1);
    expect(upsertEvents).toHaveBeenCalledTimes(1);

    const inserted = (upsertEvents as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(inserted).toHaveLength(1);

    const ev = inserted[0];
    expect(ev.title).toBe("Pixar in Concert");
    expect(ev.start_time).toBe("2026-06-25T00:00:00.000+08:00");
    expect(ev.end_time).toBe("2026-06-27T00:00:00.000+08:00");
    expect(ev.image_url).toContain("pixar.jpg");
    expect(ev.source).toBe("esplanade");
    expect(ev.source_id).toBe("2026-pixar-in-concert");
    expect(ev.source_url).toContain("pixar-in-concert");
    expect(ev.price_min).toBe(52.2);
    expect(ev.price_max).toBe(52.2);
    expect(ev.currency).toBe("SGD");
    expect(ev.is_free).toBe(false);
  });

  it("handles festival/series URLs ('/whats-on/festivals-and-series/<f>/<year>/<slug>')", async () => {
    const url =
      "https://www.esplanade.com/whats-on/festivals-and-series/festivals/2026/a-tapestry-of-sacred-music";
    mockFetch.mockImplementation(async (u: string) => {
      if (u === SITEMAP_URL) {
        return { ok: true, status: 200, url: u, text: async () => sitemapXml([url]) };
      }
      return {
        ok: true,
        status: 200,
        url: u,
        text: async () =>
          detailHtml({
            ...pixarEvent,
            name: "A Tapestry of Sacred Music",
          }),
      };
    });

    const result = await scrapeEsplanade();
    expect(result.found).toBe(1);
    const inserted = (upsertEvents as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(inserted[0].title).toBe("A Tapestry of Sacred Music");
  });

  it("leaves price unset when detail page has no 'Tickets from' label", async () => {
    const url = "https://www.esplanade.com/whats-on/2026/free-concourse-show";
    mockFetch.mockImplementation(async (u: string) => {
      if (u === SITEMAP_URL) {
        return { ok: true, status: 200, url: u, text: async () => sitemapXml([url]) };
      }
      return { ok: true, status: 200, url: u, text: async () => detailHtml(pixarEvent) };
    });

    await scrapeEsplanade();
    const inserted = (upsertEvents as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(inserted[0].price_min ?? null).toBeNull();
    expect(inserted[0].price_max ?? null).toBeNull();
  });

  it("skips URLs whose detail page has no Event JSON-LD", async () => {
    const urls = [
      "https://www.esplanade.com/whats-on/2026/has-jsonld",
      "https://www.esplanade.com/whats-on/2026/no-jsonld",
    ];
    mockFetch.mockImplementation(async (u: string) => {
      if (u === SITEMAP_URL)
        return { ok: true, status: 200, url: u, text: async () => sitemapXml(urls) };
      if (u.endsWith("/has-jsonld")) {
        return { ok: true, status: 200, url: u, text: async () => detailHtml(pixarEvent) };
      }
      return {
        ok: true,
        status: 200,
        url: u,
        text: async () => "<html><body>No JSON-LD here</body></html>",
      };
    });

    const result = await scrapeEsplanade();
    expect(result.found).toBe(1);
  });

  it("returns zeros when sitemap fetch fails", async () => {
    mockFetch.mockResolvedValue({ ok: false, status: 500 });
    const result = await scrapeEsplanade();
    expect(result).toEqual({ found: 0, created: 0, updated: 0 });
    expect(upsertEvents).not.toHaveBeenCalled();
  });

  it("returns zeros when no URLs survive the year filter", async () => {
    mockFetch.mockImplementation(async (u: string) => ({
      ok: true,
      status: 200,
      url: u,
      text: async () => sitemapXml(["https://www.esplanade.com/whats-on/2023/very-old-event"]),
    }));
    const result = await scrapeEsplanade();
    expect(result).toEqual({ found: 0, created: 0, updated: 0 });
    expect(upsertEvents).not.toHaveBeenCalled();
  });

  it("dedups events with the same source_id from the sitemap", async () => {
    // Sitemap occasionally lists the same canonical URL twice with different
    // capitalisation or trailing slash.
    const urls = [
      "https://www.esplanade.com/whats-on/2026/dup-event",
      "https://www.esplanade.com/whats-on/2026/dup-event/",
    ];
    mockFetch.mockImplementation(async (u: string) => {
      if (u === SITEMAP_URL)
        return { ok: true, status: 200, url: u, text: async () => sitemapXml(urls) };
      return { ok: true, status: 200, url: u, text: async () => detailHtml(pixarEvent) };
    });

    const result = await scrapeEsplanade();
    expect(result.found).toBe(1);
  });

  it("skips events with unparseable startDate", async () => {
    const url = "https://www.esplanade.com/whats-on/2026/bad-date";
    mockFetch.mockImplementation(async (u: string) => {
      if (u === SITEMAP_URL)
        return { ok: true, status: 200, url: u, text: async () => sitemapXml([url]) };
      return {
        ok: true,
        status: 200,
        url: u,
        text: async () =>
          detailHtml({
            ...pixarEvent,
            startDate: "not a real date",
            endDate: "also bad",
          }),
      };
    });

    const result = await scrapeEsplanade();
    expect(result).toEqual({ found: 0, created: 0, updated: 0 });
  });
});

describe("slugFromUrl", () => {
  it("returns the last two path segments joined with '-' (year-slug)", () => {
    expect(slugFromUrl("https://www.esplanade.com/whats-on/2026/pixar-in-concert")).toBe(
      "2026-pixar-in-concert",
    );
  });

  it("returns the last two path segments for festival URLs too", () => {
    expect(
      slugFromUrl(
        "https://www.esplanade.com/whats-on/festivals-and-series/festivals/2026/flipside",
      ),
    ).toBe("2026-flipside");
  });

  it("returns empty string on invalid URL", () => {
    expect(slugFromUrl("not-a-url")).toBe("");
    expect(slugFromUrl("")).toBe("");
  });

  it("truncates to 120 chars", () => {
    const long = "a".repeat(200);
    expect(
      slugFromUrl(`https://www.esplanade.com/whats-on/2026/${long}`).length,
    ).toBeLessThanOrEqual(120);
  });
});
