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
import { isEventOver } from "@sg-today/types";

const db = await vi.hoisted(async () => {
  const { fakeSupabase } = await import("../helpers/supabase-fake.js");
  return fakeSupabase();
});
vi.mock("../../src/lib/store/supabase.js", () => ({ supabase: db.client }));
vi.mock("../../src/lib/store/upsert.js", () => import("../helpers/upsert-capture.js"));

import {
  drainFetchFailures,
  resetFetchFailures,
} from "../../src/lib/health/fetch-failure-stats.js";
import {
  drainStructureWarnings,
  resetStructureWarnings,
} from "../../src/lib/health/structure-warnings.js";
import { takeUpserted } from "../helpers/upsert-capture.js";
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

/** The rows of the run, once. */
const written = takeUpserted;
const writtenIds = () => written().map((e) => e.source_id);

/** A stored row that is on the site. */
const storedRow = (source_id: string, slug: string, end_time: string | null) => ({
  id: source_id,
  source: "sentosa",
  source_id,
  source_url: pageUrl(slug),
  title: "Stored Show",
  status: "active",
  start_time: "2026-11-01T02:00:00Z",
  end_time,
  is_recurring: false,
  updated_at: "2026-11-03T02:00:00Z",
});

beforeEach(() => {
  vi.stubGlobal("fetch", mockFetch);
  mockFetch.mockReset();
  takeUpserted();
  resetFetchFailures();
  resetStructureWarnings();
  db.reset();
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
    expect(writtenIds()).toEqual(slugs);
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
        end_time: "2026-12-30T16:00:00.000Z",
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
      // Midnight of the last day, which the site takes for all of that day (#182).
      expect(party.end_time).toBe("2026-12-30T16:00:00.000Z");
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

    expect(written()[0].end_time).toBe("2027-01-09T16:00:00.000Z");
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

    expect(writtenIds()).toEqual(["last-day"]);
  });

  it("writes the new end of a stored event whose run was cut short", async () => {
    db.reset({
      events: [
        storedRow("guid-short", "cut-short", "2027-03-30T16:00:00Z"),
        storedRow("guid-over", "long-over", "2026-05-30T16:00:00Z"),
      ],
    });
    const over = { startDate: "2026-05-01T02:00:00Z", endDate: "2026-05-31T02:00:00Z" };
    serve({
      "cut-short": eventPage(over),
      "long-over": eventPage(over),
      running: eventPage(),
    });

    await scrapeSentosa();

    expect(writtenIds()).toEqual(["guid-short", "running"]);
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
  /** The row as stored, its address with our utm tags. */
  const liveMusic = {
    ...storedRow(guid, "live-music", "2026-11-28T16:00:00Z"),
    source_url: `${pageUrl("live-music")}?utm_source=sgtoday&utm_medium=event_card`,
  };

  it("writes to the row stored for that page, whose id the page does not carry", async () => {
    db.reset({ events: [liveMusic] });
    serve({ "live-music": eventPage(), "new-event": eventPage() }, { listed: 2 });

    await scrapeSentosa();

    expect(writtenIds()).toEqual([guid, "new-event"]);
  });

  it("finds the stored row past the first page of the read", async () => {
    const old = Array.from({ length: 1000 }, (_, i) =>
      storedRow(`old-${String(i).padStart(4, "0")}`, `old-${i}`, "2025-01-01T00:00:00Z"),
    );
    db.reset({ events: [...old, { ...liveMusic, id: "z-last" }] });
    serve({ "live-music": eventPage() }, { listed: 1 });

    await scrapeSentosa();

    expect(writtenIds()).toEqual([guid]);
  });

  it("writes the fallback listing's event to the row its page has, not a second one", async () => {
    // A run whose sitemap failed reads the listing, which names events by GUID.
    db.reset({ events: [storedRow("new-event", "new-event", "2027-01-30T16:00:00Z")] });
    const listed = {
      id: "a".repeat(32),
      eventName: "New Event",
      startDate: "2026-12-31T10:00:00Z",
      endDate: "2027-01-31T10:00:00Z",
      detailPageUrl: [pageUrl("new-event")],
    };
    serve({}, { sitemap: { status: 503 }, listing: { text: listingPage(1, [listed]) } });

    await scrapeSentosa();

    expect(writtenIds()).toEqual(["new-event"]);
  });

  it("fails when the stored rows cannot be read: written blind, every event would get a second row", async () => {
    db.fault = () => ({ error: { message: "statement timeout" } });
    serve({ "live-music": eventPage() }, { listed: 1 });

    await expect(scrapeSentosa()).rejects.toThrow(/stored rows.*statement timeout/);
    expect(written()).toEqual([]);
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

  it("names a page that gives no usable date, and each field it lacks", async () => {
    serve(
      {
        ok: eventPage(),
        fine: eventPage(),
        unset: eventPage({ endDate: "0001-01-01T00:00:00Z" }),
        blank: "<html><body>Beach Countdown</body></html>",
      },
      { listed: 1 },
    );

    await scrapeSentosa();

    expect(writtenIds()).toEqual(["ok", "fine"]);
    const LIST = "event page __JSS_STATE__ context.pageData.dataSourceFields";
    const left = (n: number, field: string) =>
      `${n} of 4 listed events have no usable ${field}, so this run did not write them`;
    expect(drainStructureWarnings()).toEqual([
      expect.objectContaining({
        selector: `${LIST} eventName.value`,
        detail: left(1, "eventName.value"),
        sample: "blank",
        kind: "unwritten",
      }),
      expect.objectContaining({
        selector: `${LIST} startDate.value`,
        detail: left(1, "startDate.value"),
        sample: "blank",
        kind: "unwritten",
      }),
      expect.objectContaining({
        selector: `${LIST} endDate.value`,
        detail: left(2, "endDate.value"),
        sample: 'unset ("0001-01-01T00:00:00Z"); blank',
        kind: "unwritten",
      }),
    ]);
  });

  it("escalates a field renamed on every page, and falls back to the listings", async () => {
    const renamed = eventPage().replace('"startDate"', '"startsOn"');
    serve({ a: renamed, b: renamed }, { listed: 2 });

    await scrapeSentosa();

    expect(written()).toEqual([]);
    expect(requested()).toContain(API_URL);
    const warning = drainStructureWarnings().find((w) => w.selector.endsWith("startDate.value"));
    expect(warning?.detail).toContain("2 of 2 listed events have no usable startDate.value");
    expect(warning?.detail).toContain("the field was probably renamed");
    expect(warning?.kind).toBeUndefined();
  });

  it("does not call a stored event abandoned when its page gives no date", async () => {
    db.reset({ events: [storedRow("guid-a", "a", "2027-02-01T00:00:00Z")] });
    serve({ a: eventPage({ startDate: "TBC" }), b: eventPage(), c: eventPage() }, { listed: 3 });

    await scrapeSentosa();

    const abandoned = drainStructureWarnings().filter((w) => w.selector === "abandonedRows");
    expect(abandoned).toEqual([
      expect.objectContaining({
        detail: expect.stringMatching(/^1 active rows are still listed/),
        sample: expect.stringContaining("guid-a"),
        kind: "unwritten",
      }),
    ]);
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

    expect(writtenIds()).toEqual(["a"]);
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
    const listed = {
      id: "guid",
      eventName: "Listed",
      startDate: "2026-12-31T10:00:00Z",
      endDate: "2027-01-31T10:00:00Z",
      detailPageUrl: [pageUrl("listed")],
    };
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
  const runsOn = "2027-02-01T02:00:00Z";

  it("reports a row that is not over and that no event page names any more", async () => {
    db.reset({
      events: [
        storedRow("guid-a", "a", runsOn),
        storedRow("old-slug", "old-slug", runsOn),
        storedRow("guid-over", "over", "2026-11-30T02:00:00Z"),
      ],
    });
    serve({ a: eventPage() }, { listed: 1 });

    await scrapeSentosa();

    const [warning, ...rest] = drainStructureWarnings();
    expect(rest).toEqual([]);
    expect(warning).toMatchObject({ source: "sentosa", selector: "abandonedRows" });
    expect(warning.detail).toMatch(/^1 active rows that are not over/);
    expect(warning.sample).toContain("old-slug");
  });

  it("skips that check when a page was not read, and says so", async () => {
    db.reset({ events: [storedRow("old-slug", "old-slug", runsOn)] });
    serve({ a: eventPage(), b: { status: 500 } }, { listed: 2 });

    await scrapeSentosa();

    expect(drainStructureWarnings()).toEqual([
      expect.objectContaining({
        source: "sentosa",
        detail: "abandoned-row check skipped (read 1 of 2 event pages)",
        skippedCheck: "abandonedRows",
      }),
    ]);
  });

  it("does the check when the page not read is gone from the site", async () => {
    db.reset({ events: [storedRow("guid-b", "b", runsOn)] });
    serve({ a: eventPage(), b: { status: 404 } }, { listed: 1 });

    await scrapeSentosa();

    expect(drainStructureWarnings()).toEqual([
      expect.objectContaining({
        selector: "abandonedRows",
        sample: expect.stringContaining("guid-b"),
      }),
    ]);
  });

  it("skips it on a run that read the listing, which names a part of the events", async () => {
    db.reset({ events: [storedRow("old-slug", "old-slug", runsOn)] });
    const listed = {
      id: "a".repeat(32),
      eventName: "Listed",
      startDate: "2026-12-31T10:00:00Z",
      endDate: "2027-01-31T10:00:00Z",
      detailPageUrl: [pageUrl("listed")],
    };
    serve({}, { sitemap: { status: 503 }, listing: { text: listingPage(1, [listed]) } });

    await scrapeSentosa();

    expect(writtenIds()).toEqual(["a".repeat(32)]);
    expect(drainStructureWarnings()).toEqual([
      expect.objectContaining({ source: "sentosa", skippedCheck: "abandonedRows" }),
    ]);
  });
});
