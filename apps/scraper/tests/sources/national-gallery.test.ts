import { describe, it, onTestFinished, expect, vi, beforeEach, afterEach } from "vitest";

vi.mock("../../src/lib/store/supabase.js", () => ({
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
vi.mock("../../src/lib/store/upsert.js", () => ({
  upsertEvents: vi.fn().mockResolvedValue({ created: 0, updated: 0 }),
  upsertOccurrences: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("../../src/lib/store/ended-rows.js", () => ({
  loadEndedRowIds: vi.fn().mockResolvedValue(new Set()),
}));

const mockFetch = vi.fn();
vi.stubGlobal("fetch", mockFetch);

import { upsertEvents } from "../../src/lib/store/upsert.js";
import { loadEndedRowIds } from "../../src/lib/store/ended-rows.js";
import {
  drainFetchFailures,
  resetFetchFailures,
} from "../../src/lib/health/fetch-failure-stats.js";
import {
  drainStructureWarnings,
  resetStructureWarnings,
} from "../../src/lib/health/structure-warnings.js";
import { readProgrammeSessions } from "../../src/lib/handlers/natgallery-when.js";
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

  // The Mandarin tour is the first of a Saturday, and there is none on a Thursday.
  it.each([
    ["a Thursday", "2026-12-24", "15:30"],
    ["a Saturday", "2026-12-26", "14:30"],
  ])("lifts 'When:' prose into raw_date_text and start_time, on %s", async (_, day, first) => {
    vi.useFakeTimers({ toFake: ["Date"] });
    onTestFinished(() => void vi.useRealTimers());
    vi.setSystemTime(new Date(`${day}T03:00:00+08:00`));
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
    // start_time advanced from placeholder midnight to the first occurrence
    expect(e.start_time).toMatch(new RegExp(`^${day}T${first}(:00)?\\+08:00$`));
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
  it("returns true for a run with 23:59 on both ends (#774)", () => {
    expect(
      looksLikePlaceholderStart("2026-06-27T23:59:00.000+08:00", "2027-03-13T23:59:00.000+08:00"),
    ).toBe(true);
  });
  it.each([
    ["08:00 to 08:00 the next day", "2026-04-29T08:00", "2026-04-30T08:00"],
    ["08:30 on both ends of a run", "2026-04-29T08:30", "2026-06-29T08:30"],
    ["a night from 23:00 to 23:59", "2026-04-29T23:00", "2026-04-29T23:59"],
    ["23:59 to 23:59 the next day", "2026-04-29T23:59", "2026-04-30T23:59"],
    ["a run from 23:59 with an end of its own", "2026-04-29T23:59", "2026-06-29T18:00"],
  ])("returns false for %s", (_name, start, end) => {
    expect(looksLikePlaceholderStart(`${start}:00.000+08:00`, `${end}:00.000+08:00`)).toBe(false);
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

/** Scrape one page: a JSON-LD event with these dates and, below it, this "When:" line. */
async function scrapeOne(startDate: string, endDate: string, when: string) {
  const url = "https://www.nationalgallery.sg/sg/en/exhibitions/long-run.html";
  const html = detailHtml({ name: "Long run", startDate, endDate }, when);
  mockFetch.mockImplementation(async (u: string) => ({
    ok: true,
    status: 200,
    url: u,
    text: async () => (u === SITEMAP_URL ? sitemapXml([url]) : html),
  }));
  await scrapeNatGallery();
  return (upsertEvents as ReturnType<typeof vi.fn>).mock.calls[0][0][0];
}

describe('a placeholder-shaped end that the "When:" line states (#429)', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  // The first three are the pages of 2026-12-23, wording and spacing as served.
  it.each([
    ["SINGAPORAMA", "2026-01-09T00:00", "2027-03-14T23:59", "9 Jan –  14 Mar 2027"],
    ["Lai Foong Moi", "2026-08-14T00:00", "2027-10-03T23:59", "14 Aug 2026 – 3 Oct 2027 "],
    [
      "Tchang Ju Chi, 08:00 to 08:00",
      "2025-07-18T08:00",
      "2026-06-21T08:00",
      "18 Jul- 21 Jun 2026<br />18 Jul 2025 – 21 Jun 2026",
    ],
    ["an end at SGT midnight", "2026-08-14T00:00", "2027-10-03T00:00", "14 Aug 2026 – 3 Oct 2027"],
    ["a worded range", "2026-08-14T00:00", "2027-10-03T23:59", "Now till 3 October 2027"],
    [
      "weekdays behind the dates",
      "2026-01-09T00:00",
      "2027-03-14T23:59",
      "9 January 2026, Friday – 14 March 2027, Sunday",
    ],
    [
      "a weekday between the date and the dash",
      "2026-01-09T00:00",
      "2027-03-14T23:59",
      "9 Jan Fri – 14 Mar 2027 Sun",
    ],
  ])("keeps the end: %s", async (_name, start, end, when) => {
    const startDate = `${start}:00.000+08:00`;
    const endDate = `${end}:00.000+08:00`;

    const e = await scrapeOne(startDate, endDate, when);

    expect(e.end_time).toBe(endDate);
    expect(e.start_time).toBe(startDate);
    expect(e.raw_date_text).toBe(startDate);
  });

  it.each([
    ["Ongoing", "2025-06-01T00:00", "2028-06-01T00:00", "Ongoing"],
    ["another end date", "2025-01-25T00:00", "2030-12-30T16:30", "1 Apr – 23 Aug 2026, 10am – 7pm"],
    [
      "a year-3000 end, even stated",
      "2025-05-26T00:00",
      "3000-05-26T00:00",
      "26 May 2025 – 26 May 3000",
    ],
    [
      "an end that is the start, even stated",
      "2026-07-11T20:00",
      "2026-07-11T20:00",
      "10 – 11 Jul 2026",
    ],
    ["a range with no year", "2026-08-14T00:00", "2027-10-03T23:59", "14 Aug – 3 Oct"],
    ["a lone date, which closes no range", "2025-01-01T00:00", "2026-12-11T23:59", "11 Dec 2026"],
    [
      "a lone date after its weekday and a dash",
      "2025-12-01T00:00",
      "2027-03-14T23:59",
      "Sunday – 14 Mar 2027, 2pm",
    ],
    [
      "the same on the second line",
      "2025-12-01T00:00",
      "2027-03-14T23:59",
      "Artist talk<br />Sunday – 14 Mar 2027, 2pm",
    ],
  ])("still clears the end: %s", async (_name, start, end, when) => {
    const e = await scrapeOne(`${start}:00.000+08:00`, `${end}:00.000+08:00`, when);
    expect(e.end_time).toBeNull();
  });

  it("stops a tour's sessions at the stated end instead of one year out", async () => {
    // 03:00 SGT Sat 21 Feb 2026.
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-02-20T19:00:00.000Z"));

    const e = await scrapeOne(
      "2025-01-10T00:00:00.000+08:00",
      "2026-03-01T23:59:00.000+08:00",
      "10 Jan 2025 – 1 Mar 2026<br />Fri-Sun 3.30pm",
    );

    const dates = (e._pendingOccurrences as { date: string }[]).map((o) => o.date);
    expect(dates).toEqual(["2026-02-21", "2026-02-22", "2026-02-27", "2026-02-28", "2026-03-01"]);
  });

  // The JSON-LD run is longer than the period whose hours the text ends with (#662).
  it("gives the hours of a period to the shows of that period only", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-23T03:00:00+08:00"));

    const e = await scrapeOne(
      "2026-10-01T00:00:00.000+08:00",
      "2027-02-28T23:59:00.000+08:00",
      "Every Sat 8pm - 9pm From 27 Nov 2026 - 3 Jan 2027: 9.05pm - 9.20pm",
    );

    const sessions = (e._pendingOccurrences as { date: string; start_time: string }[]).map(
      (o) => `${o.date} ${o.start_time}`,
    );
    expect(sessions).toEqual([
      ...["2026-11-28 21:05", "2026-12-05 21:05", "2026-12-12 21:05"],
      ...["2026-12-19 21:05", "2026-12-26 21:05", "2027-01-02 21:05"],
    ]);
  });

  // "Building Highlights" and its siblings write a line per language (#336).
  it("writes the tours of every line, two on a day that has two", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-02-20T19:00:00.000Z"));

    const e = await scrapeOne(
      "2025-01-10T00:00:00.000+08:00",
      "2026-03-01T23:59:00.000+08:00",
      "10 Jan 2025 – 1 Mar 2026<br />English: Fri-Sun 3.30pm<br />Mandarin: Sat 1.30pm",
    );

    const sessions = (e._pendingOccurrences as { date: string; start_time: string }[]).map(
      (o) => `${o.date} ${o.start_time}`,
    );
    expect(sessions).toEqual([
      "2026-02-21 13:30",
      "2026-02-21 15:30",
      "2026-02-22 15:30",
      "2026-02-27 15:30",
      "2026-02-28 13:30",
      "2026-02-28 15:30",
      "2026-03-01 15:30",
    ]);
    expect(e.start_time).toBe("2026-02-21T13:30+08:00");
  });
});

describe("the sessions of a weekly tour (#435, #508)", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  /** The 03:00 SGT scrape of `day`. */
  function scrapeOn(day: string) {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(`${day}T03:00:00+08:00`));
  }
  const sessions = (e: { _pendingOccurrences?: { date: string }[] }) =>
    e._pendingOccurrences?.map((o) => o.date);
  const at = (day: string, time = "00:00") => `${day}T${time}:00.000+08:00`;

  it.each([
    ["an end the page states", at("2027-06-27"), "6 Mar – 27 Jun 2027<br />Sat-Sun 3.30pm"],
    ["a year-3000 end", at("3000-06-27"), "From 6 Mar 2027<br />Sat-Sun 3.30pm"],
  ])("start no earlier than the tour does: %s", async (_name, end, when) => {
    scrapeOn("2026-12-23");
    const e = await scrapeOne(at("2027-03-06"), end, when);

    expect(sessions(e)?.slice(0, 3)).toEqual(["2027-03-06", "2027-03-07", "2027-03-13"]);
    expect(e.start_time).toBe("2027-03-06T15:30+08:00");
  });

  it("go on from today when the tour has run for more than a year", async () => {
    scrapeOn("2026-12-23");
    const e = await scrapeOne(
      at("2025-01-04"),
      at("2027-06-27"),
      "Sat, 4 Jan 2025 – Sun, 27 Jun 2027<br />Sat-Sun 3.30pm",
    );

    expect(
      sessions(e)
        ?.filter((d) => d >= "2026-12-23")
        .slice(0, 2),
    ).toEqual(["2026-12-26", "2026-12-27"]);
  });

  // Monday 30 March 2026: the run ends on Thursday, and no weekend is left in it.
  it("leave a tour over once the last one is past, days before the run ends", async () => {
    scrapeOn("2026-03-30");
    const e = await scrapeOne(
      at("2025-01-10"),
      at("2026-04-02", "23:59"),
      "10 Jan 2025 – 2 Apr 2026<br />Sat-Sun 3.30pm",
    );

    expect(e.is_recurring).toBe(true);
    expect(sessions(e)).toEqual(["2026-03-29"]);
    expect(e.start_time).toBe("2026-03-29T15:30+08:00");
  });

  it("are read from a run stamped 08:00 on both ends", async () => {
    scrapeOn("2026-02-21");
    const e = await scrapeOne(
      at("2026-01-10", "08:00"),
      at("2026-03-01", "08:00"),
      "10 Jan – 1 Mar 2026<br />Sat-Sun 3.30pm",
    );

    expect(sessions(e)).toEqual(["2026-02-21", "2026-02-22", "2026-02-28", "2026-03-01"]);
    expect(e.start_time).toBe("2026-02-21T15:30+08:00");
  });

  // An exhibition carries the same 08:00 stamps, and its line gives opening hours.
  it.each([
    "10 Jan – 1 Mar 2027<br />10am – 7pm (Fri: 10am – 9pm)",
    "10 Jan – 1 Mar 2027<br />Daily 10am – 7pm, Fri 10am – 9pm",
    "10 Jan – 1 Mar 2027<br />Mon–Thu: 10am – 7pm<br />Fri–Sun: 10am – 9pm",
    "10 Jan – 1 Mar 2027<br />Fri: 10am – 12am",
  ])("are not made from the opening hours of an exhibition: %s", async (when) => {
    scrapeOn("2027-01-20");
    const [start, end] = [at("2027-01-10", "08:00"), at("2027-03-01", "08:00")];
    const e = await scrapeOne(start, end, when);

    expect(sessions(e)).toBeUndefined();
    expect(e.start_time).toBe(start);
    expect(e.end_time).toBe(end);
  });
});

describe("a run stamped 23:59 on both ends (#774)", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-24T03:00:00+08:00"));
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  // The first two are the stored rows of 2026-12-24. No page text of theirs is at hand.
  it.each([
    ["nine months", "2026-06-27T23:59:00.000+08:00", "2027-03-13T23:59:00.000+08:00", "Ongoing"],
    ["three years", "2025-01-17T23:59:59.000+08:00", "2027-12-31T23:59:59.000+08:00", "Ongoing"],
    [
      "opening hours",
      "2026-11-01T23:59:00.000+08:00",
      "2027-03-01T23:59:00.000+08:00",
      "1 Nov 2026 – 1 Mar 2027<br />Daily 10am – 7pm, Fri 10am – 9pm",
    ],
  ])("starts at midnight, which is no time, and keeps its end: %s", async (_, start, end, when) => {
    const e = await scrapeOne(start, end, when);

    expect(e.start_time).toBe(`${start.slice(0, 10)}T00:00:00+08:00`);
    expect(e.end_time).toBe(end);
    expect(e.is_recurring).toBeUndefined();
  });

  it("starts at midnight when its end is a filler too, which is cleared", async () => {
    const [start, end] = ["2026-06-27T23:59:00.000+08:00", "3000-06-27T23:59:00.000+08:00"];
    const e = await scrapeOne(start, end, "Ongoing");
    expect([e.start_time, e.end_time]).toEqual(["2026-06-27T00:00:00+08:00", null]);
  });

  it("takes the sessions its When line names", async () => {
    const e = await scrapeOne(
      "2026-06-27T23:59:00.000+08:00",
      "2027-01-10T23:59:00.000+08:00",
      "27 Jun 2026 – 10 Jan 2027<br />Sat 2pm – 4pm",
    );

    const sessions = e._pendingOccurrences as { date: string; start_time: string }[];
    expect(sessions.map((o) => `${o.date} ${o.start_time}`)).toEqual([
      "2026-12-26 14:00",
      "2027-01-02 14:00",
      "2027-01-09 14:00",
    ]);
  });

  it("leaves a night that really starts at 11pm as it is", async () => {
    const [start, end] = ["2026-12-31T23:00:00.000+08:00", "2026-12-31T23:59:00.000+08:00"];
    const e = await scrapeOne(start, end, "31 Dec 2026, 11pm");
    expect([e.start_time, e.end_time]).toEqual([start, end]);
  });
});

describe("a start and an end on the same 08:00 stamp", () => {
  // There is no run to keep, so the schedule is all the page gives.
  it("takes a weekend of long days from the When line", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2027-01-20T03:00:00+08:00"));
    const stamp = "2027-01-10T08:00:00.000+08:00";
    const e = await scrapeOne(stamp, stamp, "Sat–Sun: 10am – 5pm");
    vi.useRealTimers();

    expect(e.is_recurring).toBe(true);
    expect(e.start_time).toBe("2027-01-23T10:00+08:00");
  });
});

/**
 * The page of a festival programme, markup as served on 2026-12-25: a label in one <div>,
 * its value in the next, and a JSON-LD that has the days alone.
 */
function programmeHtml([first, last]: [string, string], when: string, time: string): string {
  const entry = (label: string, value: string) => `<li>
    <icon class="icon-ngs icon-clock text-charcoal-grey"></icon>
    <div class="flex gap-10 w-full">
      <div><span><b>${label}:</b></span></div>
      <div class="w-full">
        ${value}
      </div>
    </div>
  </li>`;
  const event = {
    name: "A programme",
    startDate: `${first}T00:00:00.000+08:00`,
    endDate: `${last}T23:59:00.000+08:00`,
  };
  const where = entry("Where", '<p class="m-b-0">Level B1, Padang Atrium</p>');
  return detailHtml(event).replace(
    "<body>",
    `<body><ul class="page-info-list">${entry("When", when)}${entry("Time", time)}${where}</ul>`,
  );
}

describe("a page that gives the days and the hours of a programme apart (#864)", () => {
  const url =
    "https://www.nationalgallery.sg/sg/en/festivals/light-to-night-singapore-2027/programmes/a.html";
  interface Row {
    start_time: string;
    end_time: string | null;
    is_recurring?: boolean;
    recurrence_pattern?: string;
    _pendingOccurrences?: { date: string; start_time: string; end_time: string | null }[];
  }

  const scrape = (days: [string, string], when: string, time: string) =>
    scrapePage(programmeHtml(days, when, time));

  async function scrapePage(html: string): Promise<Row> {
    mockFetch.mockImplementation(async (u: string) => ({
      ok: true,
      status: 200,
      url: u,
      text: async () => (u === SITEMAP_URL ? sitemapXml([url]) : html),
    }));
    await scrapeNatGallery();
    return vi.mocked(upsertEvents).mock.calls[0][0][0] as unknown as Row;
  }
  const sessionsOf = (row: Row) =>
    row._pendingOccurrences?.map((s) => `${s.date} ${s.start_time}-${s.end_time ?? ""}`);
  const instant = (iso: string | null) => iso && new Date(iso).toISOString();
  // This file's database mock fails the abandoned-row check, which warns too.
  const unread = () => drainStructureWarnings().filter((w) => w.selector === "programme hours");

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-26T03:00:00+08:00"));
    resetStructureWarnings();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  // Wording as served. The first day in the row is that of the first show, its end that of the last.
  it.each<[string, [string, string], string, string, string[]]>([
    [
      "days of one month",
      ["2027-01-16", "2027-01-30"],
      "16, 23, 30 Jan 2027",
      "8–9pm",
      ["2027-01-16 20:00-21:00", "2027-01-23 20:00-21:00", "2027-01-30 20:00-21:00"],
    ],
    [
      "days in a row",
      ["2027-01-30", "2027-01-31"],
      "30–31 Jan 2027",
      "8.30–9.30pm",
      ["2027-01-30 20:30-21:30", "2027-01-31 20:30-21:30"],
    ],
    [
      "two weekends",
      ["2027-01-15", "2027-01-24"],
      "15–17 Jan, 22–24 Jan 2027",
      "6–10pm",
      [15, 16, 17, 22, 23, 24].map((day) => `2027-01-${day} 18:00-22:00`),
    ],
    [
      "an hour of its own for each day",
      ["2027-01-15", "2027-01-30"],
      "15, 30 Jan 2027",
      "15 Jan, 7.30–8pm | 30 Jan, 5.30–6pm",
      ["2027-01-15 19:30-20:00", "2027-01-30 17:30-18:00"],
    ],
    [
      "a performer in front of each day",
      ["2027-01-29", "2027-01-31"],
      "29–31 Jan 2027",
      "Patricia Mok: 29 Jan, 8–8.30pm | Dick Lee: 30 Jan, 7–7.30pm | Najip Ali: 30 Jan, 8–8.30pm | Kumar: 31 Jan, 8–8.30pm",
      [
        "2027-01-29 20:00-20:30",
        "2027-01-30 19:00-19:30",
        "2027-01-30 20:00-20:30",
        "2027-01-31 20:00-20:30",
      ],
    ],
    [
      "two sessions on one day",
      ["2027-01-31", "2027-01-31"],
      "31 Jan 2027",
      "10.30am – 12pm | 12.30–2pm",
      ["2027-01-31 10:30-12:00", "2027-01-31 12:30-14:00"],
    ],
    [
      "days across the new year, and two hours joined by a word",
      ["2026-12-31", "2027-01-02"],
      "31 Dec – 2 Jan 2027",
      "5pm and 11.30–12.30pm",
      ["2026-12-31", "2027-01-01", "2027-01-02"].flatMap((day) => [
        `${day} 11:30-12:30`,
        `${day} 17:00-`,
      ]),
    ],
  ])("has a session for every day and hour: %s", async (_name, days, when, time, sessions) => {
    const row = await scrape(days, when, time);

    expect(sessionsOf(row)).toEqual(sessions);
    expect(row.is_recurring).toBe(true);
    const [day, clock] = sessions[0].split(" ");
    expect(instant(row.start_time)).toBe(instant(`${day}T${clock.slice(0, 5)}:00+08:00`));
    expect(unread()).toEqual([]);
  });

  it("ends with its last session", async () => {
    const days: [string, string] = ["2027-01-16", "2027-01-30"];
    const row = await scrape(days, "16, 23, 30 Jan 2027", "8–9pm");
    expect(instant(row.end_time)).toBe(instant("2027-01-30T21:00:00+08:00"));
  });

  it("is a plain event with its hours when it has one session", async () => {
    const row = await scrape(["2027-01-16", "2027-01-16"], "16 Jan 2027", "8–8.30pm");

    expect(row.is_recurring).toBe(false);
    expect(instant(row.start_time)).toBe(instant("2027-01-16T20:00:00+08:00"));
    expect(instant(row.end_time)).toBe(instant("2027-01-16T20:30:00+08:00"));
  });

  // POP! Quiz, on the third day of its run. Its own page writes "15 & 22 Jan 2027, 8.30–10pm".
  it("gives its sessions to the page of its own that is written in its place", async () => {
    vi.setSystemTime(new Date("2027-01-17T03:00:00+08:00"));
    const own = "https://www.nationalgallery.sg/sg/en/workshops/POP-Quiz.html";
    const pages: Record<string, string> = {
      [SITEMAP_URL]: sitemapXml([own, url]),
      [url]: programmeHtml(["2027-01-15", "2027-01-22"], "15, 22 Jan 2027", "8.30–10pm"),
      [own]: detailHtml(
        {
          name: "A programme",
          startDate: "2027-01-15T20:30:00.000+08:00",
          endDate: "2027-01-22T22:00:00.000+08:00",
        },
        "15 &amp; 22 Jan 2027, 8.30–10pm",
      ),
    };
    mockFetch.mockImplementation(async (u: string) => ({
      ok: true,
      status: 200,
      url: u,
      text: async () => pages[u],
    }));
    await scrapeNatGallery();

    const rows = vi.mocked(upsertEvents).mock.calls[0][0] as unknown as (Row & {
      source_id: string;
    })[];
    expect(rows.map((row) => row.source_id)).toEqual(["POP-Quiz"]);
    expect(rows[0].is_recurring).toBe(true);
    expect(sessionsOf(rows[0])).toEqual(["2027-01-15 20:30-22:00", "2027-01-22 20:30-22:00"]);
  });

  describe("with opening hours", () => {
    const [MON_THU, FRI_SUN] = ["10:00-19:00", "10:00-23:00"];
    const WEEK = "Mon–Thu, 10am – 7pm | Fri–Sun, 10am – 11pm";

    // 15 January 2027 is a Friday, 1 February a Monday.
    it.each<[string, string, string, number, Record<string, string | undefined>]>([
      [
        "two in a week, and only on the days that the page names",
        "15–31 Jan 2027",
        WEEK,
        17,
        {
          "2027-01-15": FRI_SUN,
          "2027-01-18": MON_THU,
          "2027-01-21": MON_THU,
          "2027-01-31": FRI_SUN,
          "2027-02-01": undefined,
        },
      ],
      [
        "others from a day on",
        "15 Jan – 4 Apr 2027",
        "Fri–Sun, 10am – 11pm | Mon–Thu, 10am – 7pm | From 1 Feb: Mon–Sun, 10am – 7pm",
        80,
        {
          "2027-01-15": FRI_SUN,
          "2027-01-31": FRI_SUN,
          "2027-02-05": MON_THU,
          "2027-04-04": MON_THU,
        },
      ],
      [
        "until midnight, outdoors",
        "15 Jan – 4 Apr 2027",
        "Mon–Sun, 10am–midnight (outdoor) | 1 Feb onwards: Mon–Sun, 10am – 7pm",
        80,
        { "2027-01-18": "10:00-00:00", "2027-02-01": MON_THU },
      ],
      [
        "at a second place for a part of the run",
        "15 Jan – 4 Apr 2027; Funan: 15 Jan – 28 Feb 2027",
        WEEK,
        80,
        { "2027-03-05": FRI_SUN, "2027-03-08": MON_THU },
      ],
    ])("reads them: %s", (_name, when, time, count, hours) => {
      const sessions = readProgrammeSessions({ when, time });

      const byDay = new Map(sessions?.map((s) => [s.date, `${s.start_time}-${s.end_time}`]));
      expect(sessions).toHaveLength(count);
      expect(Object.fromEntries(Object.keys(hours).map((day) => [day, byDay.get(day)]))).toEqual(
        hours,
      );
    });

    // As for every other exhibition (#435): as a session a day it would be 80 cards.
    it("is one row, from the first opening to the last closing, when it is open every day", async () => {
      const row = await scrape(["2027-01-15", "2027-04-04"], "15 Jan – 4 Apr 2027", WEEK);

      expect(sessionsOf(row)).toBeUndefined();
      expect(row.is_recurring).toBeUndefined();
      expect(instant(row.start_time)).toBe(instant("2027-01-15T10:00:00+08:00"));
      expect(instant(row.end_time)).toBe(instant("2027-04-04T23:00:00+08:00"));
      expect(unread()).toEqual([]);
    });

    it("closes after midnight of its last day", async () => {
      const days: [string, string] = ["2027-01-15", "2027-01-31"];
      const row = await scrape(days, "15–31 Jan 2027", "Mon–Sun, 10am–midnight");
      expect(instant(row.end_time)).toBe(instant("2027-02-01T00:00:00+08:00"));
    });

    // As one row it would read as open on the days between, too.
    it("has a session for each day when it is not open every day", async () => {
      const days: [string, string] = ["2027-01-15", "2027-01-24"];
      const row = await scrape(days, "15–24 Jan 2027", "Fri–Sun, 10am – 11pm");

      const open = [15, 16, 17, 22, 23, 24].map((day) => `2027-01-${day} 10:00-23:00`);
      expect(sessionsOf(row)).toEqual(open);
      expect(row.is_recurring).toBe(true);
    });
  });

  // The site prints a pattern with a time on every card, and a run can have several times.
  it("states no pattern of its own", async () => {
    const row = await scrape(["2027-01-15", "2027-01-30"], "15, 30 Jan 2027", "8–9pm");
    expect(row.recurrence_pattern).toBeUndefined();
  });

  it.each([
    ["no hour", "15 Jan – 4 Apr 2027", "Various timings"],
    ["an hour beside words", "15 Jan – 4 Apr 2027", "8pm till late"],
    ["a day without an hour", "15, 30 Jan 2027", "15 Jan, 7.30–8pm"],
    ["a day outside the run", "15, 30 Jan 2027", "15 Jan, 7.30–8pm | 29 Jan, 5.30–6pm"],
    ["a weekday that the run does not have", "16 Jan 2027", "Sun, 8–9pm"],
    ["one weekday twice", "15–31 Jan 2027", "Mon–Sun, 10am – 7pm | Fri, 10am – 11pm"],
    ["days that go backwards", "30, 16 Jan 2027", "8–9pm"],
    ["a day the calendar does not have", "30–31 Feb 2027", "8–9pm"],
    ["no year", "15, 30 Jan", "8–9pm"],
    ["a clock without am or pm", "15, 30 Jan 2027", "8"],
    ["a second place that is open for longer", "15–31 Jan 2027; Funan: 1–28 Feb 2027", "8–9pm"],
  ])("stays as it was, and is named under Watch, when it says %s", async (_name, when, time) => {
    const row = await scrape(["2027-01-15", "2027-04-04"], when, time);

    expect(row.start_time).toBe("2027-01-15T00:00:00.000+08:00");
    expect(row.end_time).toBe("2027-04-04T23:59:00.000+08:00");
    expect(row.is_recurring).toBeUndefined();
    expect(sessionsOf(row)).toBeUndefined();
    expect(unread()).toMatchObject([
      { source: "natgallery", kind: "unwritten", url, sample: `${when} | ${time}` },
    ]);
  });

  // Without the two texts all programmes read as open day and night, and nothing says so.
  it.each([
    ["another tag", (html: string) => html.replaceAll(/<b>(\w+:)<\/b>/g, "<strong>$1</strong>")],
    ["another label", (html: string) => html.replace("Time:", "Hours:")],
    ["no such list", (html: string) => html.replace(/<ul class="page-info-list">.*?<\/ul>/s, "")],
  ])("is named when its page has %s for the hours", async (_name, change) => {
    const html = change(
      programmeHtml(["2027-01-16", "2027-01-30"], "16, 23, 30 Jan 2027", "8–9pm"),
    );
    const row = await scrapePage(html);

    expect(row.start_time).toBe("2027-01-16T00:00:00.000+08:00");
    expect(unread()).toMatchObject([{ source: "natgallery", url }]);
  });

  it("stays as it was, without a word, when it is there all day", async () => {
    const row = await scrape(["2027-01-15", "2027-04-04"], "15 Jan – 4 Apr 2027", "All day");
    expect(sessionsOf(row)).toBeUndefined();
    expect(row.start_time).toBe("2027-01-15T00:00:00.000+08:00");
    expect(unread()).toEqual([]);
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
    const { resetFetchFailures } = await import("../../src/lib/health/fetch-failure-stats.js");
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
    const { drainFetchFailures } = await import("../../src/lib/health/fetch-failure-stats.js");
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
    const { drainFetchFailures } = await import("../../src/lib/health/fetch-failure-stats.js");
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
    const { drainFetchFailures } = await import("../../src/lib/health/fetch-failure-stats.js");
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
    expect(vi.mocked(upsertEvents).mock.calls.flatMap(([rows]) => rows)).toEqual([]);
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

  // Each page is an event. One of 40 is under the share that reads as a block, so
  // without `fewEscalate` it would be filed under Watch, out of the subject line.
  it("escalates a single page it could not read, however many it read", async () => {
    serve(pageUrls(40), (url) => ({ status: url === pageUrl(7) ? 503 : 200 }));
    expect((await scrapeNatGallery(noWait)).found).toBe(39);
    const failures = drainFetchFailures();
    expect(failures).toEqual([
      expect.objectContaining({ status: 503, count: 1, urls: [pageUrl(7)] }),
    ]);
    expect(failures[0].scattered).toBeUndefined();
  });

  it("does not wait for a page that is gone", async () => {
    serve(pageUrls(2), (url) => ({ status: url === pageUrl(0) ? 404 : 200 }));
    expect((await scrapeNatGallery(noWait)).found).toBe(1);
    expect(pauses).toEqual([]);
  });

  it("reports a changed address when most pages are gone, not a few dead links", async () => {
    serve(pageUrls(10), (url) => ({ status: url === pageUrl(0) ? 200 : 404 }));
    expect((await scrapeNatGallery(noWait)).found).toBe(1);
    expect(drainFetchFailures()).toEqual([
      expect.objectContaining({ status: 404, count: 9, moved: { checked: 10 } }),
    ]);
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

// PR #640 review: each of these was a success with 0 events, "may be a quiet day".
describe("a sitemap that names no event page to read", () => {
  const about = "https://www.nationalgallery.sg/sg/en/about.html";
  const over = "https://www.nationalgallery.sg/sg/en/talks/over.html";
  const moved = Array.from(
    { length: 300 },
    (_, i) => `https://www.nationalgallery.sg/sg/en/whats-on/show-${i}.html`,
  );

  beforeEach(() => {
    resetFetchFailures();
    resetStructureWarnings();
  });

  it.each([
    ["is a challenge page", "<html>Just a moment...</html>", "0 total URLs, 0 event URLs"],
    ["is empty", "", "0 total URLs, 0 event URLs"],
    ["lists nothing", sitemapXml([]), "0 total URLs, 0 event URLs"],
    ["has only other pages", sitemapXml([about]), "1 total URLs, 0 event URLs"],
    ["has only addresses of a new shape", sitemapXml(moved), "300 total URLs, 0 event URLs"],
    [
      "has only events that are over",
      sitemapXml([over]),
      "1 total URLs, 1 event URLs after filter, 1 skipped",
    ],
  ])("fails the run when it %s", async (_name, body, counts) => {
    vi.mocked(loadEndedRowIds).mockResolvedValueOnce(new Set(["over"]));
    mockFetch.mockImplementation(async (url: string) => ({
      ok: true,
      status: 200,
      url,
      text: async () => body,
    }));

    const failure = await scrapeNatGallery(noWait).catch((e: Error) => e);

    expect(failure).toBeInstanceOf(Error);
    expect((failure as Error).message).toContain(counts);
    expect((failure as Error).message).toContain(`${body.length}-byte sitemap`);
    // The check learned nothing, so yesterday's abandoned-row warning keeps its day count.
    expect(drainStructureWarnings()).toEqual([
      expect.objectContaining({ source: "natgallery", skippedCheck: "abandonedRows" }),
    ]);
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
    const skips = drainStructureWarnings().filter((w) => w.detail.includes("(read "));
    expect(skips).toEqual([]);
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

  async function idsOf(
    pages: Record<string, Record<string, unknown> & { when?: string }>,
  ): Promise<string[]> {
    mockFetch.mockImplementation(async (url: string) => ({
      ok: true,
      status: 200,
      url,
      text: async () =>
        url === SITEMAP_URL
          ? sitemapXml(Object.keys(pages))
          : detailHtml(pages[url], pages[url].when),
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

  // PR #640 review: a week after its end the own page is no longer read, and the
  // festival page came back as a new row of an event long stored.
  describe("once its own page is skipped as over", () => {
    const today = { ...artAliveWorkshop, startDate: "2027-02-10T11:00:00.000+08:00" };
    const live = "https://www.nationalgallery.sg/sg/en/talks/live.html";

    beforeEach(() => {
      vi.useFakeTimers({ now: new Date("2027-02-10T03:00:00+08:00"), toFake: ["Date"] });
      vi.mocked(loadEndedRowIds).mockResolvedValueOnce(new Set(["POP-Quiz"]));
    });
    afterEach(() => {
      vi.useRealTimers();
    });

    it("is not written as a new row", async () => {
      expect(
        await idsOf({
          [`${programmes}/pop-quiz.html`]: dated,
          [workshop]: timed,
          [live]: today,
        }),
      ).toEqual(["live"]);
    });

    it("is written when it is another event: not over, or of another name", async () => {
      const nextYear = {
        ...dated,
        startDate: "2028-01-14T00:00:00.000+08:00",
        endDate: "2028-01-21T23:59:00.000+08:00",
      };
      expect(
        await idsOf({
          [`${programmes.replace("2027", "2028")}/pop-quiz.html`]: nextYear,
          [`${programmes}/social-house.html`]: { ...dated, name: "Social House" },
          [workshop]: timed,
        }),
      ).toEqual(["pop-quiz", "social-house"]);
    });

    it("is written while it has a session to come, whatever the end of its first one", async () => {
      expect(
        await idsOf({
          [`${programmes}/pop-quiz.html`]: {
            ...dated,
            when: "15 January &amp; 19 February 2027, 8pm",
          },
          [workshop]: timed,
        }),
      ).toEqual(["pop-quiz"]);
    });
  });
});
