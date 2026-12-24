import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  extractOgImage,
  enrichImageFromDetailPage,
  resolveBestImage,
  unescapeHtml,
} from "../../src/social/image-enricher.js";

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
    expect(global.fetch).not.toHaveBeenCalled();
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
    expect(global.fetch).not.toHaveBeenCalled();
  });

  it("returns null for unknown sources without fetching", async () => {
    global.fetch = vi.fn(() => {
      throw new Error("should not be called");
    });
    expect(await enrichImageFromDetailPage("nlb", "https://example.com/x")).toBeNull();
    expect(global.fetch).not.toHaveBeenCalled();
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

// Measured 2026-09-30 on the 2026-10-02 weekend-essentials post: meetup and
// nparks thumbnails were 322-676px wide while a verified hi-res twin existed
// upstream (meetup highres_{id}.jpeg 1280-1599px, nparks *-hero.jpg ~790px).
describe("enrichImageFromDetailPage — meetup", () => {
  let originalFetch: typeof fetch;
  beforeEach(() => {
    originalFetch = global.fetch;
    global.fetch = vi.fn(() => {
      throw new Error("should not be called");
    });
  });
  afterEach(() => {
    global.fetch = originalFetch;
  });

  it("rewrites the 676x380 listing thumb to the highres original without fetching", async () => {
    expect(
      await enrichImageFromDetailPage(
        "meetup",
        "https://www.meetup.com/junior-developers-singapore/events/316138139/",
        "https://secure-content.meetupstatic.com/images/classic-events/533181223/676x380.webp",
      ),
    ).toBe(
      "https://secure-content.meetupstatic.com/images/classic-events/533181223/highres_533181223.jpeg",
    );
    expect(global.fetch).not.toHaveBeenCalled();
  });

  it("leaves an image URL it does not recognise alone", async () => {
    expect(
      await enrichImageFromDetailPage(
        "meetup",
        "https://www.meetup.com/x/events/1/",
        "https://secure-content.meetupstatic.com/images/event/abc/600x338.jpg",
      ),
    ).toBeNull();
  });
});

describe("enrichImageFromDetailPage — nparks", () => {
  let originalFetch: typeof fetch;
  beforeEach(() => {
    originalFetch = global.fetch;
  });
  afterEach(() => {
    global.fetch = originalFetch;
  });
  const page = (html: string) => {
    global.fetch = vi.fn(
      async () => new Response(html, { status: 200 }),
    ) as unknown as typeof fetch;
  };
  const BASE = "https://www.nparks.gov.sg/images/default-source/events";
  const DETAIL =
    "https://www.nparks.gov.sg/visit/events/event-detail/HG26_/1520_Healing-Garden-Tour";

  it("picks the hero that shares the card's stem", async () => {
    page(`<img src="/images/default-source/events/sbg/sbg-visitor-services/hgbg-hero.jpg">
          <img src="/images/default-source/events/jlg/guided-tours/guided-tour-lg-2.jpg">`);
    expect(
      await enrichImageFromDetailPage(
        "nparks",
        DETAIL,
        `${BASE}/sbg/sbg-visitor-services/hgbg-card.jpg`,
      ),
    ).toBe(`${BASE}/sbg/sbg-visitor-services/hgbg-hero.jpg`);
  });

  // sbg-visitor-services holds several tours' images, and the detail page lists
  // related events — a same-directory match alone would hand the Rain Forest
  // Tour the Healing Garden's picture.
  it("does not take a sibling event's image from a shared directory", async () => {
    page(`<img src="/images/default-source/events/sbg/sbg-visitor-services/hgbg-card.jpg">
          <img src="/images/default-source/events/sbg/sbg-visitor-services/hgbg-hero.jpg">`);
    expect(
      await enrichImageFromDetailPage(
        "nparks",
        DETAIL,
        `${BASE}/sbg/sbg-visitor-services/rfbg-card.jpg`,
      ),
    ).toBeNull();
  });

  it("takes the one non-card image in an event's own directory, HTML-unescaped", async () => {
    page(`<img src="/images/default-source/events/nbc/big-sister&#39;s-island/big-sis-drone.png">
          <img src="/images/default-source/events/btnr/btnr/btnr_guided-tour_card.jpg">`);
    expect(
      await enrichImageFromDetailPage(
        "nparks",
        DETAIL,
        `${BASE}/nbc/big-sister&#39;s-island/guide-at-simp(resized).jpg`,
      ),
    ).toBe(`${BASE}/nbc/big-sister's-island/big-sis-drone.png`);
  });

  it("returns null when the page cannot be fetched", async () => {
    global.fetch = vi.fn(async () => new Response("", { status: 403 })) as unknown as typeof fetch;
    expect(
      await enrichImageFromDetailPage(
        "nparks",
        DETAIL,
        `${BASE}/sbg/sbg-visitor-services/hgbg-card.jpg`,
      ),
    ).toBeNull();
  });
});

describe("resolveBestImage — passes the stored image to the enricher", () => {
  it("upgrades a meetup thumb", async () => {
    expect(
      await resolveBestImage(
        "meetup",
        "https://www.meetup.com/x/events/1/",
        "https://secure-content.meetupstatic.com/images/classic-events/528315954/676x380.webp",
      ),
    ).toBe(
      "https://secure-content.meetupstatic.com/images/classic-events/528315954/highres_528315954.jpeg",
    );
  });
});

// esplanade stores image URLs HTML-escaped ("…?rev=…&amp;hash=…"); fetched
// as-is the CDN answers 404 (found by social:prep on 2026-09-27 next-week).
describe("unescapeHtml", () => {
  it("decodes the entities scraped attribute values carry", () => {
    expect(unescapeHtml("a.ashx?rev=1&amp;hash=2")).toBe("a.ashx?rev=1&hash=2");
    expect(unescapeHtml("big-sister&#39;s-island")).toBe("big-sister's-island");
  });
});
