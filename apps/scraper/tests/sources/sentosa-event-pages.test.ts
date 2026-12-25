/**
 * sentosa reads its events from the sitemap's event pages (digest 2026-12-25).
 *
 * The eventlisting API refuses unsigned requests since at least 2026-09-27, and
 * the page the run fell back to embeds the first 9 of 51 events. 17 running
 * events were not stored, seven of them New Year's Eve parties, and rows past
 * the first 9 went stale: "Live Music Performance" was stored to 29 Nov and is
 * on until 31 Dec. The sitemap names every event page, and each page holds its
 * own dates: on 2026-12-25 its pages held 51 current events, the listing's own
 * count.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { isEventOver, type ScraperEvent } from "@sg-today/types";

type StoredRow = { source_id: string; source_url: string | null; end_time: string | null };
type FutureRow = { source_id: string; title: string; start_time: string; updated_at: string };

const db = vi.hoisted(() => ({
  stored: [] as StoredRow[],
  future: [] as FutureRow[],
  readError: null as { message: string } | null,
}));

vi.mock("../../src/lib/supabase.js", () => {
  function chain() {
    let columns = "";
    const c: Record<string, unknown> = {};
    for (const op of ["eq", "neq", "gt", "lt", "not", "in", "is", "order", "update"]) {
      c[op] = () => c;
    }
    c.select = (cols: string) => {
      columns = cols;
      return c;
    };
    c.range = (from: number, to: number) => {
      if (columns.includes("updated_at")) {
        return Promise.resolve({ data: db.future, count: db.future.length, error: null });
      }
      if (db.readError) return Promise.resolve({ data: null, count: null, error: db.readError });
      const data = db.stored.slice(from, to + 1);
      return Promise.resolve({ data, count: db.stored.length, error: null });
    };
    return c;
  }
  return { supabase: { from: () => chain() } };
});
vi.mock("../../src/lib/upsert.js", () => ({
  upsertEvents: vi.fn(async (events: unknown[]) => ({ created: 0, updated: events.length })),
}));

import { upsertEvents } from "../../src/lib/upsert.js";
import { drainFetchFailures, resetFetchFailures } from "../../src/lib/fetch-failure-stats.js";
import {
  drainStructureWarnings,
  resetStructureWarnings,
} from "../../src/lib/structure-warnings.js";
import { scrapeSentosa } from "../../src/sources/sentosa.js";

const API_URL = "https://apim.sentosa.com.sg/event/v1/eventlisting";
const SITEMAP_URL = "https://www.sentosa.com.sg/sitemap.xml";
const EVENTS_PAGE = "https://www.sentosa.com.sg/en/things-to-do/events/";
const pageUrl = (slug: string) => `${EVENTS_PAGE}${slug}/`;

type Reply = { status?: number; text?: string; json?: unknown; url?: string; error?: string };

const state = (jss: unknown) =>
  `<html><body><script type="application/json" id="__JSS_STATE__">${JSON.stringify(jss)}</script></body></html>`;

/** An event page as the site ships it, `associatedEvents` of OTHER events included. */
function eventPage(fields: Record<string, unknown> = {}): string {
  const values: Record<string, unknown> = {
    eventName: "Beach Countdown",
    description: "<p>Dance by the sea.</p>",
    startDate: "2026-12-31T10:00:00Z",
    endDate: "2026-12-31T15:30:00Z",
    image: { src: "https://www.sentosa.com.sg/-/media/sentosa/beach.jpg?revision=1" },
    hoursDetails: "",
    ...fields,
  };
  const wrapped = Object.fromEntries(Object.entries(values).map(([k, v]) => [k, { value: v }]));
  return state({
    sitecore: {
      context: {
        pageData: {
          dataSourceFields: {
            ...wrapped,
            ticketOptions: fields.ticketOptions ?? [],
            locationTagging: [{ fields: { title: { value: "Siloso Beach" } } }],
            categoryTagging: { fields: { title: { value: "ENTERTAINMENT" } } },
          },
        },
      },
      route: {
        placeholders: {
          "jss-main": [
            {
              componentName: "AssociatedEvents",
              fields: {
                associatedEvents: {
                  events: [
                    {
                      eventName: "Another Event",
                      startDate: "2027-05-01T02:00:00Z",
                      endDate: "2027-05-02T02:00:00Z",
                    },
                  ],
                },
              },
            },
          ],
        },
      },
    },
  });
}

const listingPage = (resultCount: unknown, events: unknown[] = []) =>
  state({
    sitecore: {
      route: {
        placeholders: {
          "jss-main": [
            { componentName: "EventListing", fields: { eventsResults: { events, resultCount } } },
          ],
        },
      },
    },
  });

const sitemapOf = (...urls: string[]) =>
  `<urlset>${urls.map((u) => `<url><loc>${u}</loc></url>`).join("")}</urlset>`;

const mockFetch = vi.fn();
const requested = () => mockFetch.mock.calls.map(([url]) => String(url));

/** Serves the sitemap, each event page and the listing; the API refuses, as it does live. */
function serve(
  pages: Record<string, string | Reply>,
  opts: { listed?: unknown; sitemap?: Reply; listing?: Reply } = {},
): void {
  const slugs = Object.keys(pages);
  const routes: Record<string, Reply> = {
    [SITEMAP_URL]: opts.sitemap ?? { text: sitemapOf(EVENTS_PAGE, ...slugs.map(pageUrl)) },
    [EVENTS_PAGE]: opts.listing ?? { text: listingPage(opts.listed ?? 0) },
    [API_URL]: { json: { code: 500, success: false, data: null } },
  };
  for (const [slug, page] of Object.entries(pages)) {
    routes[pageUrl(slug)] = typeof page === "string" ? { text: page } : page;
  }
  mockFetch.mockImplementation(async (input: string | URL) => {
    const url = String(input);
    const reply = routes[url] ?? { status: 404 };
    if (reply.error) throw new Error(reply.error);
    const status = reply.status ?? 200;
    return {
      ok: status === 200,
      status,
      url: reply.url ?? url,
      text: async () => reply.text ?? "",
      json: async () => reply.json,
    };
  });
}

const written = (): ScraperEvent[] =>
  vi.mocked(upsertEvents).mock.calls.flatMap(([events]) => events as ScraperEvent[]);

beforeEach(() => {
  vi.stubGlobal("fetch", mockFetch);
  mockFetch.mockReset();
  vi.mocked(upsertEvents).mockClear();
  resetFetchFailures();
  resetStructureWarnings();
  db.stored = [];
  db.future = [];
  db.readError = null;
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-25T02:00:00Z"));
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("sentosa — events come from the sitemap's event pages", () => {
  it("stores every event page, not the first 9 the listing embeds, and leaves the API alone", async () => {
    const slugs = Array.from({ length: 12 }, (_, i) => `event-${i}`);
    serve(Object.fromEntries(slugs.map((s) => [s, eventPage({ eventName: s })])), { listed: 12 });

    const result = await scrapeSentosa();

    expect(result.found).toBe(12);
    expect(written().map((e) => e.source_id)).toEqual(slugs);
    expect(requested()).not.toContain(API_URL);
    expect(drainFetchFailures()).toEqual([]);
    expect(drainStructureWarnings()).toEqual([]);
  });

  it("reads the page's own event, not the other events it recommends", async () => {
    serve(
      {
        "woobar-countdown": eventPage({
          eventName: "ECLIPSE: Black & Bronze",
          description:
            "<p>Dress in &ldquo;Black &amp; Bronze&rdquo;&nbsp;tonight.</p><!--<p>Old <em>note</em></p>--><p>Caf&eacute; &#8211; bar</p>",
          startDate: "2026-12-31T13:00:00Z",
          endDate: "2026-12-31T18:00:00Z",
        }),
      },
      { listed: 1 },
    );

    await scrapeSentosa();

    expect(written()).toEqual([
      expect.objectContaining({
        source: "sentosa",
        source_id: "woobar-countdown",
        source_url: pageUrl("woobar-countdown"),
        ticket_url: pageUrl("woobar-countdown"),
        title: "ECLIPSE: Black & Bronze",
        description: "Dress in “Black & Bronze” tonight. Café – bar",
        // 31 Dec 9pm to 1 Jan 2am in Singapore, as the day it is on.
        start_time: "2026-12-30T16:00:00.000Z",
        end_time: "2026-12-31T15:59:00.000Z",
        image_url: "https://www.sentosa.com.sg/-/media/sentosa/beach.jpg?revision=1",
        _categoryHint: "Siloso Beach ENTERTAINMENT",
        is_free: false,
      }),
    ]);
  });

  // All ten pages with an end before 8am on 2026-12-25 name the night before:
  // "31 Dec 2026: 10pm to 2am" (WOOBAR), "25 Nov 2026 - 31 Dec 2026" (Christmas).
  it.each([
    ["midnight", "2026-12-31T16:00:00Z"],
    ["2am", "2026-12-31T18:00:00Z"],
    ["11.30pm", "2026-12-31T15:30:00Z"],
  ])(
    "keeps a party that ends at %s on the site through 31 Dec, and off it on 1 Jan",
    async (_, endDate) => {
      serve({ party: eventPage({ startDate: "2026-12-31T10:00:00Z", endDate }) }, { listed: 1 });

      await scrapeSentosa();

      const [party] = written();
      expect(party.start_time).toBe("2026-12-30T16:00:00.000Z");
      expect(party.end_time).toBe("2026-12-31T15:59:00.000Z");
      expect(isEventOver(party, Date.parse("2026-12-31T20:00:00+08:00"))).toBe(false);
      expect(isEventOver(party, Date.parse("2027-01-01T09:00:00+08:00"))).toBe(true);
    },
  );

  it("ends an event of one morning on its own day", async () => {
    serve(
      { walk: eventPage({ startDate: "2027-01-10T00:00:00Z", endDate: "2027-01-10T01:00:00Z" }) },
      { listed: 1 },
    );

    await scrapeSentosa();

    expect(written()[0].end_time).toBe("2027-01-10T15:59:00.000Z");
  });

  it("does not store an event that is over, and keeps one that ends today", async () => {
    serve(
      {
        "oktober-scream": eventPage({
          startDate: "2025-10-11T10:00:00Z",
          endDate: "2025-10-11T15:30:00Z",
        }),
        "last-day": eventPage({
          startDate: "2026-12-20T10:00:00Z",
          endDate: "2026-12-25T01:00:00Z",
        }),
      },
      { listed: 1 },
    );

    await scrapeSentosa();

    expect(written().map((e) => e.source_id)).toEqual(["last-day"]);
  });

  it("writes the new end of a stored event whose run was cut short", async () => {
    db.stored = [
      {
        source_id: "guid-short",
        source_url: pageUrl("cut-short"),
        end_time: "2027-03-30T16:00:00Z",
      },
      {
        source_id: "guid-over",
        source_url: pageUrl("long-over"),
        end_time: "2026-05-30T16:00:00Z",
      },
    ];
    const over = { startDate: "2026-05-01T02:00:00Z", endDate: "2026-05-31T02:00:00Z" };
    serve({
      "cut-short": eventPage(over),
      "long-over": eventPage(over),
      running: eventPage(),
    });

    await scrapeSentosa();

    expect(written().map((e) => e.source_id)).toEqual(["guid-short", "running"]);
  });

  it("ignores the listing root, sub-pages and other sections of the sitemap", async () => {
    serve(
      { running: eventPage() },
      {
        listed: 1,
        sitemap: {
          text: sitemapOf(
            EVENTS_PAGE,
            pageUrl("running"),
            `${EVENTS_PAGE}running/terms/`,
            "https://www.sentosa.com.sg/en/things-to-do/attractions/fort-siloso/",
          ),
        },
      },
    );

    await scrapeSentosa();

    expect(requested().sort()).toEqual([EVENTS_PAGE, pageUrl("running"), SITEMAP_URL].sort());
  });
});

describe("sentosa — an event keeps the row it already has", () => {
  const guid = "2d2d4e47b2d34828b45f598eaf323813";
  const tagged = `${pageUrl("live-music")}?utm_source=sgtoday&utm_medium=event_card`;

  it("writes to the row stored for that page, whose id the page does not carry", async () => {
    db.stored = [{ source_id: guid, source_url: tagged, end_time: "2026-11-28T16:00:00Z" }];
    serve({ "live-music": eventPage(), "new-event": eventPage() }, { listed: 2 });

    await scrapeSentosa();

    expect(written().map((e) => e.source_id)).toEqual([guid, "new-event"]);
  });

  it("finds the stored row past the first page of the read", async () => {
    db.stored = [
      ...Array.from({ length: 1000 }, (_, i) => ({
        source_id: `old-${i}`,
        source_url: pageUrl(`old-${i}`),
        end_time: "2025-01-01T00:00:00Z",
      })),
      { source_id: guid, source_url: tagged, end_time: null },
    ];
    serve({ "live-music": eventPage() }, { listed: 1 });

    await scrapeSentosa();

    expect(written().map((e) => e.source_id)).toEqual([guid]);
  });

  it("writes the fallback listing's event to the row its page has, not a second one", async () => {
    // A run whose sitemap failed reads the listing, which names events by GUID.
    db.stored = [
      {
        source_id: "new-event",
        source_url: pageUrl("new-event"),
        end_time: "2027-01-30T16:00:00Z",
      },
    ];
    const listed = {
      id: "a".repeat(32),
      eventName: "New Event",
      startDate: "2026-12-31T10:00:00Z",
      endDate: "2027-01-31T10:00:00Z",
      detailPageUrl: [pageUrl("new-event")],
    };
    serve({}, { sitemap: { status: 503 }, listing: { text: listingPage(1, [listed]) } });

    await scrapeSentosa();

    expect(written().map((e) => e.source_id)).toEqual(["new-event"]);
  });

  it("fails when the stored rows cannot be read: written blind, every event would get a second row", async () => {
    db.readError = { message: "statement timeout" };
    serve({ "live-music": eventPage() }, { listed: 1 });

    await expect(scrapeSentosa()).rejects.toThrow(/stored rows.*statement timeout/);
    expect(upsertEvents).not.toHaveBeenCalled();
  });
});

describe("sentosa — free admission on an event page", () => {
  const freeOf = async (fields: Record<string, unknown>) => {
    serve({ e: eventPage(fields) }, { listed: 1 });
    await scrapeSentosa();
    return written()[0].is_free;
  };

  it("reads 'Free entry' from the event details", async () => {
    expect(
      await freeOf({ hoursDetails: "<ul><li>31 December 2026</li><li>Free entry</li></ul>" }),
    ).toBe(true);
  });

  it("reads 'No Ticket Required' from the description", async () => {
    expect(await freeOf({ description: "<p>No Ticket Required - Just Walk In!</p>" })).toBe(true);
  });

  it("does not take a complimentary extra of a paid event as free admission", async () => {
    // +Twelve's party and the Pokemon cable car, both read 2026-12-25.
    expect(
      await freeOf({ description: "<p>Enjoy 1 complimentary entry with 3 tickets purchased</p>" }),
    ).toBe(false);
    vi.mocked(upsertEvents).mockClear();
    expect(await freeOf({ description: "<p>Receive a complimentary silhouette card</p>" })).toBe(
      false,
    );
  });

  it("does not call an event free when its page sells tickets", async () => {
    expect(
      await freeOf({
        hoursDetails: "<li>Free entry before 6pm</li>",
        ticketOptions: [{ fields: { price: { value: "35" } } }],
      }),
    ).toBe(false);
  });
});

describe("sentosa — what the event pages hide reaches the digest", () => {
  const many = (n: number) =>
    Object.fromEntries(Array.from({ length: n }, (_, i) => [`event-${i}`, eventPage()])) as Record<
      string,
      string | Reply
    >;

  it("records one page that timed out as scattered, and stores the rest", async () => {
    const pages = many(20);
    pages["event-7"] = { error: "The operation was aborted due to timeout" };
    serve(pages, { listed: 20 });

    const result = await scrapeSentosa();

    expect(result.found).toBe(19);
    expect(drainFetchFailures()).toEqual([
      expect.objectContaining({
        source: "sentosa",
        url: pageUrl("event-7"),
        scattered: { checked: 20 },
      }),
    ]);
  });

  it("stops asking once the site refuses, and records the pages it left unread", async () => {
    const pages = many(20);
    for (let i = 3; i < 20; i++) pages[`event-${i}`] = { status: 429 };
    serve(pages, { listed: 20 });

    const result = await scrapeSentosa();

    expect(result.found).toBe(3);
    expect(requested().filter((u) => u.includes("/event-")).length).toBe(6);
    const failures = drainFetchFailures();
    expect(failures.every((f) => !f.scattered)).toBe(true);
    expect(failures.find((f) => f.status === 429)?.count).toBe(3);
    expect(failures.find((f) => /not requested/.test(f.error ?? ""))?.count).toBe(14);
  });

  it("names the pages that give no event name or dates", async () => {
    serve(
      {
        ok: eventPage(),
        unset: eventPage({ endDate: "0001-01-01T00:00:00Z" }),
        renamed: "<html><body>Beach Countdown</body></html>",
      },
      { listed: 1 },
    );

    await scrapeSentosa();

    expect(written().map((e) => e.source_id)).toEqual(["ok"]);
    const [warning, ...rest] = drainStructureWarnings();
    expect(rest).toEqual([]);
    expect(warning).toMatchObject({ source: "sentosa", url: pageUrl("unset") });
    expect(warning.detail).toContain("2 of 3 event pages");
    expect(warning.sample).toContain("renamed");
  });

  it("reports a listing that counts more events than the pages hold", async () => {
    serve({ a: eventPage(), b: eventPage() }, { listed: 51 });

    await scrapeSentosa();

    const [warning, ...rest] = drainStructureWarnings();
    expect(rest).toEqual([]);
    expect(warning).toMatchObject({ source: "sentosa", url: EVENTS_PAGE });
    expect(warning.detail).toContain("lists 51 events");
    expect(warning.detail).toContain("hold 2");
  });

  it("does not blame the pages for an event that ended last night and is still counted", async () => {
    serve(
      {
        a: eventPage(),
        yesterday: eventPage({
          startDate: "2026-12-24T10:00:00Z",
          endDate: "2026-12-24T15:30:00Z",
        }),
      },
      { listed: 2 },
    );

    await scrapeSentosa();

    expect(written().map((e) => e.source_id)).toEqual(["a"]);
    expect(drainStructureWarnings()).toEqual([]);
  });

  it("says so when the listing's count cannot be read", async () => {
    serve({ a: eventPage() }, { listing: { text: "<html></html>" } });

    await scrapeSentosa();

    const [warning, ...rest] = drainStructureWarnings();
    expect(rest).toEqual([]);
    expect(warning).toMatchObject({ source: "sentosa", url: EVENTS_PAGE });
    expect(warning.detail).toMatch(/resultCount/);
  });

  it("falls back to the API and the listing when the sitemap fails, and records why", async () => {
    const listed = { id: "guid", eventName: "Listed", detailPageUrl: [pageUrl("listed")] };
    serve({}, { sitemap: { status: 503 }, listing: { text: listingPage(1, [listed]) } });

    const result = await scrapeSentosa();

    expect(result.found).toBe(1);
    expect(requested()).toContain(API_URL);
    expect(drainFetchFailures()).toContainEqual(
      expect.objectContaining({ source: "sentosa", url: SITEMAP_URL, status: 503 }),
    );
  });

  it("reports a sitemap that names no event page, and falls back", async () => {
    serve({}, { sitemap: { text: sitemapOf("https://www.sentosa.com.sg/en/") } });

    await scrapeSentosa();

    expect(requested()).toContain(API_URL);
    expect(drainStructureWarnings()).toContainEqual(
      expect.objectContaining({ source: "sentosa", url: SITEMAP_URL }),
    );
  });
});

describe("sentosa — rows whose page left the sitemap", () => {
  const futureRow = (source_id: string): FutureRow => ({
    source_id,
    title: "Old Slug Show",
    start_time: "2027-02-01T02:00:00Z",
    updated_at: "2026-11-03T02:00:00Z",
  });

  it("reports a future row that no event page names any more", async () => {
    db.stored = [{ source_id: "guid-a", source_url: pageUrl("a"), end_time: null }];
    db.future = [futureRow("guid-a"), futureRow("old-slug")];
    serve({ a: eventPage() }, { listed: 1 });

    await scrapeSentosa();

    const [warning, ...rest] = drainStructureWarnings();
    expect(rest).toEqual([]);
    expect(warning).toMatchObject({ source: "sentosa", selector: "abandonedRows" });
    expect(warning.detail).toMatch(/^1 future active rows/);
    expect(warning.sample).toContain("old-slug");
  });

  it("skips that check when a page was not read, and says so", async () => {
    db.future = [futureRow("old-slug")];
    serve({ a: eventPage(), b: { status: 500 } }, { listed: 2 });

    await scrapeSentosa();

    expect(drainStructureWarnings()).toEqual([
      expect.objectContaining({ source: "sentosa", skippedCheck: "abandonedRows" }),
    ]);
  });
});
