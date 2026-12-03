import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("../../src/lib/supabase.js", () => ({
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
vi.mock("../../src/lib/upsert.js", () => ({
  upsertEvents: vi.fn().mockResolvedValue({ created: 0, updated: 0 }),
  upsertOccurrences: vi.fn().mockResolvedValue({ created: 0 }),
}));

const mockShouldGenerate = vi.fn().mockReturnValue(false);
const mockParseOccurrenceText = vi.fn().mockReturnValue(null);
const mockGenerateOccurrences = vi.fn().mockReturnValue([]);

vi.mock("../../src/lib/occurrence-classifier.js", () => ({
  shouldGenerateOccurrences: (...args: unknown[]) => mockShouldGenerate(...args),
}));
vi.mock("../../src/lib/occurrence-text-parser.js", () => ({
  parseOccurrenceText: (...args: unknown[]) => mockParseOccurrenceText(...args),
}));
vi.mock("../../src/lib/occurrence-generator.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../src/lib/occurrence-generator.js")>();
  return {
    ...actual,
    generateOccurrences: (...args: unknown[]) => mockGenerateOccurrences(...args),
  };
});
vi.mock("../../src/lib/categorize.js", () => ({
  categorizeEvent: vi.fn().mockReturnValue("others"),
}));

const mockFetch = vi.fn();
vi.stubGlobal("fetch", mockFetch);

import { upsertEvents } from "../../src/lib/upsert.js";
import {
  scrapeLuma,
  fetchListing,
  buildImageUrl,
  normalizeEvent,
  filterSeriesParents,
} from "../../src/sources/luma.js";
import { drainFetchFailures, resetFetchFailures } from "../../src/lib/fetch-failure-stats.js";
import {
  drainStructureWarnings,
  resetStructureWarnings,
} from "../../src/lib/structure-warnings.js";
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
 * Wrap a list of entries in the __NEXT_DATA__ HTML envelope luma.com serves.
 * Pass `placeApiId` to include the `place` node the paginated discover API
 * is keyed on; omit it to model an SSR blob that lost the node.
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

beforeEach(() => {
  mockFetch.mockReset();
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
// Paginated discover API (2026-10-20).
//
// luma.com/singapore's SSR __NEXT_DATA__ carries ONLY the first page of the
// discover feed — exactly 20 entries, every run, which on 2026-10-20 reached no
// further than 10-31. "Build with ElevenLabs: Voice AI & Creative Agents"
// (evt-0gEMw90NlEduVJI, 2026-11-10) sat at position 26 of the 32-entry feed and
// never reached the DB, nor did 5 other November events. The full feed is
// served by api.lu.ma/discover/get-paginated-events, keyed on the SSR blob's
// `place.api_id` and paged by `next_cursor`.
// ---------------------------------------------------------------------------

const PLACE_ID = "discplace-mUbtdfNjfWaLQ72";

function entryWithId(id: string, startAt = "2026-10-25T10:00:00.000Z"): LumaEventEntry {
  return makeEntry({ api_id: id, start_at: startAt, event: { api_id: id, start_at: startAt } });
}

function range(prefix: string, n: number): LumaEventEntry[] {
  return Array.from({ length: n }, (_, i) => entryWithId(`${prefix}-${i}`));
}

function okHtml(html: string) {
  return { ok: true, status: 200, text: () => Promise.resolve(html) };
}

function okJson(body: unknown) {
  return {
    ok: true,
    status: 200,
    json: () => Promise.resolve(body),
    text: () => Promise.resolve(JSON.stringify(body)),
  };
}

/** Route mockFetch by URL: SSR page vs paginated API pages keyed by cursor. */
function routeFetch(ssrHtml: string, apiPages: Record<string, unknown>) {
  mockFetch.mockImplementation((url: string) => {
    if (url.startsWith("https://luma.com/singapore")) return Promise.resolve(okHtml(ssrHtml));
    if (url.startsWith("https://api.lu.ma/discover/get-paginated-events")) {
      const cursor = new URL(url).searchParams.get("pagination_cursor") ?? "";
      const page = apiPages[cursor];
      if (page instanceof Error) return Promise.reject(page);
      if (page && typeof page === "object" && "ok" in page) return Promise.resolve(page);
      if (page === undefined) return Promise.reject(new Error(`unexpected cursor ${cursor}`));
      return Promise.resolve(okJson(page));
    }
    return Promise.reject(new Error(`unexpected url ${url}`));
  });
}

function apiCalls(): string[] {
  return mockFetch.mock.calls
    .map(([u]) => String(u))
    .filter((u) => u.startsWith("https://api.lu.ma/"));
}

describe("luma fetchListing — paginated discover API", () => {
  it("reaches events past the SSR first page (the 2026-11-10 ElevenLabs miss)", async () => {
    const ssr = range("evt-ssr", 20);
    const elevenlabs = entryWithId("evt-0gEMw90NlEduVJI", "2026-11-10T09:30:00.000Z");
    routeFetch(makeListingHtml(ssr, PLACE_ID), {
      "": { entries: ssr.slice(0, 15), has_more: true, next_cursor: "c1" },
      c1: {
        entries: [...ssr.slice(15), ...range("evt-late", 6), elevenlabs],
        has_more: false,
        next_cursor: null,
      },
    });

    const entries = await fetchListing();
    const ids = entries.map((e) => e.event.api_id);
    expect(ids).toContain("evt-0gEMw90NlEduVJI");
    expect(entries).toHaveLength(27);
    // Deduped across the SSR blob and the API pages.
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("keys the API on the SSR place id, follows next_cursor, and bounds every request", async () => {
    routeFetch(makeListingHtml(range("s", 2), PLACE_ID), {
      "": { entries: range("a", 2), has_more: true, next_cursor: "c1" },
      c1: { entries: range("b", 2), has_more: false, next_cursor: null },
    });
    await fetchListing();

    const calls = apiCalls();
    expect(calls).toHaveLength(2);
    const first = new URL(calls[0]);
    expect(first.searchParams.get("discover_place_api_id")).toBe(PLACE_ID);
    expect(Number(first.searchParams.get("pagination_limit"))).toBeGreaterThan(20);
    expect(first.searchParams.get("pagination_cursor")).toBeNull();
    expect(new URL(calls[1]).searchParams.get("pagination_cursor")).toBe("c1");

    for (const [, init] of mockFetch.mock.calls) {
      expect(init?.signal).toBeInstanceOf(AbortSignal);
    }
  });

  it("keeps an SSR entry the API did not return (union, not replacement)", async () => {
    routeFetch(makeListingHtml([entryWithId("evt-ssr-only")], PLACE_ID), {
      "": { entries: [entryWithId("evt-api-only")], has_more: false, next_cursor: null },
    });
    const ids = (await fetchListing()).map((e) => e.event.api_id);
    expect(ids.sort()).toEqual(["evt-api-only", "evt-ssr-only"]);
  });

  it("clean full run records no fetch failure and no structure warning", async () => {
    routeFetch(makeListingHtml(range("s", 20), PLACE_ID), {
      "": { entries: range("s", 25), has_more: false, next_cursor: null },
    });
    await fetchListing();
    expect(drainFetchFailures()).toEqual([]);
    expect(drainStructureWarnings()).toEqual([]);
  });

  it("API non-OK → recordFetchFailure, falls back to the SSR entries", async () => {
    routeFetch(makeListingHtml(range("s", 5), PLACE_ID), {
      "": { ok: false, status: 429, json: () => Promise.resolve({}) },
    });
    const entries = await fetchListing();
    expect(entries).toHaveLength(5);
    const failures = drainFetchFailures();
    expect(failures).toHaveLength(1);
    expect(failures[0]).toMatchObject({ source: "luma", status: 429 });
  });

  it("API network error → recordFetchFailure with the error, falls back to SSR", async () => {
    routeFetch(makeListingHtml(range("s", 5), PLACE_ID), {
      "": new Error("ECONNRESET"),
    });
    const entries = await fetchListing();
    expect(entries).toHaveLength(5);
    const failures = drainFetchFailures();
    expect(failures).toHaveLength(1);
    expect(failures[0].source).toBe("luma");
    expect(failures[0].error).toMatch(/ECONNRESET/);
  });

  it("API body without an entries array → structure warning, falls back to SSR", async () => {
    routeFetch(makeListingHtml(range("s", 5), PLACE_ID), {
      "": { data: [], has_more: false },
    });
    const entries = await fetchListing();
    expect(entries).toHaveLength(5);
    const warnings = drainStructureWarnings();
    expect(warnings.some((w) => w.source === "luma" && /entries/.test(w.selector))).toBe(true);
  });

  it("SSR blob without place.api_id → no API call, structure warning names the node", async () => {
    routeFetch(makeListingHtml(range("s", 5)), {});
    const entries = await fetchListing();
    expect(entries).toHaveLength(5);
    expect(apiCalls()).toHaveLength(0);
    const warnings = drainStructureWarnings();
    expect(warnings.some((w) => w.source === "luma" && /place\.api_id/.test(w.selector))).toBe(
      true,
    );
  });

  it("stops at the page cap when has_more never clears, and warns the feed was truncated", async () => {
    let n = 0;
    mockFetch.mockImplementation((url: string) => {
      if (url.startsWith("https://luma.com/singapore")) {
        return Promise.resolve(okHtml(makeListingHtml([], PLACE_ID)));
      }
      n++;
      return Promise.resolve(
        okJson({ entries: [entryWithId(`evt-loop-${n}`)], has_more: true, next_cursor: `c${n}` }),
      );
    });
    const entries = await fetchListing();
    const calls = apiCalls().length;
    expect(calls).toBeGreaterThan(1);
    expect(calls).toBeLessThanOrEqual(50);
    expect(entries).toHaveLength(calls);
    const warnings = drainStructureWarnings();
    expect(warnings.some((w) => w.source === "luma" && /truncated/i.test(w.detail))).toBe(true);
  });

  it("has_more with no next_cursor → stops and warns instead of re-fetching page 1", async () => {
    routeFetch(makeListingHtml([], PLACE_ID), {
      "": { entries: range("a", 3), has_more: true, next_cursor: null },
    });
    const entries = await fetchListing();
    expect(entries).toHaveLength(3);
    expect(apiCalls()).toHaveLength(1);
    expect(drainStructureWarnings().some((w) => w.source === "luma")).toBe(true);
  });
});

describe("luma fetchListing — SSR page-size truncation alert", () => {
  // The bug this guards was invisible: every run said `events_found: 20`,
  // `status: success`. A count landing exactly on the SSR page size while the
  // paginated path did not run means the listing was cut off — say so.
  it("SSR-only result at the 20-entry page size → console.error + truncation warning", async () => {
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    routeFetch(makeListingHtml(range("s", 20), PLACE_ID), {
      "": { ok: false, status: 503, json: () => Promise.resolve({}) },
    });
    const entries = await fetchListing();
    expect(entries).toHaveLength(20);
    const warnings = drainStructureWarnings();
    const trunc = warnings.find((w) => w.source === "luma" && /truncated/i.test(w.detail));
    expect(trunc).toBeDefined();
    expect(trunc!.detail).toMatch(/20/);
    expect(errSpy.mock.calls.some((c) => /truncated/i.test(String(c[0])))).toBe(true);
    errSpy.mockRestore();
  });

  it("SSR-only result at the page size because place.api_id is missing → truncation warning too", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    routeFetch(makeListingHtml(range("s", 20)), {});
    await fetchListing();
    const warnings = drainStructureWarnings();
    expect(warnings.some((w) => /truncated/i.test(w.detail))).toBe(true);
    vi.mocked(console.error).mockRestore();
  });

  it("SSR-only result below the page size → no truncation warning", async () => {
    routeFetch(makeListingHtml(range("s", 7), PLACE_ID), {
      "": { ok: false, status: 503, json: () => Promise.resolve({}) },
    });
    await fetchListing();
    expect(drainStructureWarnings().some((w) => /truncated/i.test(w.detail))).toBe(false);
  });

  it("paginated result that happens to total 20 → no truncation warning", async () => {
    routeFetch(makeListingHtml(range("s", 20), PLACE_ID), {
      "": { entries: range("s", 20), has_more: false, next_cursor: null },
    });
    await fetchListing();
    expect(drainStructureWarnings()).toEqual([]);
  });
});
