import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { extractOgImage, enrichImageFromDetailPage, resolveBestImage } from "../image-enricher.js";

describe("extractOgImage", () => {
  it("matches og:image with property first, double quotes", () => {
    const html = '<meta property="og:image" content="https://example.com/hero.jpg" />';
    expect(extractOgImage(html)).toBe("https://example.com/hero.jpg");
  });

  it("matches og:image with content first", () => {
    const html = '<meta content="https://example.com/hero.jpg" property="og:image" />';
    expect(extractOgImage(html)).toBe("https://example.com/hero.jpg");
  });

  it("falls back to twitter:image when og:image absent", () => {
    const html = '<meta name="twitter:image" content="https://example.com/twitter.jpg" />';
    expect(extractOgImage(html)).toBe("https://example.com/twitter.jpg");
  });

  it("prefers og:image over twitter:image", () => {
    const html = `
      <meta property="og:image" content="https://example.com/og.jpg" />
      <meta name="twitter:image" content="https://example.com/twitter.jpg" />
    `;
    expect(extractOgImage(html)).toBe("https://example.com/og.jpg");
  });

  it("returns null when neither tag is present", () => {
    expect(extractOgImage("<html><head></head></html>")).toBeNull();
  });
});

describe("enrichImageFromDetailPage", () => {
  let originalFetch: typeof fetch;

  beforeEach(() => {
    originalFetch = global.fetch;
  });
  afterEach(() => {
    global.fetch = originalFetch;
  });

  it("returns null when source or url is missing", async () => {
    expect(await enrichImageFromDetailPage(null, "https://x.com")).toBeNull();
    expect(await enrichImageFromDetailPage("sistic", null)).toBeNull();
  });

  it("returns null for sportshub (upstream has no hi-res)", async () => {
    // No fetch should happen.
    global.fetch = vi.fn(() => {
      throw new Error("should not be called");
    });
    expect(
      await enrichImageFromDetailPage("sportshub", "https://www.thekallang.com.sg/events/x"),
    ).toBeNull();
  });

  it("extracts og:image from sistic detail page", async () => {
    const html = `<meta property="og:image" content="http://cms.sistic.com.sg/big.jpg" />`;
    global.fetch = vi.fn(
      async () => new Response(html, { status: 200 }),
    ) as unknown as typeof fetch;
    const url = await enrichImageFromDetailPage("sistic", "https://www.sistic.com.sg/events/foo");
    expect(url).toBe("http://cms.sistic.com.sg/big.jpg");
  });

  it("returns null on sistic fetch failure", async () => {
    global.fetch = vi.fn(
      async () => new Response("nope", { status: 500 }),
    ) as unknown as typeof fetch;
    expect(
      await enrichImageFromDetailPage("sistic", "https://www.sistic.com.sg/events/foo"),
    ).toBeNull();
  });

  it("returns null on sistic network error", async () => {
    global.fetch = vi.fn(async () => {
      throw new Error("ECONNRESET");
    }) as unknown as typeof fetch;
    expect(
      await enrichImageFromDetailPage("sistic", "https://www.sistic.com.sg/events/foo"),
    ).toBeNull();
  });

  it("returns null for eventbrite (og:image's inner imgix URL is signed at the source w and cannot be upscaled, so events.image_url is already the best)", async () => {
    global.fetch = vi.fn(() => {
      throw new Error("should not be called");
    });
    expect(
      await enrichImageFromDetailPage("eventbrite", "https://www.eventbrite.sg/e/foo-1234"),
    ).toBeNull();
  });

  it("returns null for unknown sources without fetching", async () => {
    global.fetch = vi.fn(() => {
      throw new Error("should not be called");
    });
    expect(await enrichImageFromDetailPage("nlb", "https://example.com/x")).toBeNull();
  });
});

describe("resolveBestImage", () => {
  let originalFetch: typeof fetch;

  beforeEach(() => {
    originalFetch = global.fetch;
  });
  afterEach(() => {
    global.fetch = originalFetch;
  });

  it("returns enriched url when enrichment succeeds", async () => {
    const html = `<meta property="og:image" content="https://big.jpg" />`;
    global.fetch = vi.fn(
      async () => new Response(html, { status: 200 }),
    ) as unknown as typeof fetch;
    const url = await resolveBestImage(
      "sistic",
      "https://www.sistic.com.sg/events/x",
      "https://small.jpg",
    );
    expect(url).toBe("https://big.jpg");
  });

  it("falls back to image_url when enrichment returns null", async () => {
    global.fetch = vi.fn(async () => new Response("", { status: 404 })) as unknown as typeof fetch;
    const url = await resolveBestImage(
      "sistic",
      "https://www.sistic.com.sg/events/x",
      "https://small.jpg",
    );
    expect(url).toBe("https://small.jpg");
  });

  it("falls back to image_url for sources we don't enrich", async () => {
    expect(await resolveBestImage("gbtb", "https://gbtb.com/event", "https://gbtb-thumb.jpg")).toBe(
      "https://gbtb-thumb.jpg",
    );
  });

  it("returns null when both enrichment and fallback are absent", async () => {
    expect(await resolveBestImage("gbtb", "https://x", null)).toBeNull();
  });
});
