/**
 * Every source whose listing is complete this run reports the rows it
 * abandoned (#75).
 *
 * `reportAbandonedRows` was wired into sportshub alone, while CLAUDE.md said it
 * ran at the end of every source's scrape. So a slug change anywhere else left
 * the old rows `active` with a future start_time — shown on the site, never
 * updated, and never named in the digest. natgallery has one today:
 * `light-to-night-2027.html` now redirects to
 * `light-to-night-singapore-2027.html`, and the old row last moved on
 * 2026-12-14.
 *
 * The other half matters as much. The check compares the ids this run saw
 * against every future active row, so a listing we only read part of (a page
 * that failed, a page cap, a detail page that failed) makes live rows look
 * abandoned. A false alarm every day is its own defect, so a partial run must
 * report nothing.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

type FutureRow = { source_id: string; title: string; start_time: string; updated_at: string };

const db = vi.hoisted(() => ({ futureActiveRows: [] as FutureRow[] }));

// Every table reads as empty except `events`, whose paged read returns the
// source's future active rows: the read `findAbandonedRows` makes.
vi.mock("../../src/lib/supabase.js", () => {
  function chain(table: string) {
    const rows = () => (table === "events" ? db.futureActiveRows : []);
    const c: Record<string, unknown> = {};
    for (const op of ["select", "eq", "neq", "gt", "lt", "not", "in", "is", "order", "update"]) {
      c[op] = () => c;
    }
    c.range = () => Promise.resolve({ data: rows(), count: rows().length, error: null });
    c.single = () => Promise.resolve({ data: null, error: null });
    c.maybeSingle = () => Promise.resolve({ data: null, error: null });
    return c;
  }
  return { supabase: { from: (table: string) => chain(table) } };
});
vi.mock("../../src/lib/upsert.js", () => ({
  upsertEvents: vi.fn().mockResolvedValue({ created: 0, updated: 0 }),
  upsertOccurrences: vi.fn().mockResolvedValue({ created: 0 }),
}));
vi.mock("../../src/lib/persist-occurrences.js", () => ({
  persistPendingOccurrences: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("../../src/lib/inline-autofix.js", () => ({
  applyDateAutoFix: vi.fn().mockResolvedValue(undefined),
  applyPriceAutoFix: vi.fn().mockResolvedValue(undefined),
  applyOccurrenceAutoFix: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("../../src/lib/date-handler.js", () => ({
  extractDateTime: vi.fn().mockResolvedValue(null),
  scheduleToISO: vi.fn().mockReturnValue(null),
}));

import {
  drainStructureWarnings,
  resetStructureWarnings,
} from "../../src/lib/structure-warnings.js";
import { resetFetchFailures } from "../../src/lib/fetch-failure-stats.js";
import { scrapeGBTB } from "../../src/sources/gardens-by-the-bay.js";
import { scrapeNParks } from "../../src/sources/nparks.js";
import { scrapeSistic } from "../../src/sources/sistic.js";
import { scrapeVisitSG } from "../../src/sources/stb.js";
import { scrapeNatGallery } from "../../src/sources/national-gallery.js";
import { scrapeMandai } from "../../src/sources/mandai.js";

const STALE_ID = "old-slug-show";

/** The listed row plus one future row the listing no longer mentions. */
function seed(listedId: string): void {
  db.futureActiveRows = [
    {
      source_id: listedId,
      title: "Still Listed",
      start_time: "2027-01-10T12:00:00Z",
      updated_at: "2026-12-19T19:00:00Z",
    },
    {
      source_id: STALE_ID,
      title: "Old Slug Show",
      start_time: "2027-02-01T12:00:00Z",
      updated_at: "2026-10-01T19:00:00Z",
    },
  ];
}

function abandonedWarnings(source: string) {
  return drainStructureWarnings().filter(
    (w) => w.source === source && w.selector === "abandonedRows",
  );
}

/** Exactly the stale row, and not the listed one, reaches the digest. */
function expectStaleRowReported(source: string): void {
  const abandoned = abandonedWarnings(source);
  expect(abandoned).toHaveLength(1);
  expect(abandoned[0].detail).toMatch(/^1 future active rows/);
  expect(abandoned[0].sample).toContain(STALE_ID);
}

type Reply = { ok: boolean; status: number; url?: string; json?: unknown; text?: string };

function stubFetch(route: (url: string, init?: RequestInit) => Reply): void {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string | URL, init?: RequestInit) => {
      const url = String(input);
      const r = route(url, init);
      return {
        ok: r.ok,
        status: r.status,
        url: r.url ?? url,
        json: async () => r.json,
        text: async () => r.text ?? "",
      };
    }),
  );
}

const notFound: Reply = { ok: false, status: 404 };
const serverError: Reply = { ok: false, status: 500 };

beforeEach(() => {
  resetStructureWarnings();
  resetFetchFailures();
  db.futureActiveRows = [];
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("gbtb", () => {
  function gbtbItem(slug: string) {
    return {
      title: `Show ${slug}`,
      info: '<span class="gbb-event">10 Jan 2027</span> <span class="gbb-hours">7.00pm - 11.00pm</span>',
      url: `/en/things-to-do/calendar-of-events/${slug}.html`,
      note: "Free admission",
    };
  }

  function gbtbPage(url: string): number {
    return Number(/\.page\.p(\d+)\./.exec(url)?.[1] ?? 0);
  }

  it("reports a future row missing from a listing it read to the last page", async () => {
    seed("new-year-lights");
    stubFetch(() => ({
      ok: true,
      status: 200,
      json: { items: [gbtbItem("new-year-lights")], totalPages: 1, currentPageNum: 1 },
    }));

    expect((await scrapeGBTB()).found).toBe(1);

    expectStaleRowReported("gbtb");
  });

  it("reports nothing when a later page fails", async () => {
    seed("new-year-lights");
    stubFetch((url) =>
      gbtbPage(url) === 1
        ? {
            ok: true,
            status: 200,
            json: { items: [gbtbItem("new-year-lights")], totalPages: 2, currentPageNum: 1 },
          }
        : serverError,
    );

    expect((await scrapeGBTB()).found).toBe(1);

    expect(abandonedWarnings("gbtb")).toEqual([]);
  });

  it("reports nothing when the page cap stops the walk before the last page", async () => {
    seed("show-1");
    stubFetch((url) => {
      const page = gbtbPage(url);
      return {
        ok: true,
        status: 200,
        json: { items: [gbtbItem(`show-${page}`)], totalPages: 9, currentPageNum: page },
      };
    });

    expect((await scrapeGBTB()).found).toBe(5);

    expect(abandonedWarnings("gbtb")).toEqual([]);
  });
});

describe("nparks", () => {
  function npCard(slug: string): string {
    return `
      <div class="card-wrapper event-card">
        <img class="event-card-img" src="/images/${slug}.jpg" alt="${slug}">
        <a class="event-card-title" href="/visit/events/${slug}" title="Walk ${slug}">Walk ${slug}</a>
        <div class="event-card-particular">Sat, 16 Jan 2027 09:00AM - 11:00AM</div>
      </div>`;
  }

  function npPage(slugs: string[]): string {
    const padding = "<!-- " + "x".repeat(1500) + " -->";
    return `<div class="event-list">${slugs.map(npCard).join(padding)}</div>`;
  }

  function npPageNumber(init?: RequestInit): number {
    return Number(new URLSearchParams(String(init?.body ?? "")).get("currentPage"));
  }

  it("reports a future row missing from a listing it read to the empty page", async () => {
    seed("nature-walk");
    stubFetch((url, init) => {
      if (!url.includes("nparks.gov.sg") || init?.method !== "POST") return notFound;
      return npPageNumber(init) === 1
        ? { ok: true, status: 200, text: npPage(["nature-walk"]) }
        : { ok: true, status: 200, text: "<div>empty</div>" };
    });

    expect((await scrapeNParks()).found).toBe(1);

    expectStaleRowReported("nparks");
  });

  it("reports nothing when a later page fails", async () => {
    seed("nature-walk");
    stubFetch((url, init) => {
      if (!url.includes("nparks.gov.sg") || init?.method !== "POST") return notFound;
      return npPageNumber(init) === 1
        ? { ok: true, status: 200, text: npPage(["nature-walk"]) }
        : serverError;
    });

    expect((await scrapeNParks()).found).toBe(1);

    expect(abandonedWarnings("nparks")).toEqual([]);
  });

  it("reports nothing when every page up to the cap still had cards", async () => {
    seed("walk-1");
    stubFetch((url, init) => {
      if (!url.includes("nparks.gov.sg") || init?.method !== "POST") return notFound;
      return { ok: true, status: 200, text: npPage([`walk-${npPageNumber(init)}`]) };
    });

    expect((await scrapeNParks()).found).toBe(5);

    expect(abandonedWarnings("nparks")).toEqual([]);
  });
});

describe("sistic", () => {
  function row(i: number) {
    return {
      alias: `e${i}`,
      title: `Event ${i}`,
      event_date: "Mon, 01 Sep - Mon, 28 Sep 2026",
      start_date: "Mon, 01 Sep 2026",
      end_date: "Mon, 28 Sep 2026",
      primary_genre: "Concerts",
    };
  }

  function sisticListing(total: number, failFrom = Infinity) {
    return (url: string): Reply => {
      if (url.includes("event-detail")) return { ok: true, status: 200, json: {} };
      const first = Number(new URL(url).searchParams.get("first") ?? 0);
      if (first >= failFrom) return serverError;
      const count = Math.min(30, Math.max(0, total - first));
      return {
        ok: true,
        status: 200,
        json: {
          total_records: total,
          data: Array.from({ length: count }, (_, k) => row(first + k)),
        },
      };
    };
  }

  beforeEach(() => {
    // The fixture rows end 28 Sep 2026 and the scraper drops expired rows, so
    // the clock sits inside their run (same as sistic-pagination-cap.test.ts).
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-09-03T12:00:00+08:00") });
  });

  it("reports a future row missing from a listing it walked to total_records", async () => {
    seed("e0");
    stubFetch(sisticListing(1));

    expect((await scrapeSistic()).found).toBe(1);

    expectStaleRowReported("sistic");
  });

  it("reports nothing when a later page fails", async () => {
    seed("e0");
    stubFetch(sisticListing(60, 30));

    expect((await scrapeSistic()).found).toBe(30);

    expect(abandonedWarnings("sistic")).toEqual([]);
  });

  it("reports nothing when MAX_PAGES stops the walk short of total_records", async () => {
    seed("e0");
    stubFetch(sisticListing(2000));

    expect((await scrapeSistic()).found).toBe(1200);

    expect(abandonedWarnings("sistic")).toEqual([]);
  });
});

describe("visitsg", () => {
  it("reports a future row missing from the listing page", async () => {
    const card = {
      cardTitle_t: "Singapore Food Festival",
      cardDescription_t: "<p>A celebration of local cuisine</p>",
      eventStartDate: "01-10-2027",
      eventEndDate: "01-20-2027",
      ctaUrl: "/festivals-events/singapore-food-festival",
      cardPillCategory: ["Food & Drink"],
    };
    const html = `<html><body><div data-card="${JSON.stringify(card).replace(/"/g, "&#34;")}"></div></body></html>`;
    seed("festivals-events-singapore-food-festival");
    stubFetch((url) =>
      url.includes("whats-happening/all-happenings")
        ? { ok: true, status: 200, text: html }
        : notFound,
    );

    expect((await scrapeVisitSG()).found).toBe(1);

    expectStaleRowReported("visitsg");
  });
});

describe("natgallery", () => {
  const SITEMAP_URL = "https://www.nationalgallery.sg/sitemap.xml";
  const EVENT_URLS = [
    "https://www.nationalgallery.sg/sg/en/workshops/art-alive.html",
    "https://www.nationalgallery.sg/sg/en/workshops/pop-quiz.html",
  ];

  function sitemap(): string {
    return `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${EVENT_URLS.map((u) => `  <url><loc>${u}</loc></url>`).join("\n")}
</urlset>`;
  }

  function detail(name: string): string {
    const ld = {
      "@type": "Event",
      "@context": "https://schema.org",
      name,
      startDate: "2027-01-16T11:00:00.000+08:00",
      endDate: "2027-01-16T13:00:00.000+08:00",
    };
    return `<html><head><script type="application/ld+json">${JSON.stringify(ld)}</script></head><body></body></html>`;
  }

  it("reports a future row missing from a sitemap whose every page it read", async () => {
    seed("art-alive");
    stubFetch((url) => {
      if (url === SITEMAP_URL) return { ok: true, status: 200, text: sitemap() };
      if (EVENT_URLS.includes(url))
        return { ok: true, status: 200, text: detail(`Event ${url.slice(-12)}`) };
      return notFound;
    });

    expect((await scrapeNatGallery()).found).toBe(2);

    expectStaleRowReported("natgallery");
  });

  it("reports nothing when an event page fails", async () => {
    seed("art-alive");
    stubFetch((url) => {
      if (url === SITEMAP_URL) return { ok: true, status: 200, text: sitemap() };
      if (url === EVENT_URLS[0])
        return { ok: true, status: 200, text: detail(`Event ${url.slice(-12)}`) };
      return serverError;
    });

    expect((await scrapeNatGallery()).found).toBe(1);

    expect(abandonedWarnings("natgallery")).toEqual([]);
  });
});

describe("mandai", () => {
  it("reports a future row missing from the listing page", async () => {
    const card = {
      title: "PLUME Cocktail Masterclass",
      dateLabels: "20 Jan 2027",
      timeLabels: ["7:00pm"],
      image: { src: "/dam/plume.jpg", alt: "" },
      ctaLink: "/en/discover-mandai/events/plume-cocktail.html",
      shortDescription: "An exclusive cocktail masterclass at $50 per person.",
    };
    const props = JSON.stringify({ cardList: [card] })
      .replace(/&/g, "&amp;")
      .replace(/"/g, "&#34;");
    const html = `<html><body><div data-props="${props}"></div>${"<p>padding</p>".repeat(50)}</body></html>`;
    seed("plume-cocktail-masterclass");
    stubFetch((url) =>
      url.includes("mandai.com/en/discover-mandai/events.html")
        ? { ok: true, status: 200, text: html }
        : notFound,
    );

    expect((await scrapeMandai()).found).toBe(1);

    expectStaleRowReported("mandai");
  });
});
