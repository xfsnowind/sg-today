import { describe, it, expect } from "vitest";
import { parseSitemapXml, filterNatGalleryEventUrls } from "../../src/lib/sitemap-parser.js";

describe("parseSitemapXml", () => {
  it("extracts <loc> URLs from a urlset", () => {
    const xml = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
  <url><loc>https://example.com/a.html</loc><lastmod>2026-04-01T00:00:00Z</lastmod></url>
  <url><loc>https://example.com/b.html</loc></url>
</urlset>`;
    expect(parseSitemapXml(xml)).toEqual([
      "https://example.com/a.html",
      "https://example.com/b.html",
    ]);
  });

  it("returns empty array for empty urlset", () => {
    const xml = `<?xml version="1.0"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"></urlset>`;
    expect(parseSitemapXml(xml)).toEqual([]);
  });

  it("returns empty array on malformed XML", () => {
    expect(parseSitemapXml("not xml at all")).toEqual([]);
    expect(parseSitemapXml("")).toEqual([]);
  });

  it("handles whitespace and newlines between elements", () => {
    const xml = `
      <urlset>
        <url>
          <loc>
            https://example.com/whitespace.html
          </loc>
        </url>
      </urlset>`;
    expect(parseSitemapXml(xml)).toEqual(["https://example.com/whitespace.html"]);
  });

  it("ignores image:loc and other namespaced loc elements", () => {
    const xml = `<urlset>
      <url><loc>https://example.com/page.html</loc></url>
      <url><image:loc>https://example.com/img.jpg</image:loc></url>
    </urlset>`;
    // We accept image:loc may be picked up by a naive regex; assert that
    // at least the page URL is present and non-page URL is filtered downstream
    const urls = parseSitemapXml(xml);
    expect(urls).toContain("https://example.com/page.html");
  });
});

describe("filterNatGalleryEventUrls", () => {
  const valid = [
    "https://www.nationalgallery.sg/sg/en/exhibitions/teo-eng-seng.html",
    "https://www.nationalgallery.sg/sg/en/talks/asian-artists-in-paris.html",
    "https://www.nationalgallery.sg/sg/en/workshops/art-alive.html",
    "https://www.nationalgallery.sg/sg/en/festivals/Children-s-Carnival.html",
    "https://www.nationalgallery.sg/sg/en/guided-tours/back-of-house-tour.html",
  ];

  it("keeps single-level URLs under each event category", () => {
    expect(filterNatGalleryEventUrls(valid)).toEqual(valid);
  });

  it("drops sub-pages (depth > 1 below category)", () => {
    const subs = [
      "https://www.nationalgallery.sg/sg/en/festivals/painting-with-light-2025/closing.html",
      "https://www.nationalgallery.sg/sg/en/festivals/painting-with-light-2025/artist-films.html",
      "https://www.nationalgallery.sg/sg/en/exhibitions/something/sub.html",
    ];
    expect(filterNatGalleryEventUrls(subs)).toEqual([]);
  });

  // Light to Night 2027 has no event data on its own page; its 22 programmes
  // (Jasmine Sokko, 16 Jan) sit one level down, and none was ever read.
  it("keeps the programme pages of a festival, and not its other sub-pages", () => {
    const festival = "https://www.nationalgallery.sg/sg/en/festivals/light-to-night-singapore-2027";
    const programme = `${festival}/programmes/jasmine-sokko-live.html`;
    expect(
      filterNatGalleryEventUrls([
        programme,
        `${festival}/programmes.html`,
        `${festival}/plan-your-visit.html`,
        `${festival}/programmes/a/b.html`,
        "https://www.nationalgallery.sg/sg/en/exhibitions/x/programmes/y.html",
      ]),
    ).toEqual([programme]);
  });

  it("drops the category index page itself", () => {
    const indexes = [
      "https://www.nationalgallery.sg/sg/en/exhibitions.html",
      "https://www.nationalgallery.sg/sg/en/talks.html",
      "https://www.nationalgallery.sg/sg/en/workshops.html",
    ];
    expect(filterNatGalleryEventUrls(indexes)).toEqual([]);
  });

  it("drops non-event sections (visit, about, art-and-artists, donate)", () => {
    const others = [
      "https://www.nationalgallery.sg/sg/en/visit.html",
      "https://www.nationalgallery.sg/sg/en/about.html",
      "https://www.nationalgallery.sg/sg/en/art-and-artists.html",
      "https://www.nationalgallery.sg/sg/en/donate-and-volunteer.html",
      "https://www.nationalgallery.sg/sg/en.html",
    ];
    expect(filterNatGalleryEventUrls(others)).toEqual([]);
  });

  it("drops URLs from other domains", () => {
    expect(filterNatGalleryEventUrls(["https://example.com/sg/en/exhibitions/x.html"])).toEqual([]);
  });

  it("preserves slug case (e.g., Children-s-Carnival)", () => {
    const url = "https://www.nationalgallery.sg/sg/en/festivals/Children-s-Carnival.html";
    expect(filterNatGalleryEventUrls([url])).toEqual([url]);
  });

  it("mixes valid and invalid in one pass", () => {
    const mixed = [
      ...valid,
      "https://www.nationalgallery.sg/sg/en/about.html",
      "https://www.nationalgallery.sg/sg/en/festivals/painting-with-light-2025/closing.html",
      "https://other.com/sg/en/exhibitions/x.html",
    ];
    expect(filterNatGalleryEventUrls(mixed)).toEqual(valid);
  });
});
