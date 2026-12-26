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
 * against every active row that is not over, so a listing we only read part of (a page
 * that failed, a page cap, a detail page that failed) makes live rows look
 * abandoned. A false alarm every day is its own defect, so a partial run must
 * report nothing, and say in the digest that the check did not run.
 *
 * PR #194 review: "complete" must come from the source's own total (an empty
 * page before it is a gap, not the end), and "seen" means every card the
 * listing named, including one this run dropped before the upsert.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

type FutureRow = { source_id: string; title: string; start_time: string; updated_at: string };

const db = vi.hoisted(() => ({ futureActiveRows: [] as FutureRow[] }));

// Every table reads as empty except `events`, whose paged read returns the
// source's active rows that are not over: the read `findAbandonedRows` makes.
vi.mock("../../src/lib/store/supabase.js", () => {
  function chain(table: string) {
    const rows = () => (table === "events" ? db.futureActiveRows : []);
    const c: Record<string, unknown> = {};
    for (const op of [
      "select",
      "eq",
      "neq",
      "gt",
      "gte",
      "lt",
      "not",
      "in",
      "is",
      "or",
      "order",
      "update",
    ]) {
      c[op] = () => c;
    }
    c.range = () => Promise.resolve({ data: rows(), count: rows().length, error: null });
    // A read that is not paged: visitsg's look at the rows of its own ids (#453).
    // oxlint-disable-next-line unicorn/no-thenable -- the client's query is awaited itself
    c.then = (done: (r: unknown) => unknown) =>
      Promise.resolve({ data: rows(), error: null }).then(done);
    c.single = () => Promise.resolve({ data: null, error: null });
    c.maybeSingle = () => Promise.resolve({ data: null, error: null });
    return c;
  }
  return { supabase: { from: (table: string) => chain(table) } };
});
// No natgallery page is skipped as ended: the rows above are all to come.
vi.mock("../../src/lib/store/ended-rows.js", async (original) => ({
  ...(await original<typeof import("../../src/lib/store/ended-rows.js")>()),
  loadEndedRowIds: async () => new Set<string>(),
}));
vi.mock("../../src/lib/store/upsert.js", () => ({
  upsertEvents: vi.fn().mockResolvedValue({ created: 0, updated: 0 }),
  upsertOccurrences: vi.fn().mockResolvedValue({ created: 0 }),
}));
vi.mock("../../src/lib/occurrences/persist-occurrences.js", () => ({
  persistPendingOccurrences: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("../../src/lib/autofix/date-backstop.js", () => ({
  applyDateAutoFix: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("../../src/lib/price/price-backstop.js", () => ({
  applyPriceAutoFix: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("../../src/lib/dates/date-handler.js", () => ({
  extractDateTime: vi.fn().mockResolvedValue(null),
  scheduleToISO: vi.fn().mockReturnValue(null),
}));

import {
  drainStructureWarnings,
  resetStructureWarnings,
} from "../../src/lib/health/structure-warnings.js";
import { resetFetchFailures } from "../../src/lib/health/fetch-failure-stats.js";
import { structureWarningSignal } from "../../src/lib/health/health-history.js";
import { renderHealthDigest } from "../lib/render-digest.js";
import { scrapeGBTB } from "../../src/sources/gardens-by-the-bay.js";
import { parseLastPage } from "../../src/lib/handlers/nparks-listing.js";
import { scrapeNParks } from "../../src/sources/nparks.js";
import { scrapeSistic } from "../../src/sources/sistic.js";
import { scrapeVisitSG } from "../../src/sources/stb.js";
import { scrapeNatGallery } from "../../src/sources/national-gallery.js";
import { scrapeMandai } from "../../src/sources/mandai.js";
import { EVENTS_URL as SPORTSHUB_URL, scrapeSportsHub } from "../../src/sources/sports-hub.js";

const STALE_ID = "old-slug-show";

/** A stored future active row; spread it and set `source_id`. */
const STORED = {
  source_id: "",
  title: "Stored",
  start_time: "2027-01-20T11:00:00Z",
  updated_at: "2026-12-19T19:00:00Z",
};

/** The listed rows plus one future row the listing no longer mentions. */
function seed(...listedIds: string[]): void {
  db.futureActiveRows = [
    ...listedIds.map((source_id) => ({
      source_id,
      title: "Still Listed",
      start_time: "2027-01-10T12:00:00Z",
      updated_at: "2026-12-19T19:00:00Z",
    })),
    {
      source_id: STALE_ID,
      title: "Old Slug Show",
      start_time: "2027-02-01T12:00:00Z",
      updated_at: "2026-10-01T19:00:00Z",
    },
  ];
}

/**
 * This run's warnings for `source`: the abandoned-row report, the skip line,
 * and the rest. The check's Watch line for listed rows it did not update
 * (`kind: "unwritten"`) is none of them.
 */
function warningsOf(source: string) {
  const all = drainStructureWarnings().filter((w) => w.source === source);
  return {
    abandoned: all.filter((w) => w.selector === "abandonedRows" && !w.kind),
    skipped: all.filter((w) => w.skippedCheck === "abandonedRows"),
    other: all.filter((w) => w.selector !== "abandonedRows" && !w.skippedCheck),
  };
}

/**
 * The check's Watch lines for `source`: stored rows still listed but not
 * written this run (`kind: "unwritten"`), as how many rows each line counts and
 * the rows it names. The sentence around them is not behaviour.
 */
function heldLinesOf(source: string) {
  return drainStructureWarnings()
    .filter((w) => w.source === source && w.selector === "abandonedRows" && w.kind === "unwritten")
    .map((w) => ({ rows: Number.parseInt(w.detail, 10), sample: w.sample }));
}

/** Exactly the stale row, and not the listed one, reaches the digest. */
function expectStaleRowReported(source: string): void {
  const { abandoned, skipped } = warningsOf(source);
  expect(abandoned).toHaveLength(1);
  expect(abandoned[0].detail).toMatch(/^1 active rows that are not over/);
  expect(abandoned[0].sample).toContain(STALE_ID);
  expect(skipped).toEqual([]);
}

/** No row is reported, and the digest says the check did not run. */
function expectCheckSkipped(source: string) {
  const w = warningsOf(source);
  expect(w.abandoned).toEqual([]);
  expect(w.skipped).toHaveLength(1);
  expect(w.skipped[0].detail).toMatch(/^abandoned-row check skipped \(read \d+ of .+\)$/);
  return w;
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

  it("reports nothing, and says so, when a later page fails", async () => {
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

    expectCheckSkipped("gbtb");
  });

  it("reports nothing, and says so, when the page cap stops the walk before the last page", async () => {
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

    expectCheckSkipped("gbtb");
  });

  // A WAF or maintenance answer can be a 200 with no items. Before totalPages,
  // that is a gap: every row on pages 2-3 would read as abandoned.
  it("reports nothing, and says so, when a page before totalPages comes back empty", async () => {
    seed("new-year-lights");
    stubFetch((url) => ({
      ok: true,
      status: 200,
      json:
        gbtbPage(url) === 1
          ? { items: [gbtbItem("new-year-lights")], totalPages: 3, currentPageNum: 1 }
          : { items: [], totalPages: 3, currentPageNum: gbtbPage(url) },
    }));

    expect((await scrapeGBTB()).found).toBe(1);

    const { other } = expectCheckSkipped("gbtb");
    expect(other.map((w) => w.detail)).toEqual([
      "page 2 of 3 came back empty, before the listing's last page",
    ]);
  });

  // PR #592 review: page 2 counted as read, so every row on it read as abandoned.
  it.each<[string, number, unknown]>([
    ["an error, on the last page", 2, { error: "down" }],
    ["an error, before the last page", 3, { error: "down" }],
    ["null", 2, null],
    ["items of another type", 2, { items: {}, totalPages: 2 }],
    ["a total of zero and no list", 2, { totalPages: 2, resultTotal: 0 }],
  ])("reports only the wrong body when page 2 answers %s", async (_name, totalPages, body) => {
    seed("new-year-lights");
    stubFetch((url) => ({
      ok: true,
      status: 200,
      json:
        gbtbPage(url) === 1
          ? { items: [gbtbItem("new-year-lights")], totalPages, currentPageNum: 1 }
          : body,
    }));

    expect((await scrapeGBTB()).found).toBe(1);

    const { other } = expectCheckSkipped("gbtb");
    expect(other.map((w) => w.detail)).toEqual([
      "listing answered 200 with neither items nor searchResults",
    ]);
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

  /** The pager every live page carries; `next-last` holds the listing's page count. */
  function npPager(lastPage: number): string {
    return `<div class="card-listing-pagination"><ul class="pagination justify-content-center">
      <li class="page-item active" aria-current="page" data-pagerindex="1"><a role="button" class="page-link">1</a></li>
      <li class="page-item next-last " data-pagerindex="${lastPage}"><a role="button" class="page-link" aria-label="last page"></a></li>
    </ul></div>`;
  }

  function npPage(slugs: string[], lastPage = 1): string {
    const padding = "<!-- " + "x".repeat(1500) + " -->";
    return `<div class="event-list">${slugs.map(npCard).join(padding)}</div>${npPager(lastPage)}`;
  }

  function npPageNumber(init?: RequestInit): number {
    return Number(new URLSearchParams(String(init?.body ?? "")).get("currentPage"));
  }

  it("reads the page count from the pager the live listing serves", () => {
    // Copied from the 2026-12-20 listing: page 1 (16 pages) and page 16, the last.
    const first =
      '<li class="page-item next " data-pagerindex="2"><a role="button" class="page-link" tabindex="0" aria-label="next page"></a></li> ' +
      '<li class="page-item next-last " data-pagerindex="16"><a role="button" class="page-link" tabindex="0" aria-label="last page"></a></li>';
    const last =
      '<li class="page-item next disabled" data-pagerindex=""><a role="button" class="page-link" tabindex="-1" aria-label="next page"></a></li> ' +
      '<li class="page-item next-last disabled" data-pagerindex="16"><a role="button" class="page-link" tabindex="-1" aria-label="last page"></a></li>';
    expect(parseLastPage(first)).toBe(16);
    expect(parseLastPage(last)).toBe(16);
    expect(parseLastPage("<html><body>Scheduled maintenance</body></html>")).toBeNull();
  });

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

  it("reports nothing, and says so, when a later page fails", async () => {
    seed("nature-walk");
    stubFetch((url, init) => {
      if (!url.includes("nparks.gov.sg") || init?.method !== "POST") return notFound;
      return npPageNumber(init) === 1
        ? { ok: true, status: 200, text: npPage(["nature-walk"], 2) }
        : serverError;
    });

    expect((await scrapeNParks()).found).toBe(1);

    expectCheckSkipped("nparks");
  });

  it("reports nothing, and says so, when the page cap stops the walk before the last page", async () => {
    seed("walk-1");
    stubFetch((url, init) => {
      if (!url.includes("nparks.gov.sg") || init?.method !== "POST") return notFound;
      return { ok: true, status: 200, text: npPage([`walk-${npPageNumber(init)}`], 40) };
    });

    expect((await scrapeNParks()).found).toBe(30);

    expect(expectCheckSkipped("nparks").skipped[0].detail).toBe(
      "abandoned-row check skipped (read 30 of 40 pages)",
    );
  });

  // The check could not run while the cap was 5 pages (#262).
  it("reports a future row missing from a listing of 16 pages, as on 2026-12-20", async () => {
    seed("walk-1");
    stubFetch((url, init) => {
      if (!url.includes("nparks.gov.sg") || init?.method !== "POST") return notFound;
      return { ok: true, status: 200, text: npPage([`walk-${npPageNumber(init)}`], 16) };
    });

    expect((await scrapeNParks()).found).toBe(16);

    expectStaleRowReported("nparks");
  });

  // #805 review: page 3 of 3 counted as read, so its events read as abandoned.
  it.each([
    ["a page before the pager's last one", 3, 2],
    ["the pager's last page", 2, 2],
  ])("reports nothing, and says so, when %s has no cards", async (_name, pages, empty) => {
    seed("nature-walk");
    stubFetch((url, init) => {
      if (!url.includes("nparks.gov.sg") || init?.method !== "POST") return notFound;
      return npPageNumber(init) === 1
        ? { ok: true, status: 200, text: npPage(["nature-walk"], pages) }
        : { ok: true, status: 200, text: "<html><body>Scheduled maintenance</body></html>" };
    });

    expect((await scrapeNParks()).found).toBe(1);

    const { other } = expectCheckSkipped("nparks");
    expect(other.map((w) => w.detail)).toEqual([
      `page ${empty} of ${pages} had no event cards, so the listing has a gap`,
    ]);
  });

  it("reports nothing, and says so, when no page carries the pager's page count", async () => {
    seed("nature-walk");
    stubFetch((url, init) => {
      if (!url.includes("nparks.gov.sg") || init?.method !== "POST") return notFound;
      return npPageNumber(init) === 1
        ? { ok: true, status: 200, text: npPage(["nature-walk"]).replace(/next-last/, "gone") }
        : { ok: true, status: 200, text: "<div>empty</div>" };
    });

    expect((await scrapeNParks()).found).toBe(1);

    expectCheckSkipped("nparks");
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

  function sisticListing(total: number, failFrom = Infinity, emptyFrom = Infinity) {
    return (url: string): Reply => {
      if (url.includes("event-detail")) return { ok: true, status: 200, json: { event_date: "" } };
      const first = Number(new URL(url).searchParams.get("first") ?? 0);
      if (first >= failFrom) return serverError;
      const count = first >= emptyFrom ? 0 : Math.min(30, Math.max(0, total - first));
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

  it("reports nothing, and says so, when a later page fails", async () => {
    seed("e0");
    stubFetch(sisticListing(60, 30));

    expect((await scrapeSistic()).found).toBe(30);

    expectCheckSkipped("sistic");
  });

  it("reports nothing, and says so, when MAX_PAGES stops the walk short of total_records", async () => {
    seed("e0");
    stubFetch(sisticListing(2000));

    expect((await scrapeSistic()).found).toBe(1200);

    expectCheckSkipped("sistic");
  });

  it("reports nothing, and says so, when a page before total_records comes back empty", async () => {
    seed("e0");
    stubFetch(sisticListing(90, Infinity, 30));

    expect((await scrapeSistic()).found).toBe(30);

    const { other } = expectCheckSkipped("sistic");
    expect(other.map((w) => w.detail)).toEqual([
      "page 2 came back empty at record 30 of 90, before the listing's last page",
    ]);
  });

  // 2026-12-24: 290 rows read, but one event came twice and hid another. Counting
  // rows called that a full read, so the hidden show was reported as withdrawn
  // while still on sale. Here e29 comes twice and hides e30, on the second read too.
  it("reports nothing, and says so, when a repeated row hides another", async () => {
    seed("e0");
    const inner = sisticListing(60);
    stubFetch((url) => {
      const r = inner(url);
      const json = r.json as { data?: Array<{ alias: string }> };
      json.data?.forEach((e, i) => {
        if (e.alias === "e30") json.data![i] = row(29);
      });
      return r;
    });

    expect((await scrapeSistic()).found).toBe(59);

    const { skipped } = expectCheckSkipped("sistic");
    expect(skipped[0].detail).toContain("read 59 of 60 records");
  });

  // The walk ends at an empty page (#446), which does not prove that it read the
  // whole listing: only upstream's count does.
  it.each([
    ["is missing", {}],
    ["says 0 over a full page", { total_records: 0 }],
  ])("reports nothing, and says so, when total_records %s", async (_, count) => {
    seed("e0", "e35");
    stubFetch((url) => {
      if (url.includes("event-detail")) return { ok: true, status: 200, json: { event_date: "" } };
      const first = Number(new URL(url).searchParams.get("first") ?? 0);
      const onPage = Math.min(30, Math.max(0, 40 - first));
      const data = Array.from({ length: onPage }, (_, k) => row(first + k));
      return { ok: true, status: 200, json: { ...count, data } };
    });

    expect((await scrapeSistic()).found).toBe(40);

    const { skipped } = expectCheckSkipped("sistic");
    expect(skipped[0].detail).toContain("read 40 of an unknown number of records");
  });

  // The expired filter runs after the walk; the listing still names the show.
  it("does not report a listed event this run dropped as expired", async () => {
    seed("e0", "e1");
    const ended = {
      ...row(1),
      event_date: "Mon, 03 Aug - Sat, 08 Aug 2026",
      start_date: "Mon, 03 Aug 2026",
      end_date: "Sat, 08 Aug 2026",
    };
    stubFetch((url) =>
      url.includes("event-detail")
        ? { ok: true, status: 200, json: {} }
        : { ok: true, status: 200, json: { total_records: 2, data: [row(0), ended] } },
    );

    expect((await scrapeSistic()).found).toBe(1);

    expectStaleRowReported("sistic");
  });
});

describe("visitsg", () => {
  const FOOD = {
    cardTitle_t: "Singapore Food Festival",
    cardDescription_t: "<p>A celebration of local cuisine</p>",
    eventStartDate: "01-10-2027",
    eventEndDate: "01-20-2027",
    ctaUrl: "/festivals-events/singapore-food-festival",
    cardPillCategory: ["Food & Drink"],
  };

  function listing(...cardJson: string[]): Reply {
    const divs = cardJson.map((j) => `<div data-card="${j.replace(/"/g, "&#34;")}"></div>`);
    return { ok: true, status: 200, text: `<html><body>${divs.join("")}</body></html>` };
  }

  it("reports a future row missing from the listing page", async () => {
    seed("festivals-events-singapore-food-festival");
    stubFetch((url) =>
      url.includes("whats-happening/all-happenings") ? listing(JSON.stringify(FOOD)) : notFound,
    );

    expect((await scrapeVisitSG()).found).toBe(1);

    expectStaleRowReported("visitsg");
  });

  // #264: a card with no readable start date is not written. It is still
  // listed, so its stored row is not a slug change, but nothing updates that
  // row either: the digest names it with its stored date, as for sportshub.
  it("watches a stored future row whose card is listed without a readable start", async () => {
    seed("festivals-events-singapore-food-festival", "festivals-events-light");
    const undated = {
      ...FOOD,
      cardTitle_t: "Light Festival",
      ctaUrl: "/festivals-events/light",
      eventStartDate: "",
    };
    stubFetch((url) =>
      url.includes("whats-happening/all-happenings")
        ? listing(JSON.stringify(FOOD), JSON.stringify(undated))
        : notFound,
    );

    expect((await scrapeVisitSG()).found).toBe(1);

    const rows = drainStructureWarnings().filter(
      (w) => w.source === "visitsg" && w.selector === "abandonedRows",
    );
    const abandoned = rows.filter((w) => !w.kind).map((w) => w.sample);
    expect(abandoned).toEqual([expect.stringContaining(STALE_ID)]);
    expect(abandoned[0]).not.toContain("festivals-events-light");
    expect(rows.filter((w) => w.kind === "unwritten").map((w) => w.sample)).toEqual([
      "festivals-events-light (stored 2027-01-10)",
    ]);
  });

  // A card whose JSON does not parse has no id we can read, so the run cannot
  // tell its row from an abandoned one.
  it("reports nothing, and says so, when a listed card cannot be read", async () => {
    seed("festivals-events-singapore-food-festival");
    const broken = '{"cardTitle_t": "Light Festival", "ctaUrl": "/festivals-events/light" oops}';
    stubFetch((url) =>
      url.includes("whats-happening/all-happenings")
        ? listing(JSON.stringify(FOOD), broken)
        : notFound,
    );

    expect((await scrapeVisitSG()).found).toBe(1);

    expectCheckSkipped("visitsg");
  });

  // #120: no card read means no id seen, so every future row would look
  // abandoned. The run fails instead, and reports no row.
  it("reports no row when no listed card can be read", async () => {
    seed("festivals-events-singapore-food-festival");
    const broken = '{"cardTitle_t": "Light Festival", "ctaUrl": "/festivals-events/light" oops}';
    stubFetch((url) =>
      url.includes("whats-happening/all-happenings") ? listing(broken) : notFound,
    );

    await expect(scrapeVisitSG()).rejects.toThrow(/0 of 1 cards read/);

    expect(warningsOf("visitsg").abandoned).toEqual([]);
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

  it("reports nothing, and says so, when an event page fails with a server error", async () => {
    seed("art-alive");
    stubFetch((url) => {
      if (url === SITEMAP_URL) return { ok: true, status: 200, text: sitemap() };
      if (url === EVENT_URLS[0])
        return { ok: true, status: 200, text: detail(`Event ${url.slice(-12)}`) };
      return serverError;
    });

    expect((await scrapeNatGallery({ sleep: async () => {} })).found).toBe(1);

    expectCheckSkipped("natgallery");
  });

  // A dead sitemap url is common and permanent: counted as unread, it would
  // turn the check off for good.
  it("still checks when an event page is gone (404 or 410)", async () => {
    for (const status of [404, 410]) {
      seed("art-alive");
      stubFetch((url) => {
        if (url === SITEMAP_URL) return { ok: true, status: 200, text: sitemap() };
        if (url === EVENT_URLS[0]) return { ok: true, status: 200, text: detail("Art Alive") };
        return { ok: false, status };
      });

      expect((await scrapeNatGallery()).found).toBe(1);

      expectStaleRowReported("natgallery");
    }
  });

  it("does not report a page that loaded but held no event this run", async () => {
    seed("art-alive", "pop-quiz");
    stubFetch((url) => {
      if (url === SITEMAP_URL) return { ok: true, status: 200, text: sitemap() };
      if (url === EVENT_URLS[0]) return { ok: true, status: 200, text: detail("Art Alive") };
      // Loaded, but its JSON-LD lost endDate, so the scraper drops the event.
      return { ok: true, status: 200, text: "<html><head></head><body>Pop Quiz</body></html>" };
    });

    expect((await scrapeNatGallery()).found).toBe(1);

    expectStaleRowReported("natgallery");
  });

  // #419: the row of a page that loaded but held no event is seen, so it is
  // not abandoned, but nothing updates it and the site keeps its old date.
  it("watches a stored future row whose page loaded but held no event this run", async () => {
    db.futureActiveRows = [
      { ...STORED, source_id: "art-alive", start_time: "2027-01-16T03:00:00Z" },
      { ...STORED, source_id: "pop-quiz", start_time: "2027-01-23T03:00:00Z" },
    ];
    stubFetch((url) => {
      if (url === SITEMAP_URL) return { ok: true, status: 200, text: sitemap() };
      if (url === EVENT_URLS[0]) return { ok: true, status: 200, text: detail("Art Alive") };
      return { ok: true, status: 200, text: "<html><head></head><body>Pop Quiz</body></html>" };
    });

    expect((await scrapeNatGallery()).found).toBe(1);

    expect(heldLinesOf("natgallery")).toEqual([
      { rows: 1, sample: "pop-quiz (stored 2027-01-23)" },
    ]);
  });

  // PR #640 review: the digest said "read no start date" of a row whose date was
  // read, and which is left alone because the event is written under another id.
  describe("a stored festival programme that got a page of its own", () => {
    const programme =
      "https://www.nationalgallery.sg/sg/en/festivals/light-to-night-singapore-2027/programmes/pop-quiz.html";

    async function run(ownPage: string) {
      const pages = [programme, ownPage];
      stubFetch((url) => {
        if (pages.includes(url)) return { ok: true, status: 200, text: detail("POP! Quiz") };
        const locs = pages.map((u) => `<url><loc>${u}</loc></url>`).join("");
        return { ok: true, status: 200, text: `<urlset>${locs}</urlset>` };
      });
      expect((await scrapeNatGallery()).found).toBe(1);
      return drainStructureWarnings().filter((w) => w.selector === "abandonedRows");
    }

    it("is watched as a second row of the event, not as one without a date", async () => {
      db.futureActiveRows = [
        { ...STORED, source_id: "pop-quiz", start_time: "2027-01-16T03:00:00Z" },
        { ...STORED, source_id: "POP-Quiz", start_time: "2027-01-16T03:00:00Z" },
      ];
      expect(await run("https://www.nationalgallery.sg/sg/en/workshops/POP-Quiz.html")).toEqual([
        expect.objectContaining({
          selector: "abandonedRows",
          kind: "unwritten",
          detail:
            "1 active rows repeat an event that this run wrote under another id, so nothing " +
            "updates them and the site lists the event twice",
          sample: "pop-quiz (stored 2027-01-16)",
        }),
      ]);
    });

    it("is not mentioned when both pages have one id, so its row was written", async () => {
      db.futureActiveRows = [
        { ...STORED, source_id: "pop-quiz", start_time: "2027-01-16T03:00:00Z" },
      ];
      expect(await run("https://www.nationalgallery.sg/sg/en/workshops/pop-quiz.html")).toEqual([]);
    });
  });

  // light-to-night-2027 on 2026-12-20: the sitemap url redirects to a new
  // slug, so the run sees the new id and the old row is abandoned.
  it("reports the row of a page that now redirects to a new slug", async () => {
    seed("art-alive", "pop-quiz");
    stubFetch((url) => {
      if (url === SITEMAP_URL) return { ok: true, status: 200, text: sitemap() };
      if (url === EVENT_URLS[0]) return { ok: true, status: 200, text: detail("Art Alive") };
      return {
        ok: true,
        status: 200,
        url: "https://www.nationalgallery.sg/sg/en/workshops/pop-quiz-2027.html",
        text: "<html><head></head><body>Pop Quiz 2027</body></html>",
      };
    });

    expect((await scrapeNatGallery()).found).toBe(1);

    const { abandoned } = warningsOf("natgallery");
    expect(abandoned).toHaveLength(1);
    expect(abandoned[0].detail).toMatch(/^2 active rows that are not over/);
    expect(abandoned[0].sample).toContain("pop-quiz (");
  });
});

describe("mandai", () => {
  const PLUME = {
    title: "PLUME Cocktail Masterclass",
    dateLabels: "20 Jan 2027",
    timeLabels: ["7:00pm"],
    image: { src: "/dam/plume.jpg", alt: "" },
    ctaLink: "/en/discover-mandai/events/plume-cocktail.html",
    shortDescription: "An exclusive cocktail masterclass at $50 per person.",
  };

  function listing(cards: object[]): Reply {
    const props = JSON.stringify({ cardList: cards }).replace(/&/g, "&amp;").replace(/"/g, "&#34;");
    const html = `<html><body><div data-props="${props}"></div>${"<p>padding</p>".repeat(50)}</body></html>`;
    return { ok: true, status: 200, text: html };
  }

  function stubListing(cards: object[]): void {
    stubFetch((url) =>
      url.includes("mandai.com/en/discover-mandai/events.html") ? listing(cards) : notFound,
    );
  }

  it("reports a future row missing from the listing page", async () => {
    seed("plume-cocktail-masterclass");
    stubListing([PLUME]);

    expect((await scrapeMandai()).found).toBe(1);

    expectStaleRowReported("mandai");
  });

  // A date label the parser cannot read drops the card; the row is still
  // listed, so "slug change" would be the wrong diagnosis.
  it("does not report a listed card this run dropped before the upsert", async () => {
    seed("plume-cocktail-masterclass", "night-safari-trail");
    stubListing([
      PLUME,
      { ...PLUME, title: "Night Safari Trail", dateLabels: "Dates to be announced" },
    ]);

    expect((await scrapeMandai()).found).toBe(1);

    expectStaleRowReported("mandai");
  });

  // #419: the dropped card's stored row is seen, so it is not abandoned, but
  // nothing updates it and the site keeps its old date.
  it("watches a stored future row whose card is listed with a date label it cannot read", async () => {
    db.futureActiveRows = [
      { ...STORED, source_id: "plume-cocktail-masterclass" },
      { ...STORED, source_id: "night-safari-trail", start_time: "2027-01-24T11:00:00Z" },
    ];
    stubListing([
      PLUME,
      { ...PLUME, title: "Night Safari Trail", dateLabels: "Dates to be announced" },
    ]);

    expect((await scrapeMandai()).found).toBe(1);

    expect(heldLinesOf("mandai")).toEqual([
      { rows: 1, sample: "night-safari-trail (stored 2027-01-24)" },
    ]);
  });

  it("watches a stored future row whose card is listed without a date label", async () => {
    db.futureActiveRows = [
      { ...STORED, source_id: "plume-cocktail-masterclass" },
      { ...STORED, source_id: "night-safari-trail", start_time: "2027-01-24T11:00:00Z" },
    ];
    stubListing([PLUME, { ...PLUME, title: "Night Safari Trail", dateLabels: [] }]);

    expect((await scrapeMandai()).found).toBe(1);

    expect(heldLinesOf("mandai")).toEqual([
      { rows: 1, sample: "night-safari-trail (stored 2027-01-24)" },
    ]);
  });
});

// Stored sportshub rows carry the ids of the AEM cardListing blob. The legacy
// listing has others: its `/events/<slug>` collapses punctuation runs
// (`bts-world-tour-arirang-singapore`). Compared against the stored rows, it
// names every one of them as a slug change, so only a run that read the blob
// may check (#242).
describe("sportshub", () => {
  const LEGACY_URL = "https://www.thekallang.com.sg/events";
  const BTS = "bts-world-tour--arirang--in-singapore";
  const GNR = "guns-n--roses-2027";
  const detail: Reply = { ok: true, status: 200, text: "<html><body>detail</body></html>" };
  const BLOB_BREAK = { selector: "cardListing data-props cardList", url: SPORTSHUB_URL };

  function aemCard(slug: string, dates = ["2027-01-10"]) {
    return {
      title: `Show ${slug}`,
      displayDate: dates.length > 0 ? "10 Jan 2027" : "To be announced",
      dates,
      webDetailPath: `/en/things-to-do/events/${slug}.html`,
    };
  }

  function aemListing(...cardList: ReturnType<typeof aemCard>[]): Reply {
    const props = JSON.stringify({ cardList }).replace(/&/g, "&amp;").replace(/"/g, "&quot;");
    return {
      ok: true,
      status: 200,
      text: `<html><body><div data-cmp-is="cardListing" data-props="${props}"></div></body></html>`,
    };
  }

  function cardsPage(...hrefs: string[]): Reply {
    const cards = hrefs.map(
      (href) => `
        <div class="event-card col-lg-4">
          <div class="event-card__body">
            <a class="event-card__title" href="${href}">Show ${href}</a>
            <div class="event-card__time">10 Jan 2027</div>
          </div>
        </div>`,
    );
    return { ok: true, status: 200, text: `<html><body>${cards.join("")}</body></html>` };
  }

  /** The AEM page answers but holds no cardListing blob, so the legacy walk runs. */
  function stubLegacy(page0: Reply, page1: Reply): void {
    const emptyPage: Reply = { ok: true, status: 200, text: "<html></html>" };
    stubFetch((url) =>
      url === SPORTSHUB_URL
        ? { ok: true, status: 200, text: "<html><body>no listing</body></html>" }
        : url === LEGACY_URL
          ? page0
          : url === `${LEGACY_URL}?page=1`
            ? page1
            : url.startsWith(`${LEGACY_URL}?page=`)
              ? emptyPage
              : detail,
    );
  }

  it("reports a future row missing from the AEM listing", async () => {
    seed(BTS);
    stubFetch((url) => (url === SPORTSHUB_URL ? aemListing(aemCard(BTS)) : detail));

    expect((await scrapeSportsHub()).found).toBe(1);

    expectStaleRowReported("sportshub");
  });

  // A card whose dates are not out yet yields no row. It is still listed, so
  // "slug change" would be the wrong diagnosis (#294).
  it("does not report a listed card this run dropped for having no dates", async () => {
    seed(BTS, GNR);
    stubFetch((url) =>
      url === SPORTSHUB_URL ? aemListing(aemCard(GNR), aemCard(BTS, [])) : detail,
    );

    expect((await scrapeSportsHub()).found).toBe(1);

    expectStaleRowReported("sportshub");
  });

  // PR #327 review: a stored show whose card now has no dates (postponed to
  // "To be announced") is seen, so it is not abandoned, but this run writes
  // nothing for it and the site keeps its old date. The digest must name it,
  // with that date, and without escalating the subject.
  it("watches a stored future row whose card is listed without dates", async () => {
    db.futureActiveRows = [
      {
        source_id: GNR,
        title: "Show GNR",
        start_time: "2027-01-10T12:00:00Z",
        updated_at: "2026-12-19T19:00:00Z",
      },
      // 00:30 SGT on 2 Feb, so a UTC date would read a day early.
      {
        source_id: BTS,
        title: "Show BTS",
        start_time: "2027-02-01T16:30:00Z",
        updated_at: "2026-12-01T19:00:00Z",
      },
    ];
    stubFetch((url) =>
      url === SPORTSHUB_URL ? aemListing(aemCard(GNR), aemCard(BTS, [])) : detail,
    );

    expect((await scrapeSportsHub()).found).toBe(1);

    // The stub detail page has no info panel, so the parser's own line is left out.
    const { subject, text } = await renderHealthDigest({
      expectedEmptySources: ["activesg"],
      structureWarnings: drainStructureWarnings().filter((w) => w.selector === "abandonedRows"),
    });
    expect(text).toContain(
      "⚠️ Watch (1):\n" +
        "  - sportshub: 1 active rows are still listed, but this run read no start date for " +
        "them, so it did not update them and the site keeps their stored start: " +
        `${BTS} (stored 2027-02-02).\n`,
    );
    expect(text).not.toContain("Needs action");
    expect(subject).toBe("[SG Today] Scrape: 0 events, 0 auto-fixed, 0 need review");
  });

  it("reports nothing, and says so, when only the legacy listing names shows", async () => {
    seed(BTS, GNR);
    stubLegacy(cardsPage("/events/bts-world-tour-arirang-singapore", "/events/guns-n-roses-2027"), {
      ok: true,
      status: 200,
      text: "<html></html>",
    });

    expect((await scrapeSportsHub()).found).toBe(0);

    // The real fault is the AEM blob, so it gets its own line.
    const { other } = expectCheckSkipped("sportshub");
    expect(other).toContainEqual(expect.objectContaining(BLOB_BREAK));
  });

  it("reports nothing, and says so, when a legacy page fails", async () => {
    seed("show-a", "show-b");
    stubLegacy(cardsPage("/events/show-a"), serverError);

    expect((await scrapeSportsHub()).found).toBe(0);

    expectCheckSkipped("sportshub");
  });

  it("reports nothing, and says so, when the AEM page has cards and no blob", async () => {
    seed(BTS);
    stubFetch((url) =>
      url === SPORTSHUB_URL ? cardsPage(`/en/things-to-do/events/${BTS}.html`) : detail,
    );

    expect((await scrapeSportsHub()).found).toBe(0);

    const { other } = expectCheckSkipped("sportshub");
    expect(other).toContainEqual(expect.objectContaining(BLOB_BREAK));
  });

  // The day count keys on the detail, so a blob break must read the same
  // whether or not the cards of a page name shows, or it restarts at NEW.
  it("files a broken blob under one signal whether or not a page has cards", async () => {
    const blobBreakKeys = () =>
      warningsOf("sportshub")
        .other.filter((w) => w.selector === BLOB_BREAK.selector)
        .map((w) => structureWarningSignal(w).key);
    const empty: Reply = { ok: true, status: 200, text: "<html></html>" };

    stubLegacy(cardsPage("/events/show-a"), empty);
    await scrapeSportsHub();
    const withCards = blobBreakKeys();

    stubLegacy(empty, empty);
    await scrapeSportsHub();
    const without = blobBreakKeys();

    expect(withCards).toHaveLength(1);
    expect(without).toEqual(withCards);
  });
});
