import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("../../src/lib/supabase.js", () => ({ supabase: {} }));
vi.mock("../../src/lib/upsert.js", () => ({
  upsertEvents: vi.fn().mockResolvedValue({ created: 0, updated: 0 }),
}));

const mockFetch = vi.fn();
vi.stubGlobal("fetch", mockFetch);

import { upsertEvents } from "../../src/lib/upsert.js";
import { scrapeNatGallery, slugFromUrl } from "../../src/sources/national-gallery.js";

const SITEMAP_URL = "https://www.nationalgallery.sg/sitemap.xml";

function sitemapXml(urls: string[]): string {
  return `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urls.map((u) => `  <url><loc>${u}</loc></url>`).join("\n")}
</urlset>`;
}

function detailHtml(event: Record<string, unknown>): string {
  const ld = [
    { "@type": "Organization", name: "NGS" },
    { "@type": "BreadcrumbList", itemListElement: [] },
    { "@type": "Event", "@context": "https://schema.org", ...event },
  ];
  return `<html><head><script type="application/ld+json">${JSON.stringify(ld)}</script></head><body></body></html>`;
}

const teoEngSengEvent = {
  name: "Teo Eng Seng: We're Happy. Are You Happy?",
  startDate: "2024-09-06T00:00:00.000+08:00",
  endDate: "2025-02-02T00:00:00.000+08:00",
  description:
    "This exhibition celebrates the ever-evolving artistic life of the inventive and prolific Singaporean artist Teo Eng Seng.",
  location: {
    "@type": "Place",
    name: "Level 3, Singtel Special Exhibition Gallery 1",
    address: { streetAddress: "1 St Andrew's Road" },
  },
  image: [
    "https://www.nationalgallery.sg/content/dam/whats-on/exhibitions/teo-eng-seng/thumb.webp",
  ],
};

const artAliveWorkshop = {
  name: "Art Alive!: National Language Class",
  startDate: "2026-03-21T11:00:00.000+08:00",
  endDate: "2026-03-21T13:00:00.000+08:00",
  description: "Family workshop using drama and storytelling.",
  location: { "@type": "Place", name: "City Hall Wing, Level 2", address: {} },
  image: ["https://www.nationalgallery.sg/content/dam/art-alive.jpg"],
};

const childrensCarnival = {
  name: "Children's Carnival ", // trailing whitespace - real-world quirk
  startDate: "2025-11-01T11:00:00.000+08:00",
  endDate: "2025-11-01T18:00:00.000+08:00",
  description: "School holiday carnival.",
  location: { "@type": "Place", name: "Various locations" },
  image: ["https://www.nationalgallery.sg/content/dam/childrens-carnival.png"],
};

beforeEach(() => {
  vi.clearAllMocks();
});

describe("scrapeNatGallery (sitemap + JSON-LD pipeline)", () => {
  it("fetches sitemap, filters event URLs, parses JSON-LD, and upserts events", async () => {
    const urls = [
      "https://www.nationalgallery.sg/sg/en/exhibitions/teo-eng-seng-we-are-happy-are-you-happy.html",
      "https://www.nationalgallery.sg/sg/en/workshops/art-alive.html",
      "https://www.nationalgallery.sg/sg/en/about.html", // should be filtered out
    ];

    mockFetch.mockImplementation(async (url: string) => {
      if (url === SITEMAP_URL) {
        return { ok: true, status: 200, url, text: async () => sitemapXml(urls) };
      }
      if (url.endsWith("/teo-eng-seng-we-are-happy-are-you-happy.html")) {
        return { ok: true, status: 200, url, text: async () => detailHtml(teoEngSengEvent) };
      }
      if (url.endsWith("/art-alive.html")) {
        return { ok: true, status: 200, url, text: async () => detailHtml(artAliveWorkshop) };
      }
      throw new Error(`Unexpected fetch: ${url}`);
    });

    const result = await scrapeNatGallery();

    expect(result.found).toBe(2);
    expect(upsertEvents).toHaveBeenCalledTimes(1);

    const inserted = (upsertEvents as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(inserted).toHaveLength(2);

    const teo = inserted.find((e: { source_id: string }) => e.source_id.startsWith("teo-eng-seng"));
    expect(teo).toBeDefined();
    expect(teo.title).toBe("Teo Eng Seng: We're Happy. Are You Happy?");
    expect(teo.start_time).toBe("2024-09-06T00:00:00.000+08:00");
    expect(teo.end_time).toBe("2025-02-02T00:00:00.000+08:00");
    expect(teo.image_url).toContain("teo-eng-seng/thumb.webp");
    expect(teo.source).toBe("natgallery");
    expect(teo.source_url).toContain("teo-eng-seng");
    expect(teo.raw_date_text).toContain("2024-09-06");

    const aa = inserted.find((e: { source_id: string }) => e.source_id === "art-alive");
    expect(aa.title).toBe("Art Alive!: National Language Class");
    expect(aa.start_time).toBe("2026-03-21T11:00:00.000+08:00");
  });

  it("trims whitespace from name (real-world: 'Children's Carnival ')", async () => {
    const urls = ["https://www.nationalgallery.sg/sg/en/festivals/Children-s-Carnival.html"];

    mockFetch.mockImplementation(async (url: string) => {
      if (url === SITEMAP_URL) {
        return { ok: true, status: 200, url, text: async () => sitemapXml(urls) };
      }
      return { ok: true, status: 200, url, text: async () => detailHtml(childrensCarnival) };
    });

    await scrapeNatGallery();
    const inserted = (upsertEvents as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(inserted[0].title).toBe("Children's Carnival");
    // Slug preserves case from URL
    expect(inserted[0].source_id).toBe("Children-s-Carnival");
  });

  it("truncates description to 500 characters", async () => {
    const longDesc = "X".repeat(800);
    const urls = ["https://www.nationalgallery.sg/sg/en/exhibitions/long.html"];
    mockFetch.mockImplementation(async (url: string) => {
      if (url === SITEMAP_URL)
        return { ok: true, status: 200, url, text: async () => sitemapXml(urls) };
      return {
        ok: true,
        status: 200,
        url,
        text: async () =>
          detailHtml({
            ...teoEngSengEvent,
            description: longDesc,
          }),
      };
    });
    await scrapeNatGallery();
    const inserted = (upsertEvents as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(inserted[0].description).toHaveLength(500);
  });

  it("skips URLs that return non-200", async () => {
    const urls = [
      "https://www.nationalgallery.sg/sg/en/exhibitions/ok.html",
      "https://www.nationalgallery.sg/sg/en/exhibitions/missing.html",
    ];
    mockFetch.mockImplementation(async (url: string) => {
      if (url === SITEMAP_URL)
        return { ok: true, status: 200, url, text: async () => sitemapXml(urls) };
      if (url.endsWith("/ok.html"))
        return { ok: true, status: 200, url, text: async () => detailHtml(teoEngSengEvent) };
      return { ok: false, status: 404, url, text: async () => "Not Found" };
    });

    const result = await scrapeNatGallery();
    expect(result.found).toBe(1);
  });

  it("skips URLs with no Event JSON-LD (festival hub pages)", async () => {
    const urls = [
      "https://www.nationalgallery.sg/sg/en/festivals/painting-with-light-2025.html",
      "https://www.nationalgallery.sg/sg/en/exhibitions/real.html",
    ];
    const hubHtml = `<html><head><script type="application/ld+json">
[{"@type":"Organization","name":"NGS"},{"@type":"BreadcrumbList"}]
</script></head><body></body></html>`;
    mockFetch.mockImplementation(async (url: string) => {
      if (url === SITEMAP_URL)
        return { ok: true, status: 200, url, text: async () => sitemapXml(urls) };
      if (url.includes("painting-with-light"))
        return { ok: true, status: 200, url, text: async () => hubHtml };
      return { ok: true, status: 200, url, text: async () => detailHtml(teoEngSengEvent) };
    });

    const result = await scrapeNatGallery();
    expect(result.found).toBe(1);
  });

  it("returns zeros and does not call upsert when sitemap fetch fails", async () => {
    mockFetch.mockResolvedValue({ ok: false, status: 500 });
    const result = await scrapeNatGallery();
    expect(result).toEqual({ found: 0, created: 0, updated: 0 });
    expect(upsertEvents).not.toHaveBeenCalled();
  });

  it("returns zeros when sitemap is empty", async () => {
    mockFetch.mockImplementation(async () => ({
      ok: true,
      status: 200,
      url: SITEMAP_URL,
      text: async () => sitemapXml([]),
    }));
    const result = await scrapeNatGallery();
    expect(result).toEqual({ found: 0, created: 0, updated: 0 });
    expect(upsertEvents).not.toHaveBeenCalled();
  });

  it("returns zeros when no URLs survive filtering", async () => {
    const urls = [
      "https://www.nationalgallery.sg/sg/en/about.html",
      "https://www.nationalgallery.sg/sg/en/visit.html",
    ];
    mockFetch.mockImplementation(async (url: string) => ({
      ok: true,
      status: 200,
      url,
      text: async () => sitemapXml(urls),
    }));
    const result = await scrapeNatGallery();
    expect(result).toEqual({ found: 0, created: 0, updated: 0 });
    expect(upsertEvents).not.toHaveBeenCalled();
  });

  it("uses the final URL after redirect for source_url and source_id", async () => {
    const urls = ["https://www.nationalgallery.sg/sg/en/festivals/light-to-night-2026.html"];
    const finalUrl =
      "https://www.nationalgallery.sg/sg/en/festivals/light-to-night-singapore-2026.html";
    mockFetch.mockImplementation(async (url: string) => {
      if (url === SITEMAP_URL)
        return { ok: true, status: 200, url, text: async () => sitemapXml(urls) };
      // Simulate redirect followed: response.url is the final URL
      return {
        ok: true,
        status: 200,
        url: finalUrl,
        text: async () => detailHtml(teoEngSengEvent),
      };
    });

    await scrapeNatGallery();
    const inserted = (upsertEvents as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(inserted[0].source_url).toBe(finalUrl);
    expect(inserted[0].source_id).toBe("light-to-night-singapore-2026");
  });

  it("includes exhibition+talks+workshops+festivals+guided-tours category prefixes", async () => {
    const urls = [
      "https://www.nationalgallery.sg/sg/en/exhibitions/e.html",
      "https://www.nationalgallery.sg/sg/en/talks/t.html",
      "https://www.nationalgallery.sg/sg/en/workshops/w.html",
      "https://www.nationalgallery.sg/sg/en/festivals/f.html",
      "https://www.nationalgallery.sg/sg/en/guided-tours/g.html",
    ];
    mockFetch.mockImplementation(async (url: string) => {
      if (url === SITEMAP_URL)
        return { ok: true, status: 200, url, text: async () => sitemapXml(urls) };
      return { ok: true, status: 200, url, text: async () => detailHtml(teoEngSengEvent) };
    });
    const result = await scrapeNatGallery();
    expect(result.found).toBe(5);
  });
});

describe("slugFromUrl", () => {
  it("extracts the .html slug from a NatGallery event URL", () => {
    expect(slugFromUrl("https://www.nationalgallery.sg/sg/en/exhibitions/teo-eng-seng.html")).toBe(
      "teo-eng-seng",
    );
  });

  it("preserves case (Children-s-Carnival)", () => {
    expect(
      slugFromUrl("https://www.nationalgallery.sg/sg/en/festivals/Children-s-Carnival.html"),
    ).toBe("Children-s-Carnival");
  });

  it("truncates to 120 characters", () => {
    const longSlug = "a".repeat(200);
    expect(
      slugFromUrl(`https://www.nationalgallery.sg/sg/en/exhibitions/${longSlug}.html`),
    ).toHaveLength(120);
  });

  it("returns empty string for invalid URL", () => {
    expect(slugFromUrl("not-a-url")).toBe("");
    expect(slugFromUrl("")).toBe("");
  });
});
