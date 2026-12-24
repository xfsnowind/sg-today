import { afterEach, describe, it, expect, vi, beforeEach } from "vitest";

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
  scrapeEsplanade,
  slugFromUrl,
  selectDetailUrls,
  MAX_DETAIL_FETCHES,
} from "../../src/sources/esplanade.js";
import {
  drainStructureWarnings,
  resetStructureWarnings,
} from "../../src/lib/health/structure-warnings.js";
import { hasEscalatedHealth } from "../../src/lib/digest/health-summary.js";
import type { ScrapeDigest } from "../../src/lib/digest/report.js";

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
  vi.mocked(loadEndedRowIds).mockResolvedValue(new Set());
  resetStructureWarnings();
});

afterEach(() => {
  vi.useRealTimers();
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

  // #734: a maintenance page, or addresses of another form, read as a day without events.
  it.each([
    [
      "an HTML page",
      "<!DOCTYPE html><html><body>We will be back soon</body></html>",
      "0 addresses",
    ],
    [
      "event addresses of another form",
      sitemapXml(["https://www.esplanade.com/events/2026/show-1"]),
      "1 addresses",
    ],
  ])("fails when its sitemap answers 200 with %s", async (_name, body, addresses) => {
    mockFetch.mockResolvedValue({
      ok: true,
      status: 200,
      url: SITEMAP_URL,
      text: async () => body,
    });

    const run = scrapeEsplanade();

    await expect(run).rejects.toThrow("https://www.esplanade.com/whats-on/<year>/<name>");
    await expect(run).rejects.toThrow(`${body.length}-byte sitemap, ${addresses}`);
  });

  it("returns zeros when the event of every address is over", async () => {
    vi.mocked(loadEndedRowIds).mockResolvedValue(new Set(["2026-closed-show"]));
    const body = sitemapXml(["https://www.esplanade.com/whats-on/2026/closed-show"]);
    mockFetch.mockResolvedValue({
      ok: true,
      status: 200,
      url: SITEMAP_URL,
      text: async () => body,
    });

    expect(await scrapeEsplanade()).toEqual({ found: 0, created: 0, updated: 0 });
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

/**
 * Which detail pages a run reads (found 2026-12-06).
 *
 * The run read `filterEsplanadeEventUrls(...).slice(0, 200)` in sitemap order.
 * The live sitemap held 1,164 current-year-or-later event URLs, plain
 * `/whats-on/2026/` first (204, alphabetical, mostly closed shows), then
 * `/whats-on/2027/` (27), then festivals-and-series (933). So the budget went
 * on 200 2026 pages and NOTHING past them was ever read: festival rows were
 * last written 2026-09-27, 2027 pages never, and only 6 esplanade rows were
 * live in December. No warning said so.
 *
 * Now: rows that ended are skipped (`loadEndedRowIds`), later years go first,
 * and a run that still cannot read every eligible page says so as a BUDGET
 * truncation, which escalates.
 */
describe("selectDetailUrls", () => {
  const plain = (y: number, slug: string) => `https://www.esplanade.com/whats-on/${y}/${slug}`;
  const fest = (f: string, y: number, slug: string) =>
    `https://www.esplanade.com/whats-on/festivals-and-series/${f}/${y}/${slug}`;

  it("drops pages whose row ended, and counts them", () => {
    const urls = [plain(2026, "closed-show"), plain(2026, "running-show")];
    const out = selectDetailUrls(urls, new Set(["2026-closed-show"]), 10);
    expect(out.selected).toEqual([plain(2026, "running-show")]);
    expect(out.skippedEnded).toBe(1);
    expect(out.eligible).toBe(1);
  });

  it("reads later years first, sitemap order within a year", () => {
    const urls = [
      plain(2026, "a"),
      plain(2026, "b"),
      plain(2027, "c"),
      fest("huayi-chinese-festival-of-arts", 2027, "d"),
      fest("baybeats", 2026, "e"),
    ];
    expect(selectDetailUrls(urls, new Set(), 10).selected).toEqual([
      plain(2027, "c"),
      fest("huayi-chinese-festival-of-arts", 2027, "d"),
      plain(2026, "a"),
      plain(2026, "b"),
      fest("baybeats", 2026, "e"),
    ]);
  });

  // The OLD behaviour, deliberately changed (CLAUDE.md four-step audit, step 4):
  // with the plain current-year pages listed first and filling the budget, a
  // next-year page and every festival page were never selected.
  it("a next-year page listed after a budget's worth of current-year pages is still read", () => {
    const urls = [
      ...Array.from({ length: 5 }, (_, i) => plain(2026, `old-${i}`)),
      plain(2027, "next-year"),
    ];
    const out = selectDetailUrls(urls, new Set(), 5);
    expect(out.selected).toContain(plain(2027, "next-year"));
    expect(out.selected).toHaveLength(5);
    expect(out.eligible).toBe(6);
  });

  it("caps at the budget and reports how many were eligible", () => {
    const urls = Array.from({ length: 7 }, (_, i) => plain(2026, `s-${i}`));
    const out = selectDetailUrls(urls, new Set(), 3);
    expect(out.selected).toHaveLength(3);
    expect(out.eligible).toBe(7);
  });

  it("the budget is sized for the whole live candidate set (1,164 on 2026-12-06)", () => {
    // Below this the first run after a deploy truncates on day one.
    expect(MAX_DETAIL_FETCHES).toBeGreaterThanOrEqual(1200);
  });
});

describe("scrapeEsplanade — detail budget", () => {
  const sitemapRoute = (urls: string[], detail: (u: string) => string) => {
    mockFetch.mockImplementation(async (u: string) => {
      if (u === SITEMAP_URL)
        return { ok: true, status: 200, url: u, text: async () => sitemapXml(urls) };
      return { ok: true, status: 200, url: u, text: async () => detail(u) };
    });
  };
  const detailCalls = () =>
    mockFetch.mock.calls.map((c) => c[0] as string).filter((u) => u !== SITEMAP_URL);

  it("does not fetch a page whose row ended", async () => {
    const urls = [
      "https://www.esplanade.com/whats-on/2026/closed-show",
      "https://www.esplanade.com/whats-on/2026/pixar-in-concert",
    ];
    vi.mocked(loadEndedRowIds).mockResolvedValue(new Set(["2026-closed-show"]));
    sitemapRoute(urls, () => detailHtml(pixarEvent));

    await scrapeEsplanade();
    expect(loadEndedRowIds).toHaveBeenCalledWith("esplanade");
    expect(detailCalls()).toEqual(["https://www.esplanade.com/whats-on/2026/pixar-in-concert"]);
  });

  it("more eligible pages than the budget → console.error + an escalating BUDGET truncation", async () => {
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    const urls = Array.from(
      { length: MAX_DETAIL_FETCHES + 3 },
      (_, i) => `https://www.esplanade.com/whats-on/2026/show-${i}`,
    );
    sitemapRoute(urls, () => detailHtml(pixarEvent));

    await scrapeEsplanade();
    expect(detailCalls()).toHaveLength(MAX_DETAIL_FETCHES);
    const trunc = drainStructureWarnings().filter((w) => w.truncation === "budget");
    expect(trunc).toHaveLength(1);
    expect(trunc[0].source).toBe("esplanade");
    expect(trunc[0].detail).toContain(String(MAX_DETAIL_FETCHES + 3));
    expect(trunc[0].url).toBe(SITEMAP_URL);
    expect(err.mock.calls.some((c) => /truncated/i.test(String(c[0])))).toBe(true);
    err.mockRestore();
  });

  it("every eligible page within the budget → no truncation warning", async () => {
    sitemapRoute(["https://www.esplanade.com/whats-on/2026/pixar-in-concert"], () =>
      detailHtml(pixarEvent),
    );
    await scrapeEsplanade();
    expect(drainStructureWarnings().some((w) => w.truncation)).toBe(false);
  });
});

const nextDataPage = (content: Record<string, unknown>) =>
  '<script id="__NEXT_DATA__" type="application/json">' +
  JSON.stringify({ props: { pageProps: { componentProps: { g: { fields: { content } } } } } }) +
  "</script>";
const route = (pages: Record<string, unknown>) => {
  const urls = Object.keys(pages);
  mockFetch.mockImplementation(async (u: string) => {
    if (u === SITEMAP_URL)
      return { ok: true, status: 200, url: u, text: async () => sitemapXml(urls) };
    return { ok: true, status: 200, url: u, text: async () => pages[u] };
  });
};

// A run of shows stored as one row left /concerts once its first night began (#503).
describe("scrapeEsplanade — a page that lists several shows", () => {
  type Session = {
    startDateTime: string;
    endDateTime?: string;
    isAllDay?: boolean;
    isAllDayWithTime?: boolean;
    isAllDayNoTime?: boolean;
  };
  async function scrapeSchedule(DateScheduleByDays: Record<string, Session[]>) {
    const url = "https://www.esplanade.com/whats-on/2027/solo";
    route({
      [url]: nextDataPage({ EventTitle: "SOLO", DateAndTimeItems: [], DateScheduleByDays }),
    });
    await scrapeEsplanade();
    return (upsertEvents as ReturnType<typeof vi.fn>).mock.calls[0][0][0];
  }
  const show = (startDateTime: string, endDateTime?: string): Session => ({
    startDateTime,
    endDateTime,
  });

  it("stores one session per show, two on a day with a matinee", async () => {
    const e = await scrapeSchedule({
      "2027-08-28": [
        show("2027-08-28T06:00:00Z", "2027-08-28T08:00:00Z"),
        show("2027-08-28T12:00:00Z", "2027-08-28T14:00:00Z"),
      ],
      "2027-08-27": [show("2027-08-27T12:00:00Z", "2027-08-27T14:00:00Z")],
    });

    expect(e.is_recurring).toBe(true);
    expect(e._pendingOccurrences).toEqual([
      { date: "2027-08-27", start_time: "20:00", end_time: "22:00" },
      { date: "2027-08-28", start_time: "14:00", end_time: "16:00" },
      { date: "2027-08-28", start_time: "20:00", end_time: "22:00" },
    ]);
    // The row keeps the bounds of the run.
    expect(e.start_time).toBe("2027-08-27T12:00:00.000Z");
    expect(e.end_time).toBe("2027-08-28T14:00:00.000Z");
  });

  // Six weeks of Saturdays: past 14 days the row was marked recurring with no
  // session, and each run asked DeepSeek for them.
  it("stores a long run from the page", async () => {
    const saturdays = ["2027-01-09", "2027-01-16", "2027-01-23", "2027-01-30"];
    const e = await scrapeSchedule(
      Object.fromEntries(saturdays.map((d) => [d, [show(`${d}T01:30:00Z`, `${d}T02:15:00Z`)]])),
    );

    expect(e._pendingOccurrences.map((o: { date: string }) => o.date)).toEqual(saturdays);
    expect(e.recurrence_pattern).toBeUndefined();
  });

  it("files a show after midnight under its own SGT day, and reads an end at UTC midnight as none", async () => {
    const e = await scrapeSchedule({
      "2026-12-31": [show("2026-12-31T13:30:00Z", "2026-12-31T14:10:00Z")],
      "2027-01-01": [show("2026-12-31T16:30:00Z", "2027-01-01T00:00:00Z")],
    });

    expect(e._pendingOccurrences).toEqual([
      { date: "2026-12-31", start_time: "21:30", end_time: "22:10" },
      { date: "2027-01-01", start_time: "00:30", end_time: null },
    ]);
    // Its last day, without a clock. The site gives a session without an end the
    // clock of the row's end.
    expect(e.end_time).toBe("2026-12-31T16:00:00.000Z");
  });

  it.each([
    ["the last night", "2027-01-16T08:00:00Z", "2027-01-17T00:00:00Z"],
    ["the first night", "2027-01-16T00:00:00Z", "2027-01-17T14:00:00Z"],
  ])("gives the row no end clock when %s has none", async (_name, firstEnd, lastEnd) => {
    const e = await scrapeSchedule({
      "2027-01-16": [show("2027-01-16T06:00:00Z", firstEnd)],
      "2027-01-17": [show("2027-01-17T12:00:00Z", lastEnd)],
    });
    expect(e.end_time).toBe("2027-01-16T16:00:00.000Z"); // 17 January, 00:00 SGT
  });

  it("stores the shows of one day on a row that is no series", async () => {
    const e = await scrapeSchedule({
      "2026-12-11": [
        show("2026-12-11T11:45:00Z", "2026-12-11T12:15:00Z"),
        show("2026-12-11T10:45:00Z", "2026-12-11T11:15:00Z"),
      ],
    });

    expect(e.is_recurring).toBe(false);
    expect(e._pendingOccurrences).toEqual([
      { date: "2026-12-11", start_time: "18:45", end_time: "19:15" },
      { date: "2026-12-11", start_time: "19:45", end_time: "20:15" },
    ]);
  });

  it("gives a single show without an end no end", async () => {
    const e = await scrapeSchedule({
      "2027-01-15": [show("2027-01-15T12:00:00Z", "2027-01-15T00:00:00Z")],
    });
    expect(e.end_time).toBeNull();
    expect(e._pendingOccurrences).toEqual([
      { date: "2027-01-15", start_time: "20:00", end_time: null },
    ]);
  });

  it("reads a session of five hours as a show", async () => {
    const e = await scrapeSchedule({
      "2027-01-15": [show("2027-01-15T10:00:00Z", "2027-01-15T15:00:00Z")],
      "2027-01-16": [show("2027-01-16T10:00:00Z", "2027-01-16T15:00:00Z")],
    });
    expect(e._pendingOccurrences).toHaveLength(2);
  });

  it.each([
    [
      "an exhibition, which lists its opening hours by day",
      {
        "2027-01-15": [show("2027-01-15T01:00:00Z", "2027-01-15T15:30:00Z")],
        "2027-01-16": [show("2027-01-16T01:00:00Z", "2027-01-16T15:30:00Z")],
      },
    ],
    [
      "days without a clock",
      {
        "2027-01-15": [show("2027-01-14T16:00:00Z")],
        "2027-01-16": [show("2027-01-15T16:00:00Z")],
      },
    ],
    [
      "sessions marked all day",
      {
        "2027-01-15": [{ ...show("2027-01-15T02:00:00Z"), isAllDay: true }],
        "2027-01-16": [{ ...show("2027-01-16T02:00:00Z"), isAllDay: true }],
      },
    ],
    [
      "opening hours from 11am to 6pm",
      {
        "2027-01-15": [show("2027-01-15T03:00:00Z", "2027-01-15T10:00:00Z")],
        "2027-01-16": [show("2027-01-16T03:00:00Z", "2027-01-16T10:00:00Z")],
      },
    ],
    [
      "days open from noon to 6pm, marked all day",
      {
        "2027-01-15": [
          { ...show("2027-01-15T04:00:00Z", "2027-01-15T10:00:00Z"), isAllDayWithTime: true },
        ],
        "2027-01-16": [
          { ...show("2027-01-16T04:00:00Z", "2027-01-16T10:00:00Z"), isAllDayWithTime: true },
        ],
      },
    ],
    [
      "days marked all day without a time",
      {
        "2027-01-15": [{ ...show("2027-01-15T00:00:00Z"), isAllDayNoTime: true }],
        "2027-01-16": [{ ...show("2027-01-16T00:00:00Z"), isAllDayNoTime: true }],
      },
    ],
  ])("leaves %s as one row", async (_name, schedule) => {
    const e = await scrapeSchedule(schedule);
    expect(e.is_recurring).toBeFalsy();
    expect(e._pendingOccurrences).toBeUndefined();
  });
});

/** #598: a page can name a day the calendar does not have. */
describe("scrapeEsplanade, a day that is not on the calendar", () => {
  const url = "https://www.esplanade.com/whats-on/2027/solo";
  beforeEach(() => resetStructureWarnings());

  async function scrape(page: string) {
    vi.spyOn(console, "error").mockImplementation(() => {});
    route({ [url]: page });
    await scrapeEsplanade();
    const structureWarnings = drainStructureWarnings();
    const health = { failedSources: [], structureWarnings } as unknown as ScrapeDigest["health"];
    return {
      rows: vi.mocked(upsertEvents).mock.calls.flatMap(([rows]) => rows),
      named: structureWarnings.map((w) => `${w.detail} | ${w.sample}`),
      escalated: hasEscalatedHealth(health),
    };
  }
  const nextData = (...sessions: Array<Record<string, unknown>>) =>
    nextDataPage({
      EventTitle: "SOLO",
      DateAndTimeItems: [],
      DateScheduleByDays: Object.fromEntries(sessions.map((s, i) => [`day-${i}`, [s]])),
    });
  const show = (day: string) => ({
    startDateTime: `${day}T12:00:00Z`,
    endDateTime: `${day}T14:00:00Z`,
  });

  it("costs a run only the show on it", async () => {
    const { rows, named, escalated } = await scrape(
      nextData(show("2027-02-27"), show("2027-02-28"), show("2027-02-30")),
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      start_time: "2027-02-27T12:00:00.000Z",
      end_time: "2027-02-28T14:00:00.000Z",
      is_recurring: true,
    });
    expect(rows[0]._pendingOccurrences!.map((o) => o.date)).toEqual(["2027-02-27", "2027-02-28"]);
    expect(named).toEqual([
      '"30 Feb 2027" is not on the calendar, so no date was read from it | SOLO: 2027-02-30T12:00:00Z',
    ]);
    expect(escalated).toBe(false);
  });

  it("ends an exhibition on the last day of a month that lacks its last day", async () => {
    const { rows, named } = await scrape(
      nextData({
        startDateTime: "2027-02-01T02:00:00Z",
        endDateTime: "2027-02-30T12:00:00Z",
        isAllDay: true,
      }),
    );
    expect(rows[0]).toMatchObject({
      start_time: "2027-02-01T02:00:00.000Z",
      end_time: "2027-02-28T12:00:00.000Z",
    });
    expect(named).toEqual([
      '"30 Feb 2027" is not on the calendar, so the event ends on 2027-02-28 | SOLO: 2027-02-30T12:00:00Z',
    ]);
  });

  // 31 April 02:00 becomes 30 April 02:00, which is before the show.
  it.each([
    [
      "the page's sessions",
      nextData({ startDateTime: "2027-04-30T12:00:00Z", endDateTime: "2027-04-31T02:00:00+08:00" }),
    ],
    [
      "the page's Event block",
      '<script type="application/ld+json">{"@type":"Event","name":"SOLO",' +
        '"startDate":"4/30/2027 8:00:00 PM +08:00","endDate":"4/31/2027 2:00:00 AM +08:00"}</script>',
    ],
  ])("stores no end before the start, from %s", async (_name, page) => {
    const { rows } = await scrape(page);
    expect(Date.parse(rows[0].start_time)).toBe(Date.parse("2027-04-30T12:00:00Z"));
    expect(rows[0].end_time ?? null).toBeNull();
  });

  // It used to escalate as a changed page, or to be written in March.
  it.each([
    ["the page's sessions", nextData(show("2027-02-30"))],
    [
      "the page's Event block",
      '<script type="application/ld+json">{"@type":"Event","name":"SOLO",' +
        '"startDate":"2/30/2027 7:30:00 PM +08:00"}</script>',
    ],
  ])("leaves out a page with no other day in %s, and watches it", async (_name, page) => {
    const { rows, named, escalated } = await scrape(page);
    expect(rows).toEqual([]);
    expect(named).toHaveLength(1);
    expect(named[0]).toMatch(/yielded no event.*2(027-02-|\/)30/);
    expect(escalated).toBe(false);
  });
});

describe("scrapeEsplanade — a page without a price", () => {
  const jsonLdPage = (name: string, description: string) =>
    detailHtml({ ...pixarEvent, name, description });
  const blobPage = (EventTitle: string, Description: string) =>
    nextDataPage({
      EventTitle,
      Description,
      DateAndTimeItems: [],
      DateScheduleByDays: { "2026-08-28": [{ startDateTime: "2026-08-28T12:00:00Z" }] },
    });

  describe.each([
    ["with JSON-LD", jsonLdPage],
    ["with a __NEXT_DATA__ blob", blobPage],
  ])("%s", (_name, page) => {
    it.each([
      ["Free Concourse Show", "Songs at sunset.", true],
      ["Songs at Sunset", "Bring a mat. FREE for all.", true],
      ["Songs at Sunset", "A complimentary drink for everyone.", true],
      ["Songs at Sunset", "Join us at no charge.", true],
      ["Songs of Freedom", "A carefree evening.", false],
      ["Songs at Sunset", "There is no surcharge.", false],
    ])("%s: %s → is_free %s", async (title, description, isFree) => {
      route({ "https://www.esplanade.com/whats-on/2026/songs": page(title, description) });
      await scrapeEsplanade();
      const [e] = vi.mocked(upsertEvents).mock.calls[0][0];
      expect(e.is_free).toBe(isFree);
    });
  });
});

describe("scrapeEsplanade — a loaded page that yields no event", () => {
  it("is reported as a structure warning naming the url and the step that missed", async () => {
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    const url = "https://www.esplanade.com/whats-on/2027/huayi-opening";
    route({ [url]: nextDataPage({ EventTitle: "Huayi Opening", DateAndTimeItems: [] }) });

    const result = await scrapeEsplanade();
    expect(result.found).toBe(0);
    const [w] = drainStructureWarnings();
    expect(w).toMatchObject({ source: "esplanade", url });
    expect(w.truncation).toBeUndefined();
    expect(w.detail).toMatch(/no session or day start date/);
    expect(w.sample).toContain("Huayi Opening");
    expect(err).toHaveBeenCalled();
    err.mockRestore();
  });

  it("a [CANCELLED] show is logged, not warned — declining it is the pinned behaviour", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    const url = "https://www.esplanade.com/whats-on/2026/beetlejuice-the-musical";
    route({
      [url]: nextDataPage({
        EventTitle: "[CANCELLED] Beetlejuice The Musical",
        DateAndTimeItems: [],
        DateScheduleByDays: {},
      }),
    });

    await scrapeEsplanade();
    expect(drainStructureWarnings()).toEqual([]);
    expect(log.mock.calls.some((c) => String(c[0]).includes("[CANCELLED] Beetlejuice"))).toBe(true);
    log.mockRestore();
  });

  it("a 404 stays a fetch failure, not a structure warning", async () => {
    const url = "https://www.esplanade.com/whats-on/2026/festival-winds-2026";
    mockFetch.mockImplementation(async (u: string) => {
      if (u === SITEMAP_URL)
        return { ok: true, status: 200, url: u, text: async () => sitemapXml([url]) };
      return { ok: false, status: 404, url: u, text: async () => "" };
    });
    await scrapeEsplanade();
    expect(drainStructureWarnings()).toEqual([]);
  });

  it("a page whose handler throws is reported, not dropped by allSettled", async () => {
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    const url = "https://www.esplanade.com/whats-on/2026/poison";
    // A body that cannot be read as text makes the extractor throw past the
    // fetch's try/catch — the one path that used to reach allSettled's
    // "rejected" branch, which was skipped without a word.
    const poison = {
      toString() {
        throw new Error("boom");
      },
    };
    route({ [url]: poison });

    await scrapeEsplanade();
    const [w] = drainStructureWarnings();
    expect(w).toMatchObject({ source: "esplanade" });
    expect(w.detail).toMatch(/threw/);
    expect(w.detail).toContain("boom");
    err.mockRestore();
  });
});

it("stores the text of a description that is HTML", async () => {
  const url = "https://www.esplanade.com/whats-on/2026/songs";
  route({
    [url]: nextDataPage({
      EventTitle: "Songs",
      Description: "<p>Songs</p><p>at\n  <b>sunset</b></p>",
      DateAndTimeItems: [],
      DateScheduleByDays: { "2026-08-28": [{ startDateTime: "2026-08-28T12:00:00Z" }] },
    }),
  });
  await scrapeEsplanade();
  expect(vi.mocked(upsertEvents).mock.calls[0][0][0].description).toBe("Songs at sunset");
});
