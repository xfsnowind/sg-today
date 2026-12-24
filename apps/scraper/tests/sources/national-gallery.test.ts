import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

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
vi.mock("../../src/lib/ended-rows.js", () => ({
  loadEndedRowIds: vi.fn().mockResolvedValue(new Set()),
}));

const mockFetch = vi.fn();
vi.stubGlobal("fetch", mockFetch);

import { upsertEvents } from "../../src/lib/upsert.js";
import { loadEndedRowIds } from "../../src/lib/ended-rows.js";
import { drainFetchFailures, resetFetchFailures } from "../../src/lib/fetch-failure-stats.js";
import {
  drainStructureWarnings,
  resetStructureWarnings,
} from "../../src/lib/structure-warnings.js";
import {
  scrapeNatGallery,
  slugFromUrl,
  looksLikePlaceholderEnd,
  looksLikePlaceholderStart,
  computeIsFree,
} from "../../src/sources/national-gallery.js";

const SITEMAP_URL = "https://www.nationalgallery.sg/sitemap.xml";

function sitemapXml(urls: string[]): string {
  return `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urls.map((u) => `  <url><loc>${u}</loc></url>`).join("\n")}
</urlset>`;
}

function detailHtml(
  event: Record<string, unknown>,
  whenBlock?: string,
  ticketBlock?: string,
): string {
  const ld = [
    { "@type": "Organization", name: "NGS" },
    { "@type": "BreadcrumbList", itemListElement: [] },
    { "@type": "Event", "@context": "https://schema.org", ...event },
  ];
  const whenHtml = whenBlock ? `<span><b>When:</b> ${whenBlock}</span>` : "";
  const ticketHtml = ticketBlock ? `<span><b>Ticket Information:</b> ${ticketBlock}</span>` : "";
  return `<html><head><script type="application/ld+json">${JSON.stringify(ld)}</script></head><body>${whenHtml}${ticketHtml}</body></html>`;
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

/** The pauses a run took, in ms. Every test passes this, so none really waits. */
const pauses: number[] = [];
const noWait = {
  sleep: async (ms: number) => {
    pauses.push(ms);
  },
};

beforeEach(() => {
  vi.clearAllMocks();
  pauses.length = 0;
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

  // Was "returns zeros" (2026-04-27 rewrite, before the 2026-08-24 rule that a
  // zero which is never legitimate must throw). Deliberately reversed on
  // 2026-10-13, when a failed sitemap reached the digest as a bare zero.
  it("throws and does not call upsert when sitemap fetch fails", async () => {
    mockFetch.mockResolvedValue({ ok: false, status: 500 });
    await expect(scrapeNatGallery(noWait)).rejects.toThrow(/Could not fetch sitemap: HTTP 500/);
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

describe('"When:" prose handling (P2)', () => {
  const dbsTour = {
    name: "DBS Singapore Gallery Highlights",
    startDate: "2025-04-02T00:00:00.000+08:00", // SGT midnight (placeholder)
    endDate: "2030-04-02T00:00:00.000+08:00", // year 3000-ish placeholder
    description: "Guided tour.",
    location: { "@type": "Place", name: "Padang Atrium", address: {} },
    image: ["https://www.nationalgallery.sg/x.webp"],
  };

  it("lifts 'When:' prose into raw_date_text and overrides start_time when parsable", async () => {
    const url =
      "https://www.nationalgallery.sg/sg/en/guided-tours/dbs-singapore-gallery-highlights.html";
    mockFetch.mockImplementation(async (u: string) => {
      if (u === SITEMAP_URL) {
        return { ok: true, status: 200, url: u, text: async () => sitemapXml([url]) };
      }
      return {
        ok: true,
        status: 200,
        url: u,
        text: async () =>
          detailHtml(dbsTour, "<br />English: Thu-Sun 3.30pm<br />Mandarin: Sat-Sun 2.30pm"),
      };
    });

    await scrapeNatGallery();
    const inserted = (upsertEvents as ReturnType<typeof vi.fn>).mock.calls[0][0];
    const e = inserted[0];
    // raw_date_text now carries the human-readable prose
    expect(e.raw_date_text).toContain("English: Thu-Sun 3.30pm");
    // is_recurring flips on
    expect(e.is_recurring).toBe(true);
    // start_time advanced from placeholder midnight to first occurrence at 15:30 SGT
    expect(e.start_time).toMatch(/T15:30(:00)?\+08:00$/);
    // _pendingOccurrences attached
    expect(Array.isArray(e._pendingOccurrences)).toBe(true);
    expect(e._pendingOccurrences.length).toBeGreaterThan(0);
  });

  it("leaves placeholder start_time unchanged when 'When:' block is 'Ongoing'", async () => {
    const url = "https://www.nationalgallery.sg/sg/en/exhibitions/x.html";
    mockFetch.mockImplementation(async (u: string) => {
      if (u === SITEMAP_URL) {
        return { ok: true, status: 200, url: u, text: async () => sitemapXml([url]) };
      }
      return {
        ok: true,
        status: 200,
        url: u,
        text: async () => detailHtml(dbsTour, "Ongoing"),
      };
    });
    await scrapeNatGallery();
    const inserted = (upsertEvents as ReturnType<typeof vi.fn>).mock.calls[0][0];
    const e = inserted[0];
    expect(e.is_recurring).toBeFalsy();
    // raw_date_text falls back to JSON-LD startDate when prose is "Ongoing"
    expect(e.raw_date_text).toContain("2025-04-02");
  });

  it("does not invoke prose parsing when start_time is not SGT midnight", async () => {
    const timedEvent = {
      ...dbsTour,
      startDate: "2026-04-15T11:00:00.000+08:00",
      endDate: "2026-04-15T13:00:00.000+08:00",
    };
    const url = "https://www.nationalgallery.sg/sg/en/workshops/x.html";
    mockFetch.mockImplementation(async (u: string) => {
      if (u === SITEMAP_URL) {
        return { ok: true, status: 200, url: u, text: async () => sitemapXml([url]) };
      }
      // Even with a "When:" block, real start time should win
      return {
        ok: true,
        status: 200,
        url: u,
        text: async () => detailHtml(timedEvent, "Thu-Sun 3.30pm"),
      };
    });
    await scrapeNatGallery();
    const inserted = (upsertEvents as ReturnType<typeof vi.fn>).mock.calls[0][0];
    const e = inserted[0];
    expect(e.start_time).toBe("2026-04-15T11:00:00.000+08:00");
    expect(e.is_recurring).toBeFalsy();
  });

  it("does NOT overwrite raw_date_text when 'When:' prose is yearless and unparseable", async () => {
    // Regression: prose like "Sunday 2 March, 3pm" failed parseOccurrenceText
    // but was still lifted into raw_date_text, leaving downstream
    // runValidationAndAutoFix to DeepSeek-guess a future year (e.g. 2031)
    // for an exhibition whose JSON-LD startDate is 2025-03-02.
    // See docs/audits/event/2026-06-21-fix-plan.md P1b.
    const url = "https://www.nationalgallery.sg/sg/en/exhibitions/the-tourist-gaze.html";
    mockFetch.mockImplementation(async (u: string) => {
      if (u === SITEMAP_URL) {
        return { ok: true, status: 200, url: u, text: async () => sitemapXml([url]) };
      }
      return {
        ok: true,
        status: 200,
        url: u,
        text: async () => detailHtml(dbsTour, "Sunday 2 March, 3pm"),
      };
    });

    await scrapeNatGallery();
    const inserted = (upsertEvents as ReturnType<typeof vi.fn>).mock.calls[0][0];
    const e = inserted[0];
    // raw_date_text must keep the JSON-LD ISO date (which has a year),
    // NOT the yearless prose.
    expect(e.raw_date_text).not.toContain("Sunday 2 March");
    expect(e.raw_date_text).toContain("2025-04-02");
    // is_recurring stays unset since the parse failed.
    expect(e.is_recurring).toBeFalsy();
  });
});

describe('"When:" prose occurrence bounds', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("runs from the SGT date of the 03:00 scrape to the SGT day of an SGT-midnight end", async () => {
    // 03:00 SGT Sat 21 Feb 2026 is 19:00 UTC Fri 20 Feb.
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-02-20T19:00:00.000Z"));
    const tour = {
      name: "Weekend Highlights Tour",
      startDate: "2026-01-10T00:00:00.000+08:00",
      endDate: "2026-03-01T00:00:00.000+08:00",
      description: "Guided tour.",
      location: { "@type": "Place", name: "Padang Atrium", address: {} },
      image: ["https://www.nationalgallery.sg/x.webp"],
    };
    const url = "https://www.nationalgallery.sg/sg/en/guided-tours/weekend-highlights.html";
    mockFetch.mockImplementation(async (u: string) => {
      if (u === SITEMAP_URL) {
        return { ok: true, status: 200, url: u, text: async () => sitemapXml([url]) };
      }
      return {
        ok: true,
        status: 200,
        url: u,
        text: async () => detailHtml(tour, "Fri-Sun 3.30pm"),
      };
    });

    await scrapeNatGallery();

    const [e] = (upsertEvents as ReturnType<typeof vi.fn>).mock.calls[0][0];
    const dates = (e._pendingOccurrences as { date: string }[]).map((o) => o.date);
    expect(dates).toEqual(["2026-02-21", "2026-02-22", "2026-02-27", "2026-02-28", "2026-03-01"]);
  });
});

describe("looksLikePlaceholderStart", () => {
  it("returns true for SGT midnight (existing placeholder)", () => {
    expect(
      looksLikePlaceholderStart("2025-04-02T00:00:00.000+08:00", "2030-04-02T00:00:00.000+08:00"),
    ).toBe(true);
  });
  it("returns true for SGT 08:00 with start === end (Tchang Ju Chi shape)", () => {
    expect(
      looksLikePlaceholderStart("2025-07-18T08:00:00.000+08:00", "2025-07-18T08:00:00.000+08:00"),
    ).toBe(true);
  });
  it("returns false for SGT 08:00 when start !== end (real 8am morning event)", () => {
    expect(
      looksLikePlaceholderStart("2026-04-29T08:00:00.000+08:00", "2026-04-29T10:00:00.000+08:00"),
    ).toBe(false);
  });
  it("returns false for SGT 11:00 with start === end", () => {
    expect(
      looksLikePlaceholderStart("2026-04-29T11:00:00.000+08:00", "2026-04-29T11:00:00.000+08:00"),
    ).toBe(false);
  });
  it("returns false for null end", () => {
    expect(looksLikePlaceholderStart("2025-07-18T08:00:00.000+08:00", null)).toBe(false);
  });
});

describe("placeholder end fallback (P1)", () => {
  describe("looksLikePlaceholderEnd", () => {
    it("returns true for end year ≥ 2099", () => {
      expect(
        looksLikePlaceholderEnd("2025-05-26T11:33:00.000+08:00", "3000-05-26T11:34:00.000+08:00"),
      ).toBe(true);
    });
    it("returns true for SGT-midnight start with span > 365 days", () => {
      expect(
        looksLikePlaceholderEnd("2025-04-02T00:00:00.000+08:00", "2030-04-02T00:00:00.000+08:00"),
      ).toBe(true);
    });
    it("returns true for tiny span (≤1 minute)", () => {
      expect(
        looksLikePlaceholderEnd("2025-05-26T11:33:00.000+08:00", "2025-05-26T11:34:00.000+08:00"),
      ).toBe(true);
    });
    it("returns false for genuine 2-hour workshop", () => {
      expect(
        looksLikePlaceholderEnd("2026-03-21T11:00:00.000+08:00", "2026-03-21T13:00:00.000+08:00"),
      ).toBe(false);
    });
    it("returns false for SGT-midnight start with span < 365 days", () => {
      // Multi-month exhibition (Jan–Jun) with no time — legitimately date-only
      expect(
        looksLikePlaceholderEnd("2026-01-01T00:00:00.000+08:00", "2026-06-03T00:00:00.000+08:00"),
      ).toBe(false);
    });
    it("returns false when end_time is null", () => {
      expect(looksLikePlaceholderEnd("2026-03-21T11:00:00.000+08:00", null)).toBe(false);
    });
  });

  it("nulls end_time on placeholder when P2 cannot parse 'When:' prose", async () => {
    // Year-3000 placeholder + 'Ongoing' prose (P2 cannot rescue) — P1 should null end_time
    const placeholderEvent = {
      name: "Permanent Long-Running Exhibition",
      startDate: "2025-04-02T00:00:00.000+08:00",
      endDate: "2030-04-02T00:00:00.000+08:00",
      description: "x",
      location: { "@type": "Place", name: "Gallery", address: {} },
      image: ["https://www.nationalgallery.sg/x.webp"],
    };
    const url = "https://www.nationalgallery.sg/sg/en/exhibitions/permanent.html";
    mockFetch.mockImplementation(async (u: string) => {
      if (u === SITEMAP_URL)
        return { ok: true, status: 200, url: u, text: async () => sitemapXml([url]) };
      return {
        ok: true,
        status: 200,
        url: u,
        text: async () => detailHtml(placeholderEvent, "Ongoing"),
      };
    });
    await scrapeNatGallery();
    const inserted = (upsertEvents as ReturnType<typeof vi.fn>).mock.calls[0][0];
    const e = inserted[0];
    expect(e.end_time).toBeNull();
    // start_time MUST stay at the original JSON-LD value — never rolled forward
    expect(e.start_time).toBe("2025-04-02T00:00:00.000+08:00");
  });

  it("nulls end_time for SGT-08:00 placeholder exhibitions when 'When:' prose is absent", async () => {
    // Tchang-Ju-Chi shape: start === end at 08:00 SGT, ~year-long span
    const exhibition = {
      name: "Tchang Ju Chi: Tireless Camel",
      startDate: "2025-07-18T08:00:00.000+08:00",
      endDate: "2026-06-21T08:00:00.000+08:00",
      description: "long-running exhibition",
      location: { "@type": "Place", name: "Gallery", address: {} },
      image: ["https://www.nationalgallery.sg/x.webp"],
    };
    const url = "https://www.nationalgallery.sg/sg/en/exhibitions/tchang-ju-chi.html";
    mockFetch.mockImplementation(async (u: string) => {
      if (u === SITEMAP_URL)
        return { ok: true, status: 200, url: u, text: async () => sitemapXml([url]) };
      // No "When:" block — only JSON-LD
      return { ok: true, status: 200, url: u, text: async () => detailHtml(exhibition) };
    });
    await scrapeNatGallery();
    const inserted = (upsertEvents as ReturnType<typeof vi.fn>).mock.calls[0][0];
    const e = inserted[0];
    expect(e.end_time).toBeNull();
    // start_time stays exactly as JSON-LD reported it
    expect(e.start_time).toBe("2025-07-18T08:00:00.000+08:00");
  });

  it("does not touch end_time for genuine workshops with concrete times", async () => {
    const workshop = {
      name: "Real Workshop",
      startDate: "2026-03-21T11:00:00.000+08:00",
      endDate: "2026-03-21T13:00:00.000+08:00",
      description: "x",
      location: { "@type": "Place", name: "Gallery", address: {} },
      image: ["https://www.nationalgallery.sg/x.webp"],
    };
    const url = "https://www.nationalgallery.sg/sg/en/workshops/real.html";
    mockFetch.mockImplementation(async (u: string) => {
      if (u === SITEMAP_URL)
        return { ok: true, status: 200, url: u, text: async () => sitemapXml([url]) };
      return { ok: true, status: 200, url: u, text: async () => detailHtml(workshop) };
    });
    await scrapeNatGallery();
    const inserted = (upsertEvents as ReturnType<typeof vi.fn>).mock.calls[0][0];
    const e = inserted[0];
    expect(e.start_time).toBe("2026-03-21T11:00:00.000+08:00");
    expect(e.end_time).toBe("2026-03-21T13:00:00.000+08:00");
  });
});

describe("Ticket Information block (price extraction)", () => {
  const galleryToddlers = {
    name: "GalleryToddlers!",
    startDate: "2026-05-02T10:30:00.000+08:00",
    endDate: "2026-05-02T12:10:00.000+08:00",
    description: "Toddler workshop.",
    location: { "@type": "Place", name: "City Hall Wing, Level 5", address: {} },
    image: ["https://www.nationalgallery.sg/x.webp"],
  };

  it("extracts a single dollar amount into price_min/price_max with SGD currency", async () => {
    const url = "https://www.nationalgallery.sg/sg/en/workshops/gallery-toddlers.html";
    mockFetch.mockImplementation(async (u: string) => {
      if (u === SITEMAP_URL)
        return { ok: true, status: 200, url: u, text: async () => sitemapXml([url]) };
      return {
        ok: true,
        status: 200,
        url: u,
        text: async () => detailHtml(galleryToddlers, undefined, "$15 (per adult-child pair)"),
      };
    });

    await scrapeNatGallery();
    const e = (upsertEvents as ReturnType<typeof vi.fn>).mock.calls[0][0][0];
    expect(e.price_min).toBe(15);
    expect(e.price_max).toBe(15);
    expect(e.currency).toBe("SGD");
    expect(e.is_free).toBe(false);
  });

  it("extracts a price range '$15 - $25' into price_min and price_max", async () => {
    const url = "https://www.nationalgallery.sg/sg/en/workshops/range.html";
    mockFetch.mockImplementation(async (u: string) => {
      if (u === SITEMAP_URL)
        return { ok: true, status: 200, url: u, text: async () => sitemapXml([url]) };
      return {
        ok: true,
        status: 200,
        url: u,
        text: async () => detailHtml(galleryToddlers, undefined, "$15 - $25"),
      };
    });

    await scrapeNatGallery();
    const e = (upsertEvents as ReturnType<typeof vi.fn>).mock.calls[0][0][0];
    expect(e.price_min).toBe(15);
    expect(e.price_max).toBe(25);
    expect(e.currency).toBe("SGD");
  });

  it("leaves price_min/price_max unset when no Ticket Information block exists", async () => {
    const url = "https://www.nationalgallery.sg/sg/en/workshops/no-ticket.html";
    mockFetch.mockImplementation(async (u: string) => {
      if (u === SITEMAP_URL)
        return { ok: true, status: 200, url: u, text: async () => sitemapXml([url]) };
      return {
        ok: true,
        status: 200,
        url: u,
        text: async () => detailHtml(galleryToddlers),
      };
    });

    await scrapeNatGallery();
    const e = (upsertEvents as ReturnType<typeof vi.fn>).mock.calls[0][0][0];
    expect(e.price_min ?? null).toBeNull();
    expect(e.price_max ?? null).toBeNull();
  });

  it("does NOT set is_free=false when Ticket Information says 'Free'", async () => {
    // 'Free' in ticket prose should be a positive signal — keep price unset
    // and let the existing is_free regex catch the keyword.
    const url = "https://www.nationalgallery.sg/sg/en/workshops/free-workshop.html";
    mockFetch.mockImplementation(async (u: string) => {
      if (u === SITEMAP_URL)
        return { ok: true, status: 200, url: u, text: async () => sitemapXml([url]) };
      return {
        ok: true,
        status: 200,
        url: u,
        text: async () =>
          detailHtml({ ...galleryToddlers, description: "Free admission." }, undefined, "Free"),
      };
    });

    await scrapeNatGallery();
    const e = (upsertEvents as ReturnType<typeof vi.fn>).mock.calls[0][0][0];
    expect(e.price_min ?? null).toBeNull();
    expect(e.is_free).toBe(true);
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

  it("never produces a slug ending in .html (regression: duplicate exhibitions)", () => {
    // Earlier version preserved the .html suffix, which then drifted into
    // (source, source_id) UNIQUE keys and created twin orphan records for
    // every exhibition (FRAMED, Fear No Power, When Art Meets Nature, etc.)
    // The current contract is: source_id slugs never carry the .html suffix.
    const candidates = [
      "https://www.nationalgallery.sg/sg/en/exhibitions/When-Art-Meets-Nature.html",
      "https://www.nationalgallery.sg/sg/en/festivals/UPPERCASE-NAME.HTML",
      "https://www.nationalgallery.sg/sg/en/exhibitions/something.html?utm=foo",
    ];
    for (const url of candidates) {
      expect(slugFromUrl(url).toLowerCase()).not.toMatch(/\.html$/);
    }
  });
});

describe("computeIsFree", () => {
  it("returns true when description matches /\\bfree\\b/ and no price extracted", () => {
    expect(computeIsFree("Talk", "Free admission for all.", null)).toBe(true);
  });

  it("returns true when title contains 'Complimentary' and no price", () => {
    expect(computeIsFree("Complimentary tour", null, null)).toBe(true);
  });

  it("returns false when no free keyword is present", () => {
    expect(computeIsFree("Workshop", "Join us for a hands-on session.", null)).toBe(false);
  });

  it("returns false when price_min > 0 even if 'free' keyword is present", () => {
    expect(computeIsFree("Workshop", "Free admission for members only.", 5)).toBe(false);
  });

  it("returns false when description contains a competing $N price", () => {
    expect(
      computeIsFree(
        "Dalam Southeast Asia: Figuring A Scene",
        "Free for Friends of the Gallery (members). $5 per non-member.",
        null,
      ),
    ).toBe(false);
  });

  it("returns false when description contains a competing S$N price", () => {
    expect(computeIsFree("Talk", "Free for citizens, S$10 otherwise.", null)).toBe(false);
  });

  it("returns true when only $0 appears alongside 'free'", () => {
    expect(computeIsFree("Talk", "Free admission ($0).", null)).toBe(true);
  });

  it("returns false when description has no free keyword (regression)", () => {
    expect(computeIsFree("Workshop", "Tickets at S$15 each.", null)).toBe(false);
  });

  // 2026-05-02 audit: 45 natgallery events had "Free admission" in the
  // ticket-block prose but not in title/description. The 3-arg form misses
  // them. The 4-arg form must include ticketProse in the haystack.
  it("returns true when ticketProse contains 'Free admission' even if title/desc don't", () => {
    expect(
      computeIsFree(
        "Curator Tour",
        "Join us for a guided walk.",
        null,
        "Ticket Information: Free admission, no booking required",
      ),
    ).toBe(true);
  });

  it("returns true when ticketProse contains 'Free, registration required'", () => {
    expect(
      computeIsFree("Workshop", "Hands-on session.", null, "Free, registration required"),
    ).toBe(true);
  });

  it("returns true when ticketProse contains 'foc' (Free of Charge)", () => {
    expect(computeIsFree("Talk", "Panel discussion.", null, "Admission: FOC")).toBe(true);
  });

  it("returns false when ticketProse mentions 'Free' but a competing price is also present", () => {
    expect(
      computeIsFree(
        "Workshop",
        "Limited seats.",
        null,
        "$15 per pax. Free for Friends of the Gallery.",
      ),
    ).toBe(false);
  });

  it("4-arg ticketProse is optional — 3-arg call still works", () => {
    expect(computeIsFree("Talk", "Free admission for all.", null)).toBe(true);
  });
});

describe("Ticket Information block (broader patterns)", () => {
  const baseEvent = {
    name: "Programme Fees Test",
    startDate: "2026-05-02T10:30:00.000+08:00",
    endDate: "2026-05-02T12:10:00.000+08:00",
    description: "Workshop.",
    location: { "@type": "Place", name: "City Hall Wing", address: {} },
    image: ["https://www.nationalgallery.sg/x.webp"],
  };

  function htmlWithBody(event: Record<string, unknown>, body: string): string {
    const ld = [
      { "@type": "Organization", name: "NGS" },
      { "@type": "Event", "@context": "https://schema.org", ...event },
    ];
    return `<html><head><script type="application/ld+json">${JSON.stringify(
      ld,
    )}</script></head><body>${body}</body></html>`;
  }

  it("extracts price from heading + paragraph layout", async () => {
    const url = "https://www.nationalgallery.sg/sg/en/workshops/heading.html";
    mockFetch.mockImplementation(async (u: string) => {
      if (u === SITEMAP_URL)
        return { ok: true, status: 200, url: u, text: async () => sitemapXml([url]) };
      return {
        ok: true,
        status: 200,
        url: u,
        text: async () =>
          htmlWithBody(
            baseEvent,
            `<div class="info"><h4>Ticket Information</h4><p>$20 per pax</p></div>`,
          ),
      };
    });

    await scrapeNatGallery();
    const e = (upsertEvents as ReturnType<typeof vi.fn>).mock.calls[0][0][0];
    expect(e.price_min).toBe(20);
    expect(e.price_max).toBe(20);
    expect(e.currency).toBe("SGD");
  });

  it("extracts price from <strong>Admission:</strong> bold inline label", async () => {
    const url = "https://www.nationalgallery.sg/sg/en/talks/admission.html";
    mockFetch.mockImplementation(async (u: string) => {
      if (u === SITEMAP_URL)
        return { ok: true, status: 200, url: u, text: async () => sitemapXml([url]) };
      return {
        ok: true,
        status: 200,
        url: u,
        text: async () =>
          htmlWithBody(baseEvent, `<div><strong>Admission:</strong> S$5 per adult<br></div>`),
      };
    });

    await scrapeNatGallery();
    const e = (upsertEvents as ReturnType<typeof vi.fn>).mock.calls[0][0][0];
    expect(e.price_min).toBe(5);
    expect(e.price_max).toBe(5);
  });

  it("extracts a Programme Fees range like 'S$7 - S$10'", async () => {
    const url = "https://www.nationalgallery.sg/sg/en/workshops/range-sg.html";
    mockFetch.mockImplementation(async (u: string) => {
      if (u === SITEMAP_URL)
        return { ok: true, status: 200, url: u, text: async () => sitemapXml([url]) };
      return {
        ok: true,
        status: 200,
        url: u,
        text: async () =>
          htmlWithBody(baseEvent, `<p><b>Programme Fees:</b> S$7 - S$10 per pax</p>`),
      };
    });

    await scrapeNatGallery();
    const e = (upsertEvents as ReturnType<typeof vi.fn>).mock.calls[0][0][0];
    expect(e.price_min).toBe(7);
    expect(e.price_max).toBe(10);
  });

  it("forces is_free=false when description has 'Free for members' but a competing price exists", async () => {
    const url = "https://www.nationalgallery.sg/sg/en/exhibitions/dalam.html";
    const ev = {
      ...baseEvent,
      name: "Dalam Southeast Asia: Figuring A Scene",
      description: "Free for Friends of the Gallery (members). S$5 per non-member.",
    };
    mockFetch.mockImplementation(async (u: string) => {
      if (u === SITEMAP_URL)
        return { ok: true, status: 200, url: u, text: async () => sitemapXml([url]) };
      return {
        ok: true,
        status: 200,
        url: u,
        text: async () => htmlWithBody(ev, `<p><b>Admission:</b> S$5 per non-member</p>`),
      };
    });

    await scrapeNatGallery();
    const e = (upsertEvents as ReturnType<typeof vi.fn>).mock.calls[0][0][0];
    expect(e.price_min).toBe(5);
    expect(e.is_free).toBe(false);
  });
});

describe("fetch failures are reported, never a quiet zero (digest 2026-10-13)", () => {
  // 2026-10-13 CI: "[natgallery] Could not fetch sitemap" → 0 found, 2.3s in.
  // fetchText returned null on a non-OK status and swallowed network errors,
  // so the digest could only say "ZERO events found" — not whether the
  // gallery refused us or the listing emptied, which need opposite fixes.
  beforeEach(async () => {
    const { resetFetchFailures } = await import("../../src/lib/fetch-failure-stats.js");
    resetFetchFailures();
  });

  it("throws and records the status when the sitemap is refused", async () => {
    mockFetch.mockImplementation(async (url: string) => ({
      ok: false,
      status: 403,
      url,
      text: async () => "Forbidden",
    }));
    await expect(scrapeNatGallery(noWait)).rejects.toThrow(/sitemap.*403/);
    const { drainFetchFailures } = await import("../../src/lib/fetch-failure-stats.js");
    expect(drainFetchFailures()).toEqual([
      expect.objectContaining({ source: "natgallery", url: SITEMAP_URL, status: 403 }),
    ]);
    expect(upsertEvents).not.toHaveBeenCalled();
  });

  it("throws and records the error when the sitemap request fails", async () => {
    mockFetch.mockImplementation(async () => {
      throw new Error("fetch failed");
    });
    await expect(scrapeNatGallery(noWait)).rejects.toThrow(/sitemap.*fetch failed/);
    const { drainFetchFailures } = await import("../../src/lib/fetch-failure-stats.js");
    expect(drainFetchFailures()).toEqual([
      expect.objectContaining({ source: "natgallery", url: SITEMAP_URL, error: "fetch failed" }),
    ]);
  });

  it("records a refused detail page and keeps the rest", async () => {
    const ok = "https://www.nationalgallery.sg/sg/en/workshops/art-alive.html";
    const refused = "https://www.nationalgallery.sg/sg/en/workshops/gone.html";
    mockFetch.mockImplementation(async (url: string) => {
      if (url === SITEMAP_URL)
        return { ok: true, status: 200, url, text: async () => sitemapXml([ok, refused]) };
      if (url === ok)
        return { ok: true, status: 200, url, text: async () => detailHtml(artAliveWorkshop) };
      return { ok: false, status: 503, url, text: async () => "" };
    });
    const result = await scrapeNatGallery(noWait);
    expect(result.found).toBe(1);
    const { drainFetchFailures } = await import("../../src/lib/fetch-failure-stats.js");
    expect(drainFetchFailures()).toEqual([
      expect.objectContaining({ source: "natgallery", url: refused, status: 503 }),
    ]);
  });
});

/**
 * 2026-12-24 (SGT): all 262 event pages failed, 1 timeout + 8 HTTP 503 + 253
 * HTTP 429. The run asked for every page within 37 s of being refused, wrote
 * nothing, and reported "0 events — may be a quiet day" while the digest called
 * the source's abandoned-row warning cleared.
 *
 * The 429 was not our pace: visitsg asked this site for one page 3.6 s before
 * the crawl began and got a 429 too, and 23 earlier runs read the same pages at
 * the same speed without one. So the fix is to wait and ask again, not only to
 * ask more slowly.
 */
describe("a site that refuses us (digest 2026-12-24)", () => {
  const pageUrl = (i: number) => `https://www.nationalgallery.sg/sg/en/talks/talk-${i}.html`;
  const pageUrls = (n: number) => Array.from({ length: n }, (_, i) => pageUrl(i));
  const future = {
    ...artAliveWorkshop,
    startDate: "2027-01-16T11:00:00.000+08:00",
    endDate: "2027-01-16T13:00:00.000+08:00",
  };

  /** Serves the sitemap; `page` answers the event pages. Returns the pages asked for. */
  function serve(
    urls: string[],
    page: (url: string, nth: number) => { status: number; retryAfter?: string },
  ): string[] {
    const asked: string[] = [];
    mockFetch.mockImplementation(async (url: string) => {
      if (url === SITEMAP_URL)
        return { ok: true, status: 200, url, text: async () => sitemapXml(urls) };
      asked.push(url);
      const { status, retryAfter } = page(url, asked.length);
      return {
        ok: status === 200,
        status,
        url,
        headers: new Headers(retryAfter ? { "retry-after": retryAfter } : {}),
        text: async () => (status === 200 ? detailHtml({ ...future, name: url }) : ""),
      };
    });
    return asked;
  }

  let warn: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    resetFetchFailures();
    resetStructureWarnings();
    warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  });

  // Not restoreAllMocks: that also drops the module mocks' return values.
  afterEach(() => {
    warn.mockRestore();
  });

  it("stops asking on the first 429, waits, and then reads every page", async () => {
    const askedBeforePause: number[] = [];
    let refusing = true;
    const asked = serve(pageUrls(40), () => ({ status: refusing ? 429 : 200 }));
    const result = await scrapeNatGallery({
      sleep: async () => {
        askedBeforePause.push(asked.length);
        refusing = false;
      },
    });

    expect(askedBeforePause).toEqual([5]); // one batch, not all 40
    expect(result.found).toBe(40);
    expect(drainFetchFailures()).toEqual([]);
  });

  it("gives up after its pauses: fails, names the cause, and asks for few pages", async () => {
    const asked = serve(pageUrls(262), () => ({ status: 429 }));

    await expect(scrapeNatGallery(noWait)).rejects.toThrow(
      /none of the 262 event pages.*HTTP 429 ×/s,
    );

    expect(pauses).toEqual([60_000, 120_000]);
    expect(asked.length).toBeLessThan(20);
    expect(upsertEvents).not.toHaveBeenCalled();
    // Every page is accounted for: the refused ones, and those we never asked for.
    const failures = drainFetchFailures();
    expect(failures.reduce((n, f) => n + (f.count ?? 0), 0)).toBe(262);
    expect(failures.find((f) => f.status === 429)).toBeDefined();
    expect(failures.find((f) => f.error?.includes("not requested"))).toBeDefined();
  });

  it("marks the abandoned-row check skipped, so its last warning is not called cleared", async () => {
    serve(pageUrls(10), () => ({ status: 429 }));
    await expect(scrapeNatGallery(noWait)).rejects.toThrow();
    expect(drainStructureWarnings()).toEqual([
      expect.objectContaining({ source: "natgallery", skippedCheck: "abandonedRows" }),
    ]);
  });

  it("retries a page that failed with a 5xx or a timeout, and reports nothing once it loads", async () => {
    const tries = new Map<string, number>();
    serve(pageUrls(12), (url) => {
      const n = (tries.get(url) ?? 0) + 1;
      tries.set(url, n);
      return { status: url === pageUrl(3) && n === 1 ? 503 : 200 };
    });
    const result = await scrapeNatGallery(noWait);
    expect(result.found).toBe(12);
    expect(pauses).toEqual([60_000]);
    expect(tries.get(pageUrl(4))).toBe(1); // only the failed page is asked for again
    expect(drainFetchFailures()).toEqual([]);
  });

  it("waits as long as Retry-After asks", async () => {
    let refusing = true;
    serve(pageUrls(3), () => ({ status: refusing ? 429 : 200, retryAfter: "90" }));
    const result = await scrapeNatGallery({
      sleep: async (ms) => {
        pauses.push(ms);
        refusing = false;
      },
    });
    expect(pauses).toEqual([90_000]);
    expect(result.found).toBe(3);
  });

  it("does not ask again when Retry-After is longer than it can wait", async () => {
    const asked = serve(pageUrls(30), () => ({ status: 429, retryAfter: "3600" }));
    await expect(scrapeNatGallery(noWait)).rejects.toThrow(/HTTP 429/);
    expect(pauses).toEqual([]);
    expect(asked).toHaveLength(5);
  });

  it("does not wait for a page that is gone", async () => {
    serve(pageUrls(2), (url) => ({ status: url === pageUrl(0) ? 404 : 200 }));
    expect((await scrapeNatGallery(noWait)).found).toBe(1);
    expect(pauses).toEqual([]);
  });

  it("logs what the refusal says about itself, so the next one can be traced", async () => {
    serve(pageUrls(3), () => ({ status: 429, retryAfter: "3600" }));
    await expect(scrapeNatGallery(noWait)).rejects.toThrow();
    const logged = warn.mock.calls.map((c) => c.join(" "));
    expect(
      logged.filter((l) => l.includes("HTTP 429") && l.includes("retry-after=3600")),
    ).toHaveLength(1);
  });

  it("fails when every page loaded and none held an event", async () => {
    mockFetch.mockImplementation(async (url: string) => ({
      ok: true,
      status: 200,
      url,
      text: async () => (url === SITEMAP_URL ? sitemapXml(pageUrls(3)) : "<html></html>"),
    }));
    await expect(scrapeNatGallery(noWait)).rejects.toThrow(/none of the 3 event pages/);
  });
});

// 223 of the 262 pages read on 2026-12-23 were for events that ended long ago.
describe("pages of ended events", () => {
  it("are not requested, and do not turn the abandoned-row check off", async () => {
    resetStructureWarnings();
    vi.mocked(loadEndedRowIds).mockResolvedValueOnce(new Set(["over"]));
    const live = "https://www.nationalgallery.sg/sg/en/talks/live.html";
    const over = "https://www.nationalgallery.sg/sg/en/talks/over.html";
    const asked: string[] = [];
    mockFetch.mockImplementation(async (url: string) => {
      asked.push(url);
      return {
        ok: true,
        status: 200,
        url,
        text: async () =>
          url === SITEMAP_URL ? sitemapXml([over, live]) : detailHtml(artAliveWorkshop),
      };
    });
    expect((await scrapeNatGallery(noWait)).found).toBe(1);
    expect(asked).toEqual([SITEMAP_URL, live]);
    expect(drainStructureWarnings().filter((w) => w.skippedCheck)).toEqual([]);
  });

  // A long-running exhibition is stored with no end_time (the page says
  // "Ongoing"). Its start is long past, and it is still on.
  it("are only those with a known end", async () => {
    mockFetch.mockImplementation(async (url: string) => ({
      ok: true,
      status: 200,
      url,
      text: async () =>
        url === SITEMAP_URL
          ? sitemapXml(["https://www.nationalgallery.sg/sg/en/talks/a.html"])
          : detailHtml(artAliveWorkshop),
    }));
    await scrapeNatGallery(noWait);
    expect(loadEndedRowIds).toHaveBeenCalledWith("natgallery", { knownEndOnly: true });
  });
});

// POP! Quiz, 2026-12-24: the workshop page has the hour and the $10 fee, the
// Light to Night page only the dates. Dedup merges rows of one source only when
// they start at the same minute, so both would have been on the site.
describe("a festival programme that also has a page of its own", () => {
  const workshop = "https://www.nationalgallery.sg/sg/en/workshops/POP-Quiz.html";
  const programmes =
    "https://www.nationalgallery.sg/sg/en/festivals/light-to-night-singapore-2027/programmes";
  const dated = {
    ...artAliveWorkshop,
    name: "POP! Quiz",
    startDate: "2027-01-15T00:00:00.000+08:00",
    endDate: "2027-01-22T23:59:00.000+08:00",
  };
  const timed = { ...dated, startDate: "2027-01-15T20:30:00.000+08:00" };

  async function idsOf(pages: Record<string, object>): Promise<string[]> {
    mockFetch.mockImplementation(async (url: string) => ({
      ok: true,
      status: 200,
      url,
      text: async () =>
        url === SITEMAP_URL ? sitemapXml(Object.keys(pages)) : detailHtml({ ...pages[url] }),
    }));
    await scrapeNatGallery(noWait);
    const rows = vi.mocked(upsertEvents).mock.calls[0][0] as Array<{ source_id: string }>;
    return rows.map((r) => r.source_id);
  }

  it("is written once, from its own page", async () => {
    expect(await idsOf({ [`${programmes}/pop-quiz.html`]: dated, [workshop]: timed })).toEqual([
      "POP-Quiz",
    ]);
  });

  it("is kept when the other page is for another day or another title", async () => {
    const otherDay = { ...timed, startDate: "2027-02-15T20:30:00.000+08:00" };
    expect(
      await idsOf({
        [`${programmes}/pop-quiz.html`]: dated,
        [`${programmes}/social-house.html`]: { ...dated, name: "Social House" },
        [workshop]: otherDay,
      }),
    ).toEqual(["pop-quiz", "social-house", "POP-Quiz"]);
  });
});
