import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("../../src/lib/store/supabase.js", () => ({
  supabase: {
    from: () => ({
      select: () => ({
        eq: () => ({
          eq: () => ({
            single: () => Promise.resolve({ data: null }),
          }),
        }),
      }),
    }),
  },
}));
vi.mock("../../src/lib/store/upsert.js", () => ({
  upsertEvents: vi.fn().mockResolvedValue({ created: 0, updated: 0 }),
  upsertOccurrences: vi.fn().mockResolvedValue({ created: 0 }),
}));

const mockShouldGenerate = vi.fn().mockReturnValue(false);
const mockParseOccurrenceText = vi.fn().mockReturnValue(null);
const mockGenerateOccurrences = vi.fn().mockReturnValue([]);

vi.mock("../../src/lib/occurrences/occurrence-classifier.js", () => ({
  shouldGenerateOccurrences: (...args: unknown[]) => mockShouldGenerate(...args),
}));
vi.mock("../../src/lib/occurrences/occurrence-text-parser.js", () => ({
  parseOccurrenceText: (...args: unknown[]) => mockParseOccurrenceText(...args),
}));
vi.mock("../../src/lib/occurrences/occurrence-generator.js", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("../../src/lib/occurrences/occurrence-generator.js")>();
  return {
    ...actual,
    generateOccurrences: (...args: unknown[]) => mockGenerateOccurrences(...args),
  };
});
vi.mock("../../src/lib/category/categorize.js", () => ({
  categorizeEvent: vi.fn().mockReturnValue("others"),
}));

const mockFetch = vi.fn();
vi.stubGlobal("fetch", mockFetch);

import { upsertEvents } from "../../src/lib/store/upsert.js";
import {
  scrapeLuma,
  fetchListing,
  buildImageUrl,
  normalizeEvent,
  filterSeriesParents,
  filterOutsideSingapore,
  CATEGORY_SLUGS,
} from "../../src/sources/luma.js";
import {
  drainFetchFailures,
  resetFetchFailures,
} from "../../src/lib/health/fetch-failure-stats.js";
import {
  drainStructureWarnings,
  resetStructureWarnings,
} from "../../src/lib/health/structure-warnings.js";
import type { LumaEventEntry } from "../../src/sources/luma.js";
import type { EventInsert } from "@sg-today/types";

function makeEntry(overrides: Record<string, unknown> = {}): LumaEventEntry {
  const eventOverrides = (overrides.event as Record<string, unknown>) ?? {};
  const ticketOverrides = (overrides.ticket_info as Record<string, unknown>) ?? {};
  return {
    api_id: "evt-001",
    start_at: "2026-06-18T06:00:00.000Z",
    ticket_info: {
      price: null,
      is_free: true,
      max_price: null,
      is_sold_out: false,
      ...ticketOverrides,
    },
    event: {
      api_id: "evt-001",
      name: "Singapore AI Meetup",
      url: "3dialcit",
      start_at: "2026-06-18T06:00:00.000Z",
      end_at: "2026-06-18T07:00:00.000Z",
      timezone: "Asia/Singapore",
      cover_url: "https://images.lumacdn.com/uploads/33/abc.png",
      event_type: "independent",
      recurrence_id: null,
      location_type: "offline",
      geo_address_info: {
        address: "La Saigon Cafe",
        short_address: "914 E Coast Rd, Singapore",
        city: "Singapore",
        country: "Singapore",
      },
      ...eventOverrides,
    },
    ...overrides,
  } as LumaEventEntry;
}

/**
 * Wrap a list of entries in the __NEXT_DATA__ HTML envelope luma.com/singapore
 * serves. Pass `placeApiId` to include the `place` node the live page carries.
 */
function makeListingHtml(entries: LumaEventEntry[], placeApiId?: string): string {
  const data: Record<string, unknown> = { events: entries };
  if (placeApiId) data.place = { api_id: placeApiId, name: "Singapore" };
  const payload = {
    props: { pageProps: { initialData: { data } } },
  };
  return `<html><head><script id="__NEXT_DATA__" type="application/json">${JSON.stringify(
    payload,
  )}</script></head><body></body></html>`;
}

/**
 * The envelope luma.com/discover/singapore/<slug> serves: the place is fixed by
 * the URL, and `initialEvents` is the category's first 25 entries.
 */
function makeCategoryHtml(entries: LumaEventEntry[]): string {
  const payload = {
    props: {
      countryCode: "SG",
      pageProps: {
        place: { api_id: "discplace-mUbtdfNjfWaLQ72", slug: "singapore", name: "Singapore" },
        categoryPage: {},
        initialEvents: entries,
      },
    },
  };
  return `<html><head><script id="__NEXT_DATA__" type="application/json">${JSON.stringify(
    payload,
  )}</script></head><body></body></html>`;
}

/**
 * Default route: every category page is empty, anything unexpected rejects.
 * A test's `mockResolvedValueOnce` (the popular page) still wins for the
 * first call.
 */
function defaultRoute(url: string) {
  if (url.startsWith("https://luma.com/discover/singapore/")) {
    return Promise.resolve({
      ok: true,
      status: 200,
      text: () => Promise.resolve(makeCategoryHtml([])),
    });
  }
  return Promise.reject(new Error(`unexpected url ${url}`));
}

beforeEach(() => {
  mockFetch.mockReset();
  mockFetch.mockImplementation(defaultRoute);
  resetFetchFailures();
  resetStructureWarnings();
  vi.mocked(upsertEvents).mockClear();
  mockShouldGenerate.mockReturnValue(false);
  mockParseOccurrenceText.mockReturnValue(null);
  mockGenerateOccurrences.mockReturnValue([]);
  vi.mocked(upsertEvents).mockResolvedValue({ created: 0, updated: 0 });
});

describe("luma normalizeEvent", () => {
  it("maps name/start/end/venue/image/source from the entry", () => {
    const ev = normalizeEvent(makeEntry());
    expect(ev.title).toBe("Singapore AI Meetup");
    expect(ev.source).toBe("luma");
    // source_id must be the stable api_id (evt-...), not the URL slug.
    expect(ev.source_id).toBe("evt-001");
    expect(ev.source_url).toBe("https://luma.com/3dialcit");
    expect(ev.image_url).toBe("https://images.lumacdn.com/uploads/33/abc.png");
    // start_at is already an absolute UTC instant — use it verbatim.
    expect(ev.start_time).toBe("2026-06-18T06:00:00.000Z");
    expect(ev.end_time).toBe("2026-06-18T07:00:00.000Z");
  });

  it("preserves the absolute UTC instant regardless of event timezone (no double conversion)", () => {
    // A foreign-tz event: start_at is still an absolute UTC instant.
    const ev = normalizeEvent(
      makeEntry({
        start_at: "2026-07-01T12:30:00.000Z",
        event: { timezone: "America/New_York", start_at: "2026-07-01T12:30:00.000Z" },
      }),
    );
    expect(ev.start_time).toBe("2026-07-01T12:30:00.000Z");
  });
});

describe("luma price + sold-out", () => {
  it("free event → is_free true, null price", () => {
    const ev = normalizeEvent(makeEntry());
    expect(ev.is_free).toBe(true);
    expect(ev.price_min).toBeNull();
  });

  it("paid event with cents → price in dollars, currency upcased", () => {
    const ev = normalizeEvent(
      makeEntry({
        ticket_info: {
          is_free: false,
          price: { cents: 3500, currency: "sgd", is_flexible: false },
        },
      }),
    );
    expect(ev.is_free).toBe(false);
    expect(ev.price_min).toBe(35);
    expect(ev.price_max).toBe(35);
    expect(ev.currency).toBe("SGD");
  });

  // P1b — Luma marks community-meetup RSVP events with `price: null, is_free: false`
  // (the approval gate is for capacity/RSVP, not payment). Every genuinely paid
  // event on luma carries a non-null `price.cents` value; conversely a null
  // `price` always means "no charge". The `require_approval` flag is orthogonal
  // to payment — it appears on both free RSVP meetups and on paid events that
  // gate ticket sale on host approval.
  // See docs/audits/event/2026-06-21-price-fix-plan.md §P1b.
  it("approval-gated free community meetup (price null, is_free false, require_approval true) → is_free true", () => {
    const ev = normalizeEvent(
      makeEntry({
        ticket_info: { is_free: false, price: null, require_approval: true },
      }),
    );
    expect(ev.is_free).toBe(true);
    expect(ev.price_min).toBeNull();
    expect(ev.price_max).toBeNull();
  });

  it("approval-not-required free meetup (price null, is_free false, require_approval false) → is_free true", () => {
    // e.g. "Codex Community Meetup Singapore" — RSVP-only, no approval, no charge.
    const ev = normalizeEvent(
      makeEntry({
        ticket_info: { is_free: false, price: null, require_approval: false },
      }),
    );
    expect(ev.is_free).toBe(true);
    expect(ev.price_min).toBeNull();
  });

  it("paid event with approval gate (price.cents > 0, is_free false, require_approval true) → is_free false, price preserved", () => {
    // e.g. "have you met? Vol. 5" — $60 ticket gated on host approval.
    const ev = normalizeEvent(
      makeEntry({
        ticket_info: {
          is_free: false,
          price: { cents: 6000, currency: "sgd", is_flexible: false },
          require_approval: true,
        },
      }),
    );
    expect(ev.is_free).toBe(false);
    expect(ev.price_min).toBe(60);
    expect(ev.price_max).toBe(60);
  });

  it("zero-cents price (price.cents=0) → is_free true (existing behaviour)", () => {
    const ev = normalizeEvent(
      makeEntry({
        ticket_info: {
          is_free: true,
          price: { cents: 0, currency: "sgd", is_flexible: false },
        },
      }),
    );
    expect(ev.is_free).toBe(true);
    expect(ev.price_min).toBe(0);
  });

  it("sold-out flag propagates", () => {
    const ev = normalizeEvent(
      makeEntry({ ticket_info: { is_free: false, is_sold_out: true, price: null } }),
    );
    expect(ev.is_sold_out).toBe(true);
  });

  // ticket_info.is_sold_out is a real upstream answer, so the row records
  // that it was checked — the web only badges "Sold out" when
  // is_sold_out_known is true (migration 20260903000000 backfilled luma rows
  // to true for exactly this reason; rows created since got false).
  it("marks sold-out state as known when ticket_info carries it", () => {
    const ev = normalizeEvent(
      makeEntry({ ticket_info: { is_free: false, is_sold_out: true, price: null } }),
    );
    expect(ev.is_sold_out_known).toBe(true);
  });

  // The `?? { is_sold_out: false }` fallback is a guess, not an observation.
  it("marks sold-out state unknown when the entry has no ticket_info", () => {
    const entry = makeEntry();
    delete (entry as Partial<LumaEventEntry>).ticket_info;
    const ev = normalizeEvent(entry);
    expect(ev.is_sold_out).toBe(false);
    expect(ev.is_sold_out_known).toBe(false);
  });

  // Pre-migration schema: an unknown column fails the whole upsert request.
  it("does not set is_sold_out_known when ON_SALE_COLUMN is off", () => {
    process.env.ON_SALE_COLUMN = "0";
    try {
      const ev = normalizeEvent(makeEntry());
      expect(ev).not.toHaveProperty("is_sold_out_known");
    } finally {
      delete process.env.ON_SALE_COLUMN;
    }
  });
});

describe("luma filterSeriesParents", () => {
  it("keeps independent events", () => {
    const kept = filterSeriesParents([makeEntry()]);
    expect(kept).toHaveLength(1);
  });

  it("drops series-parent containers, keeps child events", () => {
    const parent = makeEntry({
      api_id: "evt-parent",
      event: { api_id: "evt-parent", event_type: "series", recurrence_id: null },
    });
    const child = makeEntry({
      api_id: "evt-child",
      event: { api_id: "evt-child", event_type: "independent", recurrence_id: "rec-1" },
    });
    const kept = filterSeriesParents([parent, child]);
    expect(kept.map((e) => e.api_id)).toEqual(["evt-child"]);
  });
});

describe("scrapeLuma", () => {
  it("parses __NEXT_DATA__ and digs to props.pageProps.initialData.data.events", async () => {
    mockFetch.mockResolvedValueOnce({
      ok: true,
      status: 200,
      text: () =>
        Promise.resolve(
          makeListingHtml([
            makeEntry(),
            makeEntry({ api_id: "evt-002", event: { api_id: "evt-002", name: "Second" } }),
          ]),
        ),
    });
    const res = await scrapeLuma();
    expect(res.found).toBe(2);
    expect(upsertEvents).toHaveBeenCalledOnce();
    const upserted = vi.mocked(upsertEvents).mock.calls[0][0] as EventInsert[];
    expect(upserted.every((e) => e.source === "luma")).toBe(true);
  });

  it("throws on non-200 response", async () => {
    mockFetch.mockResolvedValueOnce({ ok: false, status: 503, text: () => Promise.resolve("") });
    await expect(scrapeLuma()).rejects.toThrow(/503/);
  });

  it("bounds the listing fetch with an abort signal (M6: no hang stalls the fast group)", async () => {
    mockFetch.mockResolvedValueOnce({
      ok: true,
      status: 200,
      text: () => Promise.resolve(makeListingHtml([makeEntry()])),
    });
    await scrapeLuma();
    const [, init] = mockFetch.mock.calls[0];
    expect(init?.signal).toBeInstanceOf(AbortSignal);
  });

  it("throws when the events node is missing (schema drift surfaces loudly)", async () => {
    mockFetch.mockResolvedValueOnce({
      ok: true,
      status: 200,
      text: () =>
        Promise.resolve(`<script id="__NEXT_DATA__" type="application/json">{"props":{}}</script>`),
    });
    await expect(scrapeLuma()).rejects.toThrow();
  });

  it("empty events array → found 0, no upsert", async () => {
    mockFetch.mockResolvedValueOnce({
      ok: true,
      status: 200,
      text: () => Promise.resolve(makeListingHtml([])),
    });
    const res = await scrapeLuma();
    expect(res.found).toBe(0);
    expect(upsertEvents).not.toHaveBeenCalled();
  });
});

describe("luma buildImageUrl", () => {
  it("returns the absolute cover_url", () => {
    expect(buildImageUrl(makeEntry())).toBe("https://images.lumacdn.com/uploads/33/abc.png");
  });
  it("returns null when cover_url missing", () => {
    expect(buildImageUrl(makeEntry({ event: { cover_url: null } }))).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// HTML-only listing: the popular page + every city-scoped category page
// (2026-12-05).
//
// luma.com/singapore is "Popular events in Singapore" — a curated subset (33
// entries on 2026-12-05), not the city's full feed. luma.com/ai alone listed
// 75 Singapore events that day and 63 of them had never reached the DB. Each
// category has a city-scoped page, luma.com/discover/singapore/<slug>, whose
// SSR blob carries `pageProps.place` (Singapore, fixed by the URL — verified
// IP-independent by fetching /discover/tokyo/ai from a Singapore IP and
// getting 25 Japanese events) and `pageProps.initialEvents`: the first 25
// entries of that category.
//
// HTML only, by decision: Luma's ToS restricts access to "our publicly
// supported interfaces", and api.lu.ma/discover/* is not in Luma's documented
// API. So ai/tech/arts are cut at 25 — reported as truncated every run,
// never silent.
// ---------------------------------------------------------------------------

const PLACE_ID = "discplace-mUbtdfNjfWaLQ72";

function entryWithId(
  id: string,
  startAt = "2026-12-10T10:00:00.000Z",
  geo: Record<string, unknown> = { city: "Singapore", country: "Singapore", country_code: "SG" },
): LumaEventEntry {
  return makeEntry({
    api_id: id,
    start_at: startAt,
    event: { api_id: id, start_at: startAt, url: id, geo_address_info: geo },
  });
}

function range(prefix: string, n: number): LumaEventEntry[] {
  return Array.from({ length: n }, (_, i) => entryWithId(`${prefix}-${i}`));
}

function okHtml(html: string) {
  return { ok: true, status: 200, text: () => Promise.resolve(html) };
}

const CATEGORY_URL = "https://luma.com/discover/singapore/";

function routeFetch(popularHtml: string, categories: Record<string, unknown> = {}) {
  mockFetch.mockImplementation((url: string) => {
    if (url === "https://luma.com/singapore") return Promise.resolve(okHtml(popularHtml));
    if (url.startsWith(CATEGORY_URL)) {
      const page = categories[url.slice(CATEGORY_URL.length)];
      if (page === undefined) return Promise.resolve(okHtml(makeCategoryHtml([])));
      if (page instanceof Error) return Promise.reject(page);
      if (typeof page === "string") return Promise.resolve(okHtml(page));
      return Promise.resolve(page);
    }
    return Promise.reject(new Error(`unexpected url ${url}`));
  });
}

function fetchedUrls(): string[] {
  return mockFetch.mock.calls.map(([u]) => String(u));
}

describe("luma fetchListing — popular page + city-scoped category pages", () => {
  it("fetches luma.com/singapore and every category page under /discover/singapore/", async () => {
    routeFetch(makeListingHtml(range("p", 2)));
    await fetchListing();

    const urls = fetchedUrls();
    expect(urls[0]).toBe("https://luma.com/singapore");
    expect(urls.slice(1)).toEqual(CATEGORY_SLUGS.map((s) => `${CATEGORY_URL}${s}`));
    // The twelve categories on luma.com/discover → "Browse by Category".
    expect([...CATEGORY_SLUGS].sort()).toEqual(
      [
        "ai",
        "arts",
        "books",
        "climate",
        "crypto",
        "family",
        "fitness",
        "food",
        "games",
        "running",
        "tech",
        "wellness",
      ].sort(),
    );
    for (const [, init] of mockFetch.mock.calls) {
      expect(init?.signal).toBeInstanceOf(AbortSignal);
    }
  });

  // BEHAVIOUR CHANGE (2026-12-05): from 2026-10-20 fetchListing walked
  // api.lu.ma/discover/get-paginated-events past the SSR first page. Luma's
  // ToS ("you must not access the Service by any means other than our
  // publicly supported interfaces") rules that endpoint out — it is not in
  // Luma's documented API — so the walk was removed deliberately, accepting
  // the truncation it used to repair.
  it("never requests the discover API, even when the popular page sits at its page size", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    routeFetch(makeListingHtml(range("p", 20), PLACE_ID), {
      ai: makeCategoryHtml(range("ai", 25)),
    });
    await fetchListing();

    const hosts = fetchedUrls().map((u) => new URL(u).host);
    expect(hosts.every((h) => h === "luma.com")).toBe(true);
    vi.mocked(console.error).mockRestore();
  });

  it("reaches category events the popular page does not list (the luma.com/ai miss)", async () => {
    routeFetch(makeListingHtml(range("p", 2)), {
      ai: makeCategoryHtml([entryWithId("evt-ai-salon"), entryWithId("evt-claude-101")]),
      tech: makeCategoryHtml([entryWithId("evt-qoder-devcon")]),
    });
    const ids = (await fetchListing()).map((e) => e.event.api_id);
    // Popular first, then categories in CATEGORY_SLUGS order (tech before ai).
    expect(ids).toEqual(["p-0", "p-1", "evt-qoder-devcon", "evt-ai-salon", "evt-claude-101"]);
  });

  it("dedupes an event listed on the popular page and in several categories", async () => {
    const shared = entryWithId("evt-shared");
    routeFetch(makeListingHtml([shared]), {
      ai: makeCategoryHtml([shared, entryWithId("evt-ai")]),
      tech: makeCategoryHtml([shared]),
    });
    const ids = (await fetchListing()).map((e) => e.event.api_id);
    expect(ids).toEqual(["evt-shared", "evt-ai"]);
  });

  it("clean run below every page size records no fetch failure and no structure warning", async () => {
    routeFetch(makeListingHtml(range("p", 19)), {
      ai: makeCategoryHtml(range("ai", 24)),
      family: makeCategoryHtml(range("fam", 9)),
    });
    const entries = await fetchListing();
    expect(entries).toHaveLength(52);
    expect(drainFetchFailures()).toEqual([]);
    expect(drainStructureWarnings()).toEqual([]);
  });

  it("a category page at the 25-entry page size → console.error + truncation warning naming it", async () => {
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    routeFetch(makeListingHtml(range("p", 2)), {
      ai: makeCategoryHtml(range("ai", 25)),
      books: makeCategoryHtml(range("bk", 4)),
    });
    await fetchListing();

    const trunc = drainStructureWarnings().filter((w) => /truncated/i.test(w.detail));
    expect(trunc).toHaveLength(1);
    expect(trunc[0].source).toBe("luma");
    expect(trunc[0].selector).toContain("discover/singapore/ai");
    expect(trunc[0].detail).toMatch(/25/);
    expect(trunc[0].url).toBe(`${CATEGORY_URL}ai`);
    // An upstream ceiling (Luma's ToS rule out the paginated API), not a break:
    // the digest reports it every run without escalating the subject.
    expect(trunc[0].truncation).toBe("upstream");
    expect(errSpy.mock.calls.some((c) => /truncated/i.test(String(c[0])))).toBe(true);
    errSpy.mockRestore();
  });

  it("category page non-OK → recordFetchFailure, the other pages are still ingested", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    routeFetch(makeListingHtml(range("p", 2)), {
      ai: { ok: false, status: 503, text: () => Promise.resolve("") },
      tech: makeCategoryHtml([entryWithId("evt-tech")]),
    });
    const ids = (await fetchListing()).map((e) => e.event.api_id);
    expect(ids).toEqual(["p-0", "p-1", "evt-tech"]);
    const failures = drainFetchFailures();
    expect(failures).toHaveLength(1);
    expect(failures[0]).toMatchObject({ source: "luma", status: 503, url: `${CATEGORY_URL}ai` });
    vi.mocked(console.error).mockRestore();
  });

  it("category page 404 → a missing listing each, not a withdrawn event page (#504)", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const gone = { ok: false, status: 404, text: () => Promise.resolve("") };
    routeFetch(makeListingHtml(range("p", 1)), {
      ai: gone,
      arts: gone,
      tech: makeCategoryHtml([entryWithId("evt-tech")]),
    });
    const ids = (await fetchListing()).map((e) => e.event.api_id);
    expect(ids).toEqual(["p-0", "evt-tech"]);
    expect(drainFetchFailures()).toEqual([]);
    const warnings = drainStructureWarnings();
    expect(warnings.map((w) => w.kind)).toEqual(["listing-404", "listing-404"]);
    expect(warnings.map((w) => w.url).sort()).toEqual([`${CATEGORY_URL}ai`, `${CATEGORY_URL}arts`]);
    vi.mocked(console.error).mockRestore();
  });

  it("category page network error → recordFetchFailure with the error, others still ingested", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    routeFetch(makeListingHtml(range("p", 1)), {
      arts: new Error("ECONNRESET"),
      food: makeCategoryHtml([entryWithId("evt-food")]),
    });
    const ids = (await fetchListing()).map((e) => e.event.api_id);
    expect(ids).toEqual(["p-0", "evt-food"]);
    const failures = drainFetchFailures();
    expect(failures).toHaveLength(1);
    expect(failures[0].source).toBe("luma");
    expect(failures[0].error).toMatch(/ECONNRESET/);
    vi.mocked(console.error).mockRestore();
  });

  it("category page without pageProps.initialEvents → structure warning naming the node", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    routeFetch(makeListingHtml(range("p", 1)), {
      ai: `<script id="__NEXT_DATA__" type="application/json">{"props":{"pageProps":{}}}</script>`,
      climate: "<html><body>no hydration blob</body></html>",
      tech: makeCategoryHtml([entryWithId("evt-tech")]),
    });
    const ids = (await fetchListing()).map((e) => e.event.api_id);
    expect(ids).toEqual(["p-0", "evt-tech"]);
    const warnings = drainStructureWarnings();
    const missing = warnings.filter((w) => /initialEvents/.test(w.selector));
    expect(missing.map((w) => w.url).sort()).toEqual([
      `${CATEGORY_URL}ai`,
      `${CATEGORY_URL}climate`,
    ]);
    vi.mocked(console.error).mockRestore();
  });
});

describe("luma fetchListing — popular page truncation alert", () => {
  // The bug this guards was invisible: every run said `events_found: 20`,
  // `status: success`. The SSR blob holds the popular feed's first 20 only,
  // and with the paginated API removed nothing reaches past it.
  it("popular page at the 20-entry SSR page size → console.error + truncation warning", async () => {
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    routeFetch(makeListingHtml(range("p", 20), PLACE_ID));
    const entries = await fetchListing();
    expect(entries).toHaveLength(20);
    const trunc = drainStructureWarnings().find((w) => /truncated/i.test(w.detail));
    expect(trunc).toBeDefined();
    expect(trunc!.source).toBe("luma");
    expect(trunc!.url).toBe("https://luma.com/singapore");
    expect(trunc!.detail).toMatch(/20/);
    expect(trunc!.truncation).toBe("upstream");
    expect(errSpy.mock.calls.some((c) => /truncated/i.test(String(c[0])))).toBe(true);
    errSpy.mockRestore();
  });

  it("popular page below the page size → no truncation warning", async () => {
    routeFetch(makeListingHtml(range("p", 7), PLACE_ID));
    await fetchListing();
    expect(drainStructureWarnings().some((w) => /truncated/i.test(w.detail))).toBe(false);
  });
});

describe("luma filterOutsideSingapore", () => {
  // The category feeds are coordinate + radius, not country: on 2026-12-05
  // they carried Johor Bahru (MY) and Batam / Nongsa (ID) events.
  it("drops entries whose country_code is not SG", () => {
    const kept = filterOutsideSingapore([
      entryWithId("evt-sg"),
      entryWithId("evt-jb", undefined, {
        city: "Johor Bahru",
        country: "Malaysia",
        country_code: "MY",
      }),
      entryWithId("evt-batam", undefined, {
        city: "Kecamatan Batam Kota",
        country: "Indonesia",
        country_code: "ID",
      }),
    ]);
    expect(kept.map((e) => e.event.api_id)).toEqual(["evt-sg"]);
  });

  it("falls back to the country name when country_code is absent", () => {
    const kept = filterOutsideSingapore([
      entryWithId("evt-sg", undefined, { country: "Singapore" }),
      entryWithId("evt-my", undefined, { country: "Malaysia" }),
    ]);
    expect(kept.map((e) => e.event.api_id)).toEqual(["evt-sg"]);
  });

  it("keeps an entry with no geo at all — nothing says it is elsewhere", () => {
    const entry = makeEntry({ event: { geo_address_info: null } });
    expect(filterOutsideSingapore([entry])).toHaveLength(1);
  });
});

describe("scrapeLuma — category pages + Singapore filter end to end", () => {
  it("upserts popular + category events once each and drops the Johor Bahru one", async () => {
    routeFetch(makeListingHtml([entryWithId("evt-pop")]), {
      ai: makeCategoryHtml([
        entryWithId("evt-pop"),
        entryWithId("evt-ai"),
        entryWithId("evt-jb", undefined, { country: "Malaysia", country_code: "MY" }),
      ]),
    });
    const res = await scrapeLuma();
    expect(res.found).toBe(2);
    const upserted = vi.mocked(upsertEvents).mock.calls[0][0] as EventInsert[];
    expect(upserted.map((e) => e.source_id)).toEqual(["evt-pop", "evt-ai"]);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// The __NEXT_DATA__ tag's attributes (2026-12-23).
// - luma.com added crossorigin="anonymous" to the tag. The exact-tag regex
//   stopped matching, and every run from 2026-12-22 19:00 UTC threw
//   "__NEXT_DATA__ script not found" with the data still on the page.
// - The tag is found by its id, so extra attributes, or the same ones in
//   another order, still read. The exact old shape is pinned by the tests
//   above, which build it with makeListingHtml / makeCategoryHtml.
// - A page with no __NEXT_DATA__ at all (a challenge page, a rebuilt site)
//   must still fail loudly.
// ─────────────────────────────────────────────────────────────────────────────
describe("luma __NEXT_DATA__ tag attributes", () => {
  const OLD_TAG = '<script id="__NEXT_DATA__" type="application/json">';
  const withTag = (html: string, attrs: string) => html.replace(OLD_TAG, `<script ${attrs}>`);

  it("reads the popular and category pages when the tag carries crossorigin (the live shape)", async () => {
    const live = 'id="__NEXT_DATA__" type="application/json" crossorigin="anonymous"';
    routeFetch(withTag(makeListingHtml([entryWithId("evt-popular")]), live), {
      ai: withTag(makeCategoryHtml([entryWithId("evt-ai")]), live),
    });
    const ids = (await fetchListing()).map((e) => e.event.api_id);
    expect(ids).toEqual(["evt-popular", "evt-ai"]);
  });

  it("reads the tag whatever order its attributes come in", async () => {
    const reordered = 'type="application/json" nonce="n0" id="__NEXT_DATA__"';
    routeFetch(withTag(makeListingHtml([entryWithId("evt-popular")]), reordered));
    const ids = (await fetchListing()).map((e) => e.event.api_id);
    expect(ids).toEqual(["evt-popular"]);
  });

  it("still throws when the popular page has no __NEXT_DATA__ at all", async () => {
    routeFetch("<html><body>Checking your browser…</body></html>");
    await expect(fetchListing()).rejects.toThrow("Luma: __NEXT_DATA__ script not found");
  });
});
