import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import type { EventInsert, OccurrenceInsert } from "@sg-today/types";

const mockUpsert = vi.fn();
const mockUpsertSelect = vi.fn();
const mockIn = vi.fn();
const mockEq = vi.fn();
const mockSelect = vi.fn();
const mockInsert = vi.fn();
const mockDeleteEq = vi.fn();
const mockDelete = vi.fn();
const mockUpdateEq = vi.fn();
const mockUpdate = vi.fn();
const mockRpc = vi.fn();

vi.mock("../../src/lib/supabase.js", () => ({
  supabase: {
    from: vi.fn().mockImplementation(() => ({
      select: mockSelect.mockReturnValue({
        eq: mockEq.mockReturnValue({
          in: mockIn,
        }),
      }),
      // PR 5: upsert now chains .select() to retrieve IDs back from the DB
      // so the inline category-fix buffer can enqueue rows for DeepSeek.
      upsert: mockUpsert.mockImplementation(() => ({ select: mockUpsertSelect })),
      // Cache-hit application path: update().eq() — caller awaits the
      // chain and checks `.error`. mockUpdateEq's resolved value drives
      // both success and failure branches.
      update: mockUpdate.mockImplementation(() => ({ eq: mockUpdateEq })),
      insert: mockInsert,
      delete: mockDelete.mockReturnValue({ eq: mockDeleteEq }),
    })),
    // F6: occurrence replacement is now an atomic RPC (delete+insert in one tx).
    // Lazy wrapper — the factory is hoisted above the const, so reference
    // mockRpc at call-time (same pattern as `from` above), not eagerly.
    rpc: (...args: unknown[]) => mockRpc(...args),
  },
}));

// Issue #5 — upsert now also calls loadCategoryKeywords. The beforeEach of
// upsertEvents makes it return no rules so the tests stay hardcoded-only
// behaviour; the keyword-usage describes override it. touchCategoryKeywords
// stamps last_used_at for the anchors Step 0 fired, so with no rules it is
// never called with a non-empty set.
const { mockLoadKeywords, mockTouchKeywords } = vi.hoisted(() => ({
  mockLoadKeywords: vi.fn().mockResolvedValue([]),
  mockTouchKeywords: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("../../src/lib/category-keyword-cache.js", () => ({
  loadCategoryKeywords: mockLoadKeywords,
  touchCategoryKeywords: mockTouchKeywords,
}));

// PR 5: upsert wires the category-fix buffer. Mock enqueueSuspicious so
// these unit tests can assert call shape without exercising buffer flush.
// vi.hoisted is required: vi.mock factories run before plain top-level
// const declarations.
const { mockEnqueueSuspicious, mockApplyOccurrenceAutoFix } = vi.hoisted(() => ({
  mockEnqueueSuspicious: vi.fn(),
  mockApplyOccurrenceAutoFix: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("../../src/lib/category-fix-buffer.js", () => ({
  enqueueSuspicious: mockEnqueueSuspicious,
  flushAll: vi.fn().mockResolvedValue(undefined),
  _resetBuffer: vi.fn(),
}));

// Cross-cron answer cache for category corrections. Default mock = miss
// + put resolves; cache-hit tests override per-case via mockResolvedValueOnce.
const { mockGetCachedCategory, mockPutCachedCategory } = vi.hoisted(() => ({
  mockGetCachedCategory: vi.fn().mockResolvedValue(null),
  mockPutCachedCategory: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("../../src/lib/deepseek-category-cache.js", () => ({
  getCachedDeepSeekCategory: mockGetCachedCategory,
  putCachedDeepSeekCategory: mockPutCachedCategory,
  invalidateCachedDeepSeekCategory: vi.fn().mockResolvedValue(undefined),
  CATEGORY_CACHE_TTL_DAYS: 30,
}));

const { mockRecordCategoryCacheHit } = vi.hoisted(() => ({
  mockRecordCategoryCacheHit: vi.fn(),
}));
vi.mock("../../src/lib/deepseek-stats.js", () => ({
  recordCategoryCacheHit: mockRecordCategoryCacheHit,
  recordDateCall: vi.fn(),
  recordCategoryCall: vi.fn(),
  recordPriceCall: vi.fn(),
  recordCallDetail: vi.fn(),
  CATEGORY_BATCH_SOURCE: "category-batch",
  getStats: vi.fn(),
  resetStats: vi.fn(),
}));

// PR 6b: upsert wires applyOccurrenceAutoFix as the inline single-
// occurrence backstop for is_recurring=true events whose scrapers'
// parseOccurrenceText failed. Mock at the boundary so these tests
// verify call shape without exercising callDeepSeek.
vi.mock("../../src/lib/inline-autofix.js", () => ({
  applyDateAutoFix: vi.fn().mockResolvedValue(undefined),
  applyPriceAutoFix: vi.fn().mockResolvedValue(undefined),
  applyOccurrenceAutoFix: mockApplyOccurrenceAutoFix,
}));

import { upsertEvents, upsertOccurrences } from "../../src/lib/upsert.js";
import { UpsertEventsError } from "../../src/lib/upsert-error.js";

function makeEvent(overrides: Partial<EventInsert> = {}): EventInsert {
  return {
    title: "Test Event",
    start_time: "2026-04-13T12:00:00.000Z",
    category: ["arts"],
    is_free: false,
    source: "sistic",
    source_id: "ev-001",
    image_url: null,
    ...overrides,
  };
}

describe("upsertEvents", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    // Default: no existing events, upsert succeeds (with empty rows)
    mockIn.mockResolvedValue({ data: [], error: null });
    // Default: no learned category keywords.
    mockLoadKeywords.mockResolvedValue([]);
    mockTouchKeywords.mockResolvedValue(undefined);
    mockUpsert.mockImplementation(() => ({ select: mockUpsertSelect }));
    mockUpsertSelect.mockResolvedValue({ data: [], error: null });
    mockUpdate.mockImplementation(() => ({ eq: mockUpdateEq }));
    mockUpdateEq.mockResolvedValue({ error: null });
    // Default: cache miss + put resolves. Per-case overrides for hit
    // scenarios use mockResolvedValueOnce.
    mockGetCachedCategory.mockResolvedValue(null);
    mockPutCachedCategory.mockResolvedValue(undefined);
  });

  /**
   * 🚨 EVERY transient `_`-prefixed field must be stripped, not just the one
   * the helper happens to name.
   *
   * `toEventInsert` destructured `_pendingOccurrences` by name while its own
   * comment claimed it strips "fields prefixed with _". #61 added
   * `_pendingOnSaleText` and it went straight through to PostgREST, which
   * answered `Could not find the '_pendingOnSaleText' column of 'events'` and
   * REJECTED THE WHOLE REQUEST — 36 sportshub events lost in one batch. Caught
   * only by running the scraper against the live API; every unit test passed,
   * because they all mock the upsert.
   */
  it("strips every transient _ field before the DB upsert", async () => {
    await upsertEvents([
      {
        ...makeEvent({ source_id: "ev-strip" }),
        _pendingOccurrences: [],
        _pendingOnSaleText: "General Sale Start: 5 Jun 2026 : 12PM",
      } as EventInsert,
    ]);

    const payload = mockUpsert.mock.calls[0][0] as Record<string, unknown>[];
    for (const row of payload) {
      const leaked = Object.keys(row).filter((k) => k.startsWith("_"));
      expect(leaked).toEqual([]);
    }
  });

  /**
   * 🚨 ONE lone surrogate in ONE row fails the WHOLE request. Meetup 317218999's
   * description was cut mid-emoji by `.slice(0, 500)`; PostgREST hands the body
   * to Postgres as json, which answered "invalid input syntax for type json",
   * and the entire meetup batch (93 events) was lost on 2026-11-05 and -06.
   * Nine other sources truncate the same way, so the backstop lives here.
   */
  it("replaces lone surrogates in string columns so one row cannot sink the batch", async () => {
    await upsertEvents([
      makeEvent({
        source_id: "ev-surrogate",
        title: "Masterclass \ud83c",
        description: "90 Minutes\n\ud83c",
      }),
    ]);

    const payload = mockUpsert.mock.calls[0][0] as EventInsert[];
    const lone = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/;
    expect(lone.test(payload[0].title)).toBe(false);
    expect(lone.test(payload[0].description ?? "")).toBe(false);
    // Valid JSON round-trip is what Postgres actually checks.
    expect(payload[0].description).toBe("90 Minutes\n\uFFFD");
  });

  it("returns zeros for empty array", async () => {
    const result = await upsertEvents([]);

    expect(result).toEqual({ created: 0, updated: 0 });
    // Should not call supabase at all
    expect(mockUpsert).not.toHaveBeenCalled();
  });

  it("deduplicates events by source_id", async () => {
    const events = [
      makeEvent({ source_id: "ev-001", title: "First" }),
      makeEvent({ source_id: "ev-001", title: "Duplicate" }),
      makeEvent({ source_id: "ev-002", title: "Second" }),
    ];

    const result = await upsertEvents(events);

    // Should only upsert 2 unique events
    const upsertedData = mockUpsert.mock.calls[0][0] as EventInsert[];
    expect(upsertedData).toHaveLength(2);
    expect(upsertedData[0].title).toBe("First");
    expect(upsertedData[1].title).toBe("Second");

    // Both are new
    expect(result).toEqual({ created: 2, updated: 0 });
  });

  it("preserves image_url from existing DB record when incoming is null", async () => {
    const events = [makeEvent({ source_id: "ev-001", image_url: null })];

    mockIn.mockResolvedValue({
      data: [{ id: "db-1", source_id: "ev-001", image_url: "https://cdn.example.com/image.jpg" }],
      error: null,
    });

    await upsertEvents(events);

    const upsertedData = mockUpsert.mock.calls[0][0] as EventInsert[];
    expect(upsertedData[0].image_url).toBe("https://cdn.example.com/image.jpg");
  });

  it("uses incoming image_url when provided even if DB has one", async () => {
    const events = [
      makeEvent({ source_id: "ev-001", image_url: "https://new.example.com/pic.jpg" }),
    ];

    mockIn.mockResolvedValue({
      data: [{ id: "db-1", source_id: "ev-001", image_url: "https://old.example.com/pic.jpg" }],
      error: null,
    });

    await upsertEvents(events);

    const upsertedData = mockUpsert.mock.calls[0][0] as EventInsert[];
    expect(upsertedData[0].image_url).toBe("https://new.example.com/pic.jpg");
  });

  it("counts created and updated correctly", async () => {
    const events = [
      makeEvent({ source_id: "ev-001" }),
      makeEvent({ source_id: "ev-002" }),
      makeEvent({ source_id: "ev-003" }),
    ];

    // ev-001 exists in DB, ev-002 and ev-003 are new
    mockIn.mockResolvedValue({
      data: [{ id: "db-1", source_id: "ev-001", image_url: null }],
      error: null,
    });

    const result = await upsertEvents(events);

    expect(result).toEqual({ created: 2, updated: 1 });
  });

  it("throws on supabase upsert error", async () => {
    const events = [makeEvent()];

    mockUpsertSelect.mockResolvedValue({
      data: null,
      error: { message: "unique constraint violated" },
    });

    await expect(upsertEvents(events)).rejects.toThrow(
      "upsertEvents failed: unique constraint violated",
    );
  });

  it("throws an UpsertEventsError carrying how many events the batch held", async () => {
    mockUpsertSelect.mockResolvedValue({
      data: null,
      error: { message: "invalid input syntax for type json" },
    });

    const err = await upsertEvents([
      makeEvent({ source_id: "a" }),
      makeEvent({ source_id: "b" }),
      makeEvent({ source_id: "c" }),
    ]).catch((e: unknown) => e);

    expect(err).toBeInstanceOf(UpsertEventsError);
    expect((err as UpsertEventsError).eventsFound).toBe(3);
    expect((err as Error).message).toBe("upsertEvents failed: invalid input syntax for type json");
  });

  // #89 — the stored-row read feeds the no-clobber fallback. When it fails,
  // nothing knows the stored image_url / on_sale_at / sold-out state, so the
  // scrape's nulls and defaults would overwrite them. The batch must fail
  // instead, loudly, and write nothing.
  it("writes nothing and throws an UpsertEventsError when the stored-row read fails", async () => {
    mockIn.mockResolvedValue({ data: null, error: { message: "upstream request timeout" } });

    const err = await upsertEvents([
      makeEvent({ source_id: "a", image_url: null }),
      makeEvent({ source_id: "b", image_url: null }),
    ]).catch((e: unknown) => e);

    expect(mockUpsert.mock.calls.flatMap((c) => c[0])).toEqual([]);
    expect(err).toBeInstanceOf(UpsertEventsError);
    expect((err as UpsertEventsError).eventsFound).toBe(2);
    expect((err as Error).message).toContain("upstream request timeout");
  });

  // A stand-in for PostgREST behind its proxy: the ids travel in the GET URL,
  // which the proxy refuses past 8 KB, and a response stops at max_rows (1000)
  // without an error. Stored rows are keyed by source_id.
  function fakeStoredRowRead(stored: Map<string, { id: string; image_url: string }>) {
    return async (_column: string, ids: string[]) => {
      if (ids.join(",").length > 8_000) {
        return { data: null, error: { message: "414 Request-URI Too Large" } };
      }
      const rows = ids.flatMap((id) => {
        const row = stored.get(id);
        return row ? [{ ...row, source_id: id }] : [];
      });
      return { data: rows.slice(0, 1000), error: null };
    };
  }

  // #89 review — esplanade's 2026-12-07 backfill was 964 rows, and one read
  // naming every id is a ~35 KB URL. That read must not fail or lose rows.
  it("merges every stored row when the batch is larger than one read can carry", async () => {
    const ids = Array.from({ length: 1200 }, (_, i) => `esplanade-backfill-show-slug-${i}`);
    const stored = new Map(
      ids.map((id, i) => [id, { id: `db-${i}`, image_url: `https://cdn.example.com/${id}.jpg` }]),
    );
    mockIn.mockImplementation(fakeStoredRowRead(stored));

    const result = await upsertEvents(
      ids.map((id) => makeEvent({ source: "esplanade", source_id: id, image_url: null })),
    );

    const written = mockUpsert.mock.calls.flatMap((c) => c[0] as EventInsert[]);
    expect(result).toEqual({ created: 0, updated: 1200 });
    expect(written).toHaveLength(1200);
    for (const row of written) {
      expect(row.image_url).toBe(`https://cdn.example.com/${row.source_id}.jpg`);
    }
  });

  it("writes nothing when any one of a large batch's stored-row reads fails", async () => {
    const ids = Array.from({ length: 300 }, (_, i) => `show-${i}`);
    const read = fakeStoredRowRead(new Map());
    let calls = 0;
    mockIn.mockImplementation(async (column: string, chunk: string[]) =>
      ++calls === 2 ? { data: null, error: { message: "connection reset" } } : read(column, chunk),
    );

    const err = await upsertEvents(ids.map((id) => makeEvent({ source_id: id }))).catch(
      (e: unknown) => e,
    );

    expect(mockUpsert).not.toHaveBeenCalled();
    expect(err).toBeInstanceOf(UpsertEventsError);
    expect((err as UpsertEventsError).eventsFound).toBe(300);
    expect((err as Error).message).toContain("connection reset");
  });

  it("calls upsert with onConflict source,source_id", async () => {
    const events = [makeEvent()];

    await upsertEvents(events);

    expect(mockUpsert).toHaveBeenCalledWith(expect.any(Array), { onConflict: "source,source_id" });
  });

  it("queries existing events with correct source and source_ids", async () => {
    const events = [
      makeEvent({ source: "eventbrite", source_id: "eb-1" }),
      makeEvent({ source: "eventbrite", source_id: "eb-2" }),
    ];

    await upsertEvents(events);

    expect(mockSelect).toHaveBeenCalledWith(
      "id, source_id, image_url, review_status, is_free, price_min, price_max, currency, on_sale_at, is_sold_out, is_sold_out_known",
    );
    expect(mockEq).toHaveBeenCalledWith("source", "eventbrite");
    expect(mockIn).toHaveBeenCalledWith("source_id", ["eb-1", "eb-2"]);
  });

  // #60 Step 6 — the no-clobber fallback for on_sale_at / is_sold_out reads
  // the STORED row out of this same batch query. Without the extra columns
  // `prior` is always undefined and a run that observes no detail silently
  // rewrites a real release time to null — and nothing fails, because the
  // `?? null` defaults make the wrong answer look like a working one. This is
  // an existing batched read, so widening it costs no extra round trip.
  it("reads the ticket-state columns so the no-clobber fallback has data", async () => {
    const events = [makeEvent({ source: "sistic", source_id: "s-1" })];

    await upsertEvents(events);

    const cols = mockSelect.mock.calls.at(-1)?.[0] as string;
    expect(cols).toContain("on_sale_at");
    expect(cols).toContain("is_sold_out_known");
  });

  // Reading the columns is only half of it — the values have to reach the
  // payload. A detail fetch can fail (403 / timeout / MAX_DETAIL_FETCHES
  // cutoff) and the scraper then sends on_sale_at: null; writing that through
  // would oscillate a real release time to null and back every other run.
  it("keeps a stored on_sale_at when this run carries none", async () => {
    mockIn.mockResolvedValue({
      data: [
        {
          id: "row-1",
          source_id: "s-1",
          image_url: null,
          on_sale_at: "2026-07-20T07:00:00.000Z",
          is_sold_out: true,
          is_sold_out_known: true,
        },
      ],
      error: null,
    });

    await upsertEvents([
      makeEvent({ source: "sistic", source_id: "s-1", on_sale_at: null, is_sold_out: false }),
    ]);

    const row = mockUpsert.mock.calls.at(-1)?.[0][0];
    expect(row.on_sale_at).toBe("2026-07-20T07:00:00.000Z");
    expect(row.is_sold_out).toBe(true);
    expect(row.is_sold_out_known).toBe(true);
  });

  // A fresh observation MUST win — the fallback is for absence, not for
  // disagreement. Otherwise a concert could never come back on sale.
  it("lets a fresh observation overwrite the stored state", async () => {
    mockIn.mockResolvedValue({
      data: [
        {
          id: "row-1",
          source_id: "s-1",
          image_url: null,
          on_sale_at: "2026-07-20T07:00:00.000Z",
          is_sold_out: true,
          is_sold_out_known: true,
        },
      ],
      error: null,
    });

    await upsertEvents([
      makeEvent({
        source: "sistic",
        source_id: "s-1",
        on_sale_at: "2026-08-01T02:00:00.000Z",
        is_sold_out: false,
        is_sold_out_known: true,
      }),
    ]);

    const row = mockUpsert.mock.calls.at(-1)?.[0][0];
    expect(row.on_sale_at).toBe("2026-08-01T02:00:00.000Z");
    expect(row.is_sold_out).toBe(false);
  });

  /**
   * 🚨 A batch upsert takes its column list from the UNION of every row's
   * keys (postgrest-js sets `columns=` from them, and `defaultToNull` is on),
   * so a row missing a key that another row carries is written as NULL — not
   * the column default. The no-clobber fallback above adds `is_sold_out` /
   * `is_sold_out_known` only to rows whose stored state is known, so one such
   * row beside a new one nulled a NOT NULL column and Postgres rejected the
   * WHOLE batch: the 2026-12-02 eventbrite run lost ~300 events to
   * `null value in column "is_sold_out_known" ... violates not-null
   * constraint`. Same failure class as the `currency ?? "SGD"` fallback.
   */
  it("writes the ticket-state columns on every row, so a mixed batch cannot null them", async () => {
    mockIn.mockResolvedValue({
      data: [
        {
          id: "row-1",
          source_id: "eb-old",
          image_url: null,
          on_sale_at: null,
          is_sold_out: false,
          is_sold_out_known: true,
        },
      ],
      error: null,
    });

    // Neither row carries is_sold_out_known: the first is a stored row whose
    // known state the fallback restores, the second is new.
    await upsertEvents([
      makeEvent({ source: "eventbrite", source_id: "eb-old", is_sold_out: false }),
      makeEvent({ source: "eventbrite", source_id: "eb-new", is_sold_out: false }),
    ]);

    const rows = mockUpsert.mock.calls.at(-1)?.[0] as Record<string, unknown>[];
    const [stored, fresh] = rows;
    expect(stored.is_sold_out_known).toBe(true);
    expect(fresh.is_sold_out_known).toBe(false);
    expect(fresh.is_sold_out).toBe(false);
    // The invariant PostgREST actually depends on: one key set for the batch.
    expect(Object.keys(fresh).sort()).toEqual(Object.keys(stored).sort());
  });

  // #404 — the fallback is for a row that did not look. A row that read the
  // source's sold-out signal this run and found nothing (`_soldOutObserved`)
  // clears a stored known state: an onepa event cancelled on one run and
  // reinstated on the next would otherwise read "Sold out" forever.
  it("lets a row that observed no sold-out state clear a stored one (#404)", async () => {
    mockIn.mockResolvedValue({
      data: [
        {
          id: "row-1",
          source_id: "pa-1",
          image_url: null,
          on_sale_at: null,
          is_sold_out: true,
          is_sold_out_known: true,
        },
      ],
      error: null,
    });

    await upsertEvents([
      makeEvent({ source: "onepa", source_id: "pa-1", is_sold_out: false, _soldOutObserved: true }),
    ]);

    const row = mockUpsert.mock.calls.at(-1)?.[0][0];
    expect(row.is_sold_out).toBe(false);
    expect(row.is_sold_out_known).toBe(false);
    expect(row).not.toHaveProperty("_soldOutObserved");
  });

  // is_sold_out is NOT NULL as well, and the fallback writes it beside
  // is_sold_out_known — a scraper that never sets it (reddit, activesg) must
  // not be nulled by a neighbouring restored row either.
  it("defaults a missing is_sold_out so the restored neighbour cannot null it", async () => {
    mockIn.mockResolvedValue({
      data: [
        {
          id: "row-1",
          source_id: "r-old",
          image_url: null,
          on_sale_at: null,
          is_sold_out: true,
          is_sold_out_known: true,
        },
      ],
      error: null,
    });

    await upsertEvents([
      makeEvent({ source: "reddit", source_id: "r-old" }),
      makeEvent({ source: "reddit", source_id: "r-new" }),
    ]);

    const rows = mockUpsert.mock.calls.at(-1)?.[0] as Record<string, unknown>[];
    expect(rows[0].is_sold_out).toBe(true);
    expect(rows[1].is_sold_out).toBe(false);
    expect(rows[1].is_sold_out_known).toBe(false);
  });

  // The OLD behaviour, deliberately preserved behind the flag: naming a column
  // the deployed schema lacks fails the WHOLE request (verified in production
  // 2026-08-11), so a pre-migration deploy must not write is_sold_out_known.
  it("does not write is_sold_out_known when ON_SALE_COLUMN is off", async () => {
    process.env.ON_SALE_COLUMN = "0";
    try {
      await upsertEvents([makeEvent({ source: "eventbrite", source_id: "eb-1" })]);

      const row = mockUpsert.mock.calls.at(-1)?.[0][0] as Record<string, unknown>;
      expect(row).not.toHaveProperty("is_sold_out_known");
    } finally {
      delete process.env.ON_SALE_COLUMN;
    }
  });

  // The OLD behaviour, deliberately preserved behind the flag: naming a column
  // the deployed schema lacks fails the WHOLE request (verified in production
  // 2026-08-11), so a pre-migration deploy must still read none of them.
  // review_status (#272) and the price columns (#346) predate them.
  it("omits the new columns entirely when ON_SALE_COLUMN is off", async () => {
    process.env.ON_SALE_COLUMN = "0";
    try {
      const events = [makeEvent({ source: "sistic", source_id: "s-1" })];

      await upsertEvents(events);

      expect(mockSelect).toHaveBeenCalledWith(
        "id, source_id, image_url, review_status, is_free, price_min, price_max, currency",
      );
    } finally {
      delete process.env.ON_SALE_COLUMN;
    }
  });

  it("handles null data from existing events query gracefully", async () => {
    const events = [makeEvent({ source_id: "ev-001" })];

    mockIn.mockResolvedValue({ data: null, error: null });

    const result = await upsertEvents(events);

    // With null existing data, all events are treated as new
    expect(result).toEqual({ created: 1, updated: 0 });
  });

  // ---- Category recalculation ----
  it("recalculates category using latest categorizeEvent logic on upsert", async () => {
    // Event has stale category ["others", "free"] but title clearly says "Jazz Concert"
    const events = [
      makeEvent({
        source_id: "ev-stale",
        title: "Jazz Concert at Esplanade",
        category: ["others", "free"],
        is_free: true,
      }),
    ];

    await upsertEvents(events);

    const upsertedData = mockUpsert.mock.calls[0][0] as EventInsert[];
    expect(upsertedData[0].category).toContain("music");
    expect(upsertedData[0].category).toContain("free");
  });

  it("recalculates is_free=false for paid events that were wrongly marked free", async () => {
    const events = [
      makeEvent({
        source_id: "ev-paid",
        title: "Some Concert",
        is_free: true,
        price_min: 50,
        price_max: 100,
        category: ["music", "free"],
      }),
    ];

    await upsertEvents(events);

    const upsertedData = mockUpsert.mock.calls[0][0] as EventInsert[];
    expect(upsertedData[0].is_free).toBe(false);
    expect(upsertedData[0].category).not.toContain("free");
  });

  /**
   * #86 — the recompute above used to read the bare title, so a source's own
   * label (CMS tag, genre, pill category, venue) never reached a stored row.
   * HSBC SVNS is a rugby tournament the Kallang CMS tags `Sport`; on
   * 2026-12-19 it was stored as ["workshops"] ("world-class" hits `class`).
   * The source's `category` is still ignored: the recompute stays the only
   * authority, it just sees the hint now.
   */
  it("recomputes with the source's _categoryHint, not the bare title alone", async () => {
    await upsertEvents([
      {
        ...makeEvent({
          source: "sportshub",
          source_id: "hsbc-svns-singapore-2027",
          title: "HSBC SVNS Singapore 2027",
          description:
            "Get ready for two days of world-class rugby action as HSBC SVNS Singapore returns to the National Stadium. (National Stadium)",
          category: ["others"],
        }),
        _categoryHint: "Sport",
      },
    ]);

    const [row] = mockUpsert.mock.calls[0][0] as EventInsert[];
    expect(row.category).toContain("sports");
  });

  // ---- Affiliate URL tagging ----
  describe("affiliate URL tagging", () => {
    it("tags source_url with UTM params before upsert", async () => {
      const events = [
        makeEvent({
          source: "eventbrite",
          source_id: "eb-1",
          source_url: "https://www.eventbrite.sg/e/12345",
        }),
      ];

      await upsertEvents(events);

      const upsertedData = mockUpsert.mock.calls[0][0] as EventInsert[];
      const url = new URL(upsertedData[0].source_url!);
      expect(url.searchParams.get("aff")).toBe("sgtoday");
      expect(url.searchParams.get("utm_source")).toBe("sgtoday");
      expect(url.searchParams.get("utm_campaign")).toBe("eventbrite");
    });

    it("tags ticket_url with UTM params before upsert", async () => {
      const events = [
        makeEvent({
          source: "sistic",
          source_id: "ss-1",
          ticket_url: "https://www.sistic.com.sg/event/abc",
        }),
      ];

      await upsertEvents(events);

      const upsertedData = mockUpsert.mock.calls[0][0] as EventInsert[];
      const url = new URL(upsertedData[0].ticket_url!);
      expect(url.searchParams.get("utm_source")).toBe("sgtoday");
      expect(url.searchParams.get("utm_medium")).toBe("event_card");
    });

    it("preserves null source_url and ticket_url", async () => {
      const events = [
        makeEvent({ source_id: "ev-null", source_url: undefined, ticket_url: undefined }),
      ];

      await upsertEvents(events);

      const upsertedData = mockUpsert.mock.calls[0][0] as EventInsert[];
      expect(upsertedData[0].source_url).toBeNull();
      expect(upsertedData[0].ticket_url).toBeNull();
    });
  });

  // ---- PR 5: category-fix-buffer wiring ----
  describe("category-fix-buffer wiring (PR 5)", () => {
    it("calls enqueueSuspicious for events whose computed category is ['others']", async () => {
      const events = [
        makeEvent({
          source_id: "ev-others",
          title: "Random Mystery Gathering",
          description: null,
          category: ["others"],
          source: "meetup",
        }),
      ];

      mockUpsertSelect.mockResolvedValue({
        data: [
          {
            id: "db-1",
            source: "meetup",
            source_id: "ev-others",
            title: "Random Mystery Gathering",
            description: null,
            category: ["others"],
            is_free: false,
          },
        ],
        error: null,
      });

      await upsertEvents(events);

      expect(mockEnqueueSuspicious).toHaveBeenCalledTimes(1);
      expect(mockEnqueueSuspicious).toHaveBeenCalledWith(
        expect.objectContaining({
          id: "db-1",
          source: "meetup",
          category: ["others"],
        }),
      );
    });

    it("calls enqueueSuspicious for sistic/sportshub events with only ['arts']", async () => {
      const events = [
        makeEvent({
          source: "sistic",
          source_id: "ev-arts",
          title: "Mystery Concert",
          description: null,
          category: ["arts"],
        }),
      ];

      mockUpsertSelect.mockResolvedValue({
        data: [
          {
            id: "db-arts-1",
            source: "sistic",
            source_id: "ev-arts",
            title: "Mystery Concert",
            description: null,
            category: ["arts"],
            is_free: false,
          },
        ],
        error: null,
      });

      await upsertEvents(events);

      expect(mockEnqueueSuspicious).toHaveBeenCalledTimes(1);
      expect(mockEnqueueSuspicious).toHaveBeenCalledWith(
        expect.objectContaining({ id: "db-arts-1", source: "sistic" }),
      );
    });

    it("does NOT call enqueueSuspicious for healthy multi-category events", async () => {
      const events = [
        makeEvent({
          source: "sistic",
          source_id: "ev-healthy",
          title: "Jazz Concert at Esplanade",
          category: ["music", "arts"],
        }),
      ];

      mockUpsertSelect.mockResolvedValue({
        data: [
          {
            id: "db-healthy-1",
            source: "sistic",
            source_id: "ev-healthy",
            title: "Jazz Concert at Esplanade",
            description: null,
            category: ["music", "arts"],
            is_free: false,
          },
        ],
        error: null,
      });

      await upsertEvents(events);

      expect(mockEnqueueSuspicious).not.toHaveBeenCalled();
    });

    it("does NOT call enqueueSuspicious for non-sistic/sportshub sources with ['arts']", async () => {
      // 'arts' alone is the legitimate categorization for esplanade /
      // natgallery / nlb events. Only sistic/sportshub get flagged here.
      const events = [
        makeEvent({
          source: "esplanade",
          source_id: "ev-arts-esp",
          title: "Theatre Show",
          category: ["arts"],
        }),
      ];

      mockUpsertSelect.mockResolvedValue({
        data: [
          {
            id: "db-esp-1",
            source: "esplanade",
            source_id: "ev-arts-esp",
            title: "Theatre Show",
            description: null,
            category: ["arts"],
            is_free: false,
          },
        ],
        error: null,
      });

      await upsertEvents(events);

      expect(mockEnqueueSuspicious).not.toHaveBeenCalled();
    });

    it("enqueues each suspicious row in a multi-row upsert", async () => {
      const events = [
        makeEvent({ source_id: "ev-a", source: "meetup", category: ["others"] }),
        makeEvent({ source_id: "ev-b", source: "sistic", category: ["music"] }),
        makeEvent({ source_id: "ev-c", source: "sportshub", category: ["arts"] }),
      ];

      mockUpsertSelect.mockResolvedValue({
        data: [
          {
            id: "db-a",
            source: "meetup",
            source_id: "ev-a",
            title: "Test Event",
            description: null,
            category: ["others"],
            is_free: false,
          },
          {
            id: "db-b",
            source: "sistic",
            source_id: "ev-b",
            title: "Test Event",
            description: null,
            category: ["music"],
            is_free: false,
          },
          {
            id: "db-c",
            source: "sportshub",
            source_id: "ev-c",
            title: "Test Event",
            description: null,
            category: ["arts"],
            is_free: false,
          },
        ],
        error: null,
      });

      await upsertEvents(events);

      // Only ev-a (others-only) and ev-c (sportshub+arts-only) are
      // suspicious; ev-b (music) is healthy.
      expect(mockEnqueueSuspicious).toHaveBeenCalledTimes(2);
      const enqueueCalls = mockEnqueueSuspicious.mock.calls.map((c) => (c[0] as { id: string }).id);
      expect(enqueueCalls).toEqual(expect.arrayContaining(["db-a", "db-c"]));
      expect(enqueueCalls).not.toContain("db-b");
    });
  });

  // ---- deepseek_category_cache wiring ----
  /**
   * 🔒 Deliberately NOT gated on "ended", unlike the occurrence backstop. The
   * Past archive (`date=past`) lists ended non-recurring events and filters
   * them by category, so an ended row left at ['others'] drops out of
   * "Past · music". And the spend does not recur: the answer cache lives 365
   * days and is consulted before this enqueue. The 2026-12-07 backfill paid
   * ~74k tokens once to categorise ~585 closed esplanade shows; a re-read
   * a month later is a cache hit.
   */
  it("still enqueues an ended event for category: the Past archive filters by it", async () => {
    const ended = {
      source: "esplanade",
      source_id: "2026-burp",
      title: "BURP",
      description: null,
      category: ["others"],
      start_time: "2026-01-30T01:30:00.000Z",
      end_time: "2026-02-15T10:00:00.000Z",
    };
    mockUpsertSelect.mockResolvedValue({
      data: [{ id: "db-ended", is_free: false, ...ended }],
      error: null,
    });

    await upsertEvents([makeEvent(ended)]);

    expect(mockEnqueueSuspicious).toHaveBeenCalledWith(
      expect.objectContaining({ id: "db-ended", source_id: "2026-burp" }),
    );
  });

  describe("deepseek_category_cache integration", () => {
    function setupSuspiciousUpsert(reviewStatus: string | null = null): void {
      mockUpsertSelect.mockResolvedValue({
        data: [
          {
            id: "db-1",
            source: "meetup",
            source_id: "ev-others",
            title: "Random Mystery Gathering",
            description: null,
            category: ["others"],
            is_free: false,
            review_status: reviewStatus,
          },
        ],
        error: null,
      });
    }

    it("on cache hit: applies cached categories via UPDATE and skips enqueueSuspicious", async () => {
      mockGetCachedCategory.mockResolvedValueOnce({ categories: ["music"] });
      mockUpdateEq.mockResolvedValueOnce({ error: null });

      setupSuspiciousUpsert(null);

      await upsertEvents([
        makeEvent({
          source_id: "ev-others",
          source: "meetup",
          title: "Random Mystery Gathering",
          category: ["others"],
        }),
      ]);

      // Title is now passed so the normalised-title fallback is reachable.
      expect(mockGetCachedCategory).toHaveBeenCalledWith(
        "meetup",
        "ev-others",
        "Random Mystery Gathering",
      );
      expect(mockUpdate).toHaveBeenCalledWith({ category: ["music"] });
      expect(mockUpdateEq).toHaveBeenCalledWith("id", "db-1");
      expect(mockEnqueueSuspicious).not.toHaveBeenCalled();
      expect(mockRecordCategoryCacheHit).toHaveBeenCalledWith("meetup", undefined);
    });

    it("on cache miss: falls through to enqueueSuspicious (no stat hit)", async () => {
      mockGetCachedCategory.mockResolvedValueOnce(null);
      setupSuspiciousUpsert(null);

      await upsertEvents([
        makeEvent({
          source_id: "ev-others",
          source: "meetup",
          title: "Random Mystery Gathering",
          category: ["others"],
        }),
      ]);

      expect(mockEnqueueSuspicious).toHaveBeenCalledTimes(1);
      expect(mockRecordCategoryCacheHit).not.toHaveBeenCalled();
    });

    it("skips cache lookup when review_status='confirmed' — admin edits win", async () => {
      setupSuspiciousUpsert("confirmed");

      await upsertEvents([
        makeEvent({
          source_id: "ev-others",
          source: "meetup",
          title: "Random Mystery Gathering",
          category: ["others"],
        }),
      ]);

      expect(mockGetCachedCategory).not.toHaveBeenCalled();
      expect(mockEnqueueSuspicious).not.toHaveBeenCalled();
      expect(mockRecordCategoryCacheHit).not.toHaveBeenCalled();
    });

    /** The DB returns the rows upsert wrote, so the cache pass sees the recompute. */
    function echoUpsertedRows(): void {
      mockUpsertSelect.mockImplementation(async () => ({
        data: (mockUpsert.mock.calls.at(-1)![0] as EventInsert[]).map((r) => ({
          id: "db-1",
          review_status: null,
          ...r,
        })),
        error: null,
      }));
    }

    // `free` says what the event is now. The stored row has what it was when the
    // answer was bought, or what another event with the same title was.
    it.each([
      ["a paid event", { price_min: 15, price_max: 15 }, ["music", "free"], ["music"]],
      ["a free event", { is_free: true }, ["music"], ["music", "free"]],
    ])("keeps the free tag of %s on a cache hit", async (_, over, cached, written) => {
      echoUpsertedRows();
      mockGetCachedCategory.mockResolvedValueOnce({ categories: cached, viaTitleKey: true });

      await upsertEvents([
        makeEvent({
          source: "meetup",
          source_id: "ev-others",
          title: "Random Mystery Gathering",
          is_free: false,
          ...over,
        }),
      ]);

      expect(mockUpdate).toHaveBeenCalledWith({ category: written });
    });

    /**
     * The cache is read for suspicious rows only, and a hint can lift a row out
     * of suspicious. Both titles below recompute to others, so before the hint
     * their cached answer was applied every run; with the hint it went unread
     * and the keyword recompute overwrote it. Cases are live NLB rows,
     * 2026-12-20.
     */
    it.each([
      {
        title: "原来我也很厉害！/ Read Chinese",
        hint: "Storytelling Jurong West Library",
        cached: ["workshops", "free"],
        stored: ["workshops", "family", "free"],
      },
      {
        title: "The Founders' Clinic by J. Low / Launch",
        hint: "Workshop National Library Building",
        cached: ["others", "free"],
        stored: ["workshops", "free"],
      },
    ])(
      "keeps the cached answer for $title when the hint lifts it out of suspicious",
      async ({ title, hint, cached, stored }) => {
        echoUpsertedRows();
        mockGetCachedCategory.mockResolvedValueOnce({ categories: cached, viaTitleKey: false });

        await upsertEvents([
          {
            ...makeEvent({ source: "nlb", source_id: "EVT-1", title, is_free: true }),
            _categoryHint: hint,
          },
        ]);

        expect(mockUpdate).toHaveBeenCalledWith({ category: stored });
        expect(mockEnqueueSuspicious).not.toHaveBeenCalled();
      },
    );

    it("keeps a paid event out of free when the hint lifts it out of suspicious (#496)", async () => {
      echoUpsertedRows();
      mockGetCachedCategory.mockResolvedValueOnce({
        categories: ["workshops", "free"],
        viaTitleKey: false,
      });

      await upsertEvents([
        {
          ...makeEvent({
            source: "nlb",
            source_id: "EVT-1",
            title: "原来我也很厉害！/ Read Chinese",
            is_free: false,
            price_min: 15,
            price_max: 15,
          }),
          _categoryHint: "Storytelling Jurong West Library",
        },
      ]);

      expect(mockUpdate).toHaveBeenCalledWith({ category: ["workshops", "family"] });
    });

    it("does not send a row the hint lifted out of suspicious to DeepSeek on a cache miss", async () => {
      echoUpsertedRows();

      await upsertEvents([
        {
          ...makeEvent({
            source: "nlb",
            source_id: "EVT-1",
            title: "原来我也很厉害！/ Read Chinese",
            is_free: true,
          }),
          _categoryHint: "Storytelling Jurong West Library",
        },
      ]);

      expect(mockGetCachedCategory).toHaveBeenCalledTimes(1);
      expect(mockUpdate).not.toHaveBeenCalled();
      expect(mockEnqueueSuspicious).not.toHaveBeenCalled();
    });

    it("falls through to enqueue when cache read throws", async () => {
      mockGetCachedCategory.mockRejectedValueOnce(new Error("supabase down"));
      setupSuspiciousUpsert(null);

      await upsertEvents([
        makeEvent({
          source_id: "ev-others",
          source: "meetup",
          title: "Random Mystery Gathering",
          category: ["others"],
        }),
      ]);

      expect(mockEnqueueSuspicious).toHaveBeenCalledTimes(1);
      expect(mockRecordCategoryCacheHit).not.toHaveBeenCalled();
    });
  });

  // ---- PR 6b: applyOccurrenceAutoFix wiring ----
  describe("applyOccurrenceAutoFix wiring (PR 6b)", () => {
    // makeEvent's 2026-04-13 start must read as UPCOMING here: an event that
    // ended past the grace window skips the backstop (tests below), so on the
    // real clock every case in this block would silently test the skip.
    // Only Date is faked — the backstop's concurrency helper awaits real promises.
    beforeEach(() => {
      vi.useFakeTimers({ toFake: ["Date"] });
      vi.setSystemTime(new Date("2026-04-10T00:00:00.000Z"));
    });
    afterEach(() => {
      vi.useRealTimers();
    });

    /**
     * 🚨 An event that ended more than ENDED_GRACE_DAYS ago gets no occurrence
     * backstop. It used to get one, like any recurring row: on 2026-12-07 the
     * first esplanade run after the 200-page cap was lifted backfilled ~840
     * closed 2026 shows, and 17 of the 21 occurrence calls were for them —
     * 33,312 of the day's 129,424 tokens (SIPF alone 6,864, truncated even
     * after escalation), plus 4 of the 6 "needs review" rows. Nobody can see
     * those occurrence rows: the Past archive (`date=past` in getEvents) runs
     * Query 1 only, `is_recurring = false`, and skips event_occurrences.
     */
    it("skips the backstop for a recurring event that ended more than ENDED_GRACE_DAYS ago", async () => {
      const log = vi.spyOn(console, "log").mockImplementation(() => {});
      const events = [
        makeEvent({
          source_id: "2026-burp",
          source: "esplanade",
          is_recurring: true,
          raw_date_text: "30 Jan – 15 Feb 2026",
          start_time: "2026-01-30T01:30:00.000Z",
          end_time: "2026-02-15T10:00:00.000Z",
        }),
      ];

      await upsertEvents(events);

      expect(mockApplyOccurrenceAutoFix).not.toHaveBeenCalled();
      expect(mockUpsert).toHaveBeenCalled(); // the row itself is still written
      // Not silent: the skip is counted in the scrape log.
      expect(log.mock.calls.some((c) => /esplanade.*1 ended/.test(String(c[0])))).toBe(true);
    });

    it("still backstops a recurring event that ended inside the grace window", async () => {
      const events = [
        makeEvent({
          source_id: "2026-just-closed",
          source: "esplanade",
          is_recurring: true,
          raw_date_text: "1 – 5 Apr 2026",
          start_time: "2026-04-01T11:00:00.000Z",
          end_time: "2026-04-05T13:00:00.000Z",
        }),
      ];

      await upsertEvents(events);

      expect(mockApplyOccurrenceAutoFix).toHaveBeenCalledTimes(1);
    });

    it("in a mixed batch, backstops only the events that have not ended", async () => {
      vi.spyOn(console, "log").mockImplementation(() => {});
      const recurring = { source: "esplanade", is_recurring: true, raw_date_text: "Various dates" };
      const events = [
        makeEvent({
          ...recurring,
          source_id: "ended",
          start_time: "2026-01-01T02:00:00.000Z",
          end_time: "2026-03-01T02:00:00.000Z",
        }),
        makeEvent({
          ...recurring,
          source_id: "long-run",
          start_time: "2025-11-01T02:00:00.000Z",
          end_time: "2027-01-03T10:00:00.000Z",
        }),
        makeEvent({ ...recurring, source_id: "upcoming", start_time: "2026-05-01T11:00:00.000Z" }),
      ];

      await upsertEvents(events);

      const ids = mockApplyOccurrenceAutoFix.mock.calls.map(
        (c) => (c[0] as { source_id: string }).source_id,
      );
      expect(ids.sort()).toEqual(["long-run", "upcoming"]);
    });

    it("calls applyOccurrenceAutoFix for is_recurring=true events without _pendingOccurrences", async () => {
      const events = [
        makeEvent({
          source_id: "ev-recurring",
          source: "esplanade",
          is_recurring: true,
          raw_date_text: "Every Saturday",
          // No _pendingOccurrences — scraper's parseOccurrenceText failed.
        }),
      ];

      await upsertEvents(events);

      expect(mockApplyOccurrenceAutoFix).toHaveBeenCalledTimes(1);
      const [eventArg, sourceArg] = mockApplyOccurrenceAutoFix.mock.calls[0];
      expect((eventArg as { source_id: string }).source_id).toBe("ev-recurring");
      expect(sourceArg).toBe("esplanade");
    });

    it("does NOT call applyOccurrenceAutoFix for non-recurring events", async () => {
      const events = [makeEvent({ source_id: "ev-1", is_recurring: false })];

      await upsertEvents(events);

      expect(mockApplyOccurrenceAutoFix).not.toHaveBeenCalled();
    });

    it("still performs the main upsert when applyOccurrenceAutoFix throws (STAB-2)", async () => {
      // A transport-level failure in the occurrence backstop must NOT abort the
      // whole batch — the main upsert (non-recurring + recurring events alike)
      // still has to land.
      mockApplyOccurrenceAutoFix.mockRejectedValueOnce(new Error("connection reset"));
      const events = [
        makeEvent({
          source_id: "ev-recurring",
          source: "esplanade",
          is_recurring: true,
          raw_date_text: "Every Saturday",
        }),
      ];

      await expect(upsertEvents(events)).resolves.toBeDefined();
      expect(mockUpsert).toHaveBeenCalled(); // main upsert not skipped
    });

    it("does NOT call applyOccurrenceAutoFix when event already has _pendingOccurrences", async () => {
      const events = [
        Object.assign(
          makeEvent({
            source_id: "ev-with-pending",
            is_recurring: true,
            raw_date_text: "Every Saturday",
          }),
          {
            _pendingOccurrences: [{ date: "2026-04-13", start_time: "10:00", end_time: "12:00" }],
          },
        ),
      ];

      await upsertEvents(events);

      expect(mockApplyOccurrenceAutoFix).not.toHaveBeenCalled();
    });

    it("propagates _pendingOccurrences mutation set by applyOccurrenceAutoFix to the input array (so the scraper post-loop sees it)", async () => {
      // Simulate a confident DeepSeek response: applyOccurrenceAutoFix
      // mutates the in-memory event before upsertEvents returns.
      mockApplyOccurrenceAutoFix.mockImplementationOnce(
        async (ev: { _pendingOccurrences?: unknown[] }) => {
          ev._pendingOccurrences = [{ date: "2026-04-13", start_time: "10:00", end_time: "12:00" }];
        },
      );

      const ev = makeEvent({
        source_id: "ev-recurring",
        is_recurring: true,
        raw_date_text: "Every Saturday",
      });
      await upsertEvents([ev]);

      // The mutation must be visible on the input event reference
      // because the scraper's post-loop iterates the same array.
      expect((ev as { _pendingOccurrences?: unknown[] })._pendingOccurrences).toEqual([
        { date: "2026-04-13", start_time: "10:00", end_time: "12:00" },
      ]);
    });

    it("skips applyOccurrenceAutoFix when raw_date_text is null (nothing to feed DeepSeek)", async () => {
      const events = [
        makeEvent({
          source_id: "ev-no-text",
          is_recurring: true,
          raw_date_text: null,
        }),
      ];

      await upsertEvents(events);

      // The helper itself early-returns on null raw_date_text, but
      // upsertEvents is conservative: it doesn't even call the helper
      // when raw_date_text is null. Either way, no call.
      expect(mockApplyOccurrenceAutoFix).not.toHaveBeenCalled();
    });
  });

  // ---- I4: schedule_pattern producer wiring ----
  describe("schedule_pattern wiring (I4)", () => {
    it("derives schedule_pattern from recurrence_pattern for is_recurring events", async () => {
      const events = [
        makeEvent({
          source_id: "ev-recurring",
          is_recurring: true,
          recurrence_pattern: "Every Wednesdays: 7PM to 9PM",
          raw_date_text: "Wed, 07 Jan - Wed, 27 May 2026",
        }),
      ];

      await upsertEvents(events);

      const upsertedData = mockUpsert.mock.calls[0][0] as Array<
        EventInsert & { schedule_pattern: unknown }
      >;
      expect(upsertedData[0].schedule_pattern).toEqual({
        repeatFrequency: "P1W",
        byDay: ["WE"],
        startTime: "19:00",
        endTime: "21:00",
        scheduleTimezone: "Asia/Singapore",
      });
    });

    it("leaves schedule_pattern null for non-recurring events", async () => {
      const events = [
        makeEvent({
          source_id: "ev-once",
          is_recurring: false,
          recurrence_pattern: null,
        }),
      ];

      await upsertEvents(events);

      const upsertedData = mockUpsert.mock.calls[0][0] as Array<
        EventInsert & { schedule_pattern: unknown }
      >;
      expect(upsertedData[0].schedule_pattern).toBeNull();
    });

    it("leaves schedule_pattern null when cadence is not recognisable", async () => {
      // A non-cadence "every other random Tuesday in March" style — parser
      // can't infer a clean Schedule, should fall back to null.
      const events = [
        makeEvent({
          source_id: "ev-unrecognised",
          is_recurring: true,
          recurrence_pattern: "Sessions to be confirmed",
          raw_date_text: "TBC",
        }),
      ];

      await upsertEvents(events);

      const upsertedData = mockUpsert.mock.calls[0][0] as Array<
        EventInsert & { schedule_pattern: unknown }
      >;
      expect(upsertedData[0].schedule_pattern).toBeNull();
    });

    it("preserves an explicit schedule_pattern when the scraper already set it", async () => {
      // Scrapers may pre-compute the pattern themselves; upsert should not
      // clobber it with a re-parse.
      const explicit = {
        repeatFrequency: "P1W" as const,
        byDay: ["MO"] as const,
        startTime: "10:00",
        scheduleTimezone: "Asia/Singapore",
      };
      const events: EventInsert[] = [
        makeEvent({
          source_id: "ev-precomputed",
          is_recurring: true,
          recurrence_pattern: "Every Wednesdays: 7PM to 9PM",
          schedule_pattern: explicit,
        }),
      ];

      await upsertEvents(events);

      const upsertedData = mockUpsert.mock.calls[0][0] as Array<
        EventInsert & { schedule_pattern: unknown }
      >;
      expect(upsertedData[0].schedule_pattern).toEqual(explicit);
    });
  });

  /**
   * #186 — one upsert request writes the UNION of its rows' keys: postgrest-js
   * builds `columns=` from every row, and PostgREST answers a conflict with
   * `DO UPDATE SET col = EXCLUDED.col` for each of those columns, NULL where a
   * row lacks the key. So one row carrying `review_status` wrote NULL over the
   * admin's `confirmed` on every other stored row of the batch. This fake
   * applies those semantics to an in-memory table, so each assertion reads
   * what the database would hold.
   */
  describe("rows that carry different columns (#186)", () => {
    type Row = Record<string, unknown>;
    let table: Map<string, Row>;
    const store = (row: Row) => table.set(String(row.source_id), { ...row });

    beforeEach(() => {
      table = new Map();
      mockIn.mockImplementation(async (_column: string, ids: string[]) => ({
        data: ids.flatMap((id) => table.get(id) ?? []),
        error: null,
      }));
      // The mocked `from()` reinstalls mockUpsert's implementation on every
      // call, so the request is applied when its `.select()` is chained, which
      // happens synchronously right after `.upsert(rows)`.
      mockUpsertSelect.mockImplementation(() => applyRequest());
    });
    const applyRequest = () => {
      const rows = mockUpsert.mock.calls.at(-1)![0] as Row[];
      const columns = [...new Set(rows.flatMap((r) => Object.keys(r)))];
      const written = rows.map((r) => {
        const id = String(r.source_id);
        const next: Row = { ...(table.get(id) ?? { id: `db-${id}` }) };
        for (const c of columns) next[c] = c in r ? r[c] : null;
        table.set(id, next);
        return next;
      });
      return Promise.resolve({ data: written, error: null });
    };

    it("keeps an admin's review_status when a batch-mate's date was backstopped", async () => {
      store({
        ...makeEvent({ source: "eventbrite", source_id: "eb-confirmed" }),
        review_status: "confirmed",
      });
      store({ ...makeEvent({ source: "eventbrite", source_id: "eb-fixed" }), review_status: null });

      await upsertEvents([
        makeEvent({ source: "eventbrite", source_id: "eb-confirmed" }),
        makeEvent({ source: "eventbrite", source_id: "eb-fixed", review_status: "auto_resolved" }),
      ]);

      expect(table.get("eb-confirmed")?.review_status).toBe("confirmed");
      expect(table.get("eb-fixed")?.review_status).toBe("auto_resolved");
    });

    // Each column some scraper sets on only part of its batch: eventbrite's
    // DeepSeek answer, sportshub's release ladder, the price-ask stamp. price_min
    // is the behaviour #186 deliberately changes: nparks leaves the price keys
    // off a row whose card shows none, and a priced batch-mate used to write NULL
    // over the fee an earlier detail fetch found. A missing key means "not
    // observed this run", the same as one row upserted on its own.
    it.each<[string, unknown, unknown]>([
      ["deepseek_response", { confidence: 90 }, { confidence: 95 }],
      [
        "on_sale_tiers",
        [{ label: "Presale", startsAt: "2026-12-01T02:00:00.000Z" }],
        [{ label: "General Sale", startsAt: "2026-12-05T02:00:00.000Z" }],
      ],
      ["price_asked_at", "2026-12-01T00:00:00.000Z", "2026-12-20T00:00:00.000Z"],
      ["price_min", 12, 20],
    ])("keeps a stored %s on a row that does not carry it", async (column, stored, fresh) => {
      store({ ...makeEvent({ source_id: "kept" }), [column]: stored });

      await upsertEvents([
        makeEvent({ source_id: "kept" }),
        { ...makeEvent({ source_id: "carried" }), [column]: fresh } as EventInsert,
      ]);

      expect(table.get("kept")?.[column]).toEqual(stored);
      expect(table.get("carried")?.[column]).toEqual(fresh);
    });

    // A price and its currency are one observation. eventbrite leaves the price
    // keys off a row whose price request failed (#289), and the SGD default
    // then turned a stored US$50 into S$50 until a later request succeeded.
    it("keeps a stored currency on a row that carries no price", async () => {
      store({ ...makeEvent({ source_id: "usd" }), price_min: 50, price_max: 50, currency: "USD" });

      await upsertEvents([
        makeEvent({ source_id: "usd" }),
        makeEvent({ source_id: "priced", price_min: 20, price_max: 20 }),
      ]);

      expect(table.get("usd")).toMatchObject({ price_min: 50, price_max: 50, currency: "USD" });
      // A price without a currency still gets the default: an explicit null
      // fails the column's NOT NULL.
      expect(table.get("priced")).toMatchObject({ price_min: 20, currency: "SGD" });
    });

    // Absent and null are different requests: sistic and onepa send
    // `review_status: null` on purpose, and that must still clear.
    it("still writes a null the row carries", async () => {
      store({ ...makeEvent({ source_id: "cleared" }), review_status: "needs_review" });

      await upsertEvents([
        makeEvent({ source_id: "cleared", review_status: null }),
        makeEvent({ source_id: "flagged", review_status: "needs_review" }),
        makeEvent({ source_id: "plain" }),
      ]);

      expect(table.get("cleared")?.review_status).toBeNull();
      expect(table.get("flagged")?.review_status).toBe("needs_review");
    });

    // #272 — that null is on every sistic and onepa row, and it wrote NULL over
    // the operator's `confirmed` each day. It clears a flag an earlier run's
    // autofix left, never a confirmation; a verdict this run still replaces one.
    it("keeps a stored confirmed on a row that carries a null review_status", async () => {
      store({ ...makeEvent({ source_id: "confirmed" }), review_status: "confirmed" });
      store({ ...makeEvent({ source_id: "re-dated" }), review_status: "confirmed" });

      await upsertEvents([
        makeEvent({ source_id: "confirmed", review_status: null }),
        makeEvent({ source_id: "re-dated", review_status: "auto_resolved" }),
      ]);

      expect(table.get("confirmed")?.review_status).toBe("confirmed");
      expect(table.get("re-dated")?.review_status).toBe("auto_resolved");
    });

    // The category cache pass reads the status the write returns, so it
    // skipped the confirmed row only while the write kept it.
    it("skips the category cache for a confirmed row sent with a null review_status", async () => {
      const suspicious = { source_id: "confirmed", title: "Random Mystery Gathering" };
      store({ ...makeEvent(suspicious), review_status: "confirmed" });

      await upsertEvents([makeEvent({ ...suspicious, review_status: null })]);

      expect(mockGetCachedCategory).not.toHaveBeenCalled();
      expect(mockEnqueueSuspicious).not.toHaveBeenCalled();
    });

    // A row judged free this run carries no price keys (nparks: the card says
    // Free, or the detail page confirms it). Grouped by key set, nothing wrote
    // over the fee an earlier run stored, and the event card renders `$12`
    // whenever price_min > 0, whatever is_free says.
    it.each([
      ["alone", []],
      ["beside a priced row", [makeEvent({ source_id: "priced", price_min: 20, price_max: 20 })]],
    ])("clears a stored fee on a row sent as free (%s)", async (_label, batchMates) => {
      store({ ...makeEvent({ source_id: "now-free" }), price_min: 12, price_max: 12 });

      await upsertEvents([makeEvent({ source_id: "now-free", is_free: true }), ...batchMates]);

      expect(table.get("now-free")).toMatchObject({
        is_free: true,
        price_min: null,
        price_max: null,
      });
    });

    describe("when one key set's request fails", () => {
      const failOn = (sourceId: string) =>
        mockUpsertSelect.mockImplementation(() => {
          const rows = mockUpsert.mock.calls.at(-1)![0] as Row[];
          if (rows.some((r) => r.source_id === sourceId)) {
            return Promise.resolve({
              data: null,
              error: { message: "invalid input syntax for type json" },
            });
          }
          return applyRequest();
        });

      // The failing group goes out first, so the other one is written only if
      // every group is still sent after a failure.
      const batch = () => [
        makeEvent({ source_id: "bad", review_status: "auto_resolved" }),
        makeEvent({
          source: "meetup",
          source_id: "kept",
          title: "Random Mystery Gathering",
          description: null,
        }),
      ];

      it("writes the other groups and throws an error that counts them", async () => {
        failOn("bad");

        const err = await upsertEvents(batch()).catch((e: unknown) => e);

        expect(err).toBeInstanceOf(UpsertEventsError);
        expect((err as UpsertEventsError).eventsFound).toBe(2);
        expect((err as UpsertEventsError).written).toEqual({ created: 1, updated: 0 });
        expect((err as Error).message).toBe(
          "upsertEvents failed: invalid input syntax for type json (1 of 2 rows written)",
        );
        expect(table.has("kept")).toBe(true);
        expect(table.has("bad")).toBe(false);
      });

      it("runs the post-write steps for the rows that were written", async () => {
        failOn("bad");
        const afterWrite = vi.fn().mockResolvedValue(undefined);
        const events = batch();

        await upsertEvents(events, { afterWrite }).catch(() => {});

        expect(afterWrite).toHaveBeenCalledWith([events[1]]);
        expect(mockEnqueueSuspicious).toHaveBeenCalledWith(
          expect.objectContaining({ source_id: "kept" }),
        );
        expect(mockEnqueueSuspicious).not.toHaveBeenCalledWith(
          expect.objectContaining({ source_id: "bad" }),
        );
      });
    });

    it("hands every event to afterWrite when all groups are written", async () => {
      const afterWrite = vi.fn().mockResolvedValue(undefined);
      const events = [
        makeEvent({ source_id: "a" }),
        makeEvent({ source_id: "b", review_status: "auto_resolved" }),
      ];

      await upsertEvents(events, { afterWrite });

      expect(afterWrite).toHaveBeenCalledWith(events);
    });
  });

  /**
   * `upsertEvents` stamps `last_used_at` for the Step 0 anchors that fired.
   *
   * `categorizeEvent` reports fired anchors via a collector rather than writing
   * them, because it is pure by design (its rule shape is re-declared inline
   * specifically to avoid a supabase dependency). `upsertEvents` is the only call
   * site that passes `dbKeywords`, so it is also the only place the write-back can
   * live — the other 19 call sites never reach Step 0.
   *
   * Batched deliberately: one request per upsert batch, collecting across every
   * event, not one request per event.
   */
  function keywordEvent(over: Record<string, unknown> = {}) {
    return {
      source: "onepa",
      source_id: `id-${Math.random()}`,
      title: "20260811 Morning Exercise at Rainbow Ville",
      description: null,
      start_time: "2026-08-11T01:00:00Z",
      end_time: "2026-08-11T02:00:00Z",
      venue_name: "Rainbow Ville",
      source_url: "https://example.com/a",
      is_free: true,
      ...over,
    } as never;
  }

  describe("keyword-usage write-back", () => {
    beforeEach(() => {
      mockLoadKeywords.mockResolvedValue([
        {
          keyword: "morning exercise",
          category: "sports",
          source: "onepa",
          match_scope: "both",
          priority: 5,
        },
      ]);
    });

    it("stamps last_used_at for the anchor that fired", async () => {
      await upsertEvents([keywordEvent()]);

      expect(mockTouchKeywords).toHaveBeenCalledTimes(1);
      expect([...(mockTouchKeywords.mock.calls[0][0] as Set<string>)]).toEqual([
        "morning exercise",
      ]);
    });

    it("collects across the whole batch in ONE call, not per event", async () => {
      mockLoadKeywords.mockResolvedValue([
        {
          keyword: "morning exercise",
          category: "sports",
          source: "onepa",
          match_scope: "both",
          priority: 5,
        },
        {
          keyword: "durian party",
          category: "food",
          source: "onepa",
          match_scope: "both",
          priority: 5,
        },
      ]);

      await upsertEvents([
        keywordEvent({ title: "20260811 Morning Exercise at Rainbow Ville" }),
        keywordEvent({ title: "20260812 Durian Party at Tampines" }),
      ]);

      expect(mockTouchKeywords).toHaveBeenCalledTimes(1);
      expect([...(mockTouchKeywords.mock.calls[0][0] as Set<string>)].sort()).toEqual([
        "durian party",
        "morning exercise",
      ]);
    });

    it("does not call the write-back when no anchor fired", async () => {
      mockLoadKeywords.mockResolvedValue([
        {
          keyword: "nothing matches this",
          category: "sports",
          source: "onepa",
          match_scope: "both",
          priority: 5,
        },
      ]);

      await upsertEvents([keywordEvent()]);

      // A no-op call would be harmless, but asserting it keeps the guard against
      // an empty IN() request at the layer that knows the batch is empty.
      const calls = mockTouchKeywords.mock.calls.filter((c) => (c[0] as Set<string>).size > 0);
      expect(calls).toHaveLength(0);
    });
  });

  // #253: a failed category_keywords read rejects instead of answering "no
  // keywords". It must not cost the batch: the events are categorised by the
  // built-in keywords alone, as on a day no anchor matches, and the digest names
  // the failed read.
  describe("when the category_keywords read fails (#253)", () => {
    it("still writes the batch, with no learned keyword fired", async () => {
      mockLoadKeywords.mockRejectedValue(
        new Error("category_keywords read failed: upstream timeout"),
      );
      const ev = keywordEvent();

      await expect(upsertEvents([ev])).resolves.toEqual({ created: 1, updated: 0 });

      const written = mockUpsert.mock.calls.flatMap(([rows]) => rows as { source_id: string }[]);
      expect(written.map((r) => r.source_id)).toEqual([(ev as { source_id: string }).source_id]);
      const fired = mockTouchKeywords.mock.calls.filter((c) => (c[0] as Set<string>).size > 0);
      expect(fired).toHaveLength(0);
    });
  });
});

describe("upsertOccurrences", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    // Primary path: the atomic replace RPC succeeds.
    mockRpc.mockResolvedValue({ error: null });
    mockDeleteEq.mockResolvedValue({ error: null });
    mockInsert.mockResolvedValue({ error: null });
  });

  // Helper: the deduped rows the primary path hands to the RPC as p_rows.
  const rpcRows = () =>
    (mockRpc.mock.calls[0][1] as { p_rows: Array<Record<string, unknown>> }).p_rows;

  it("replaces via the atomic RPC — no separate delete+insert on the happy path", async () => {
    await upsertOccurrences("event-1", [
      { date: "2026-05-09", start_time: "10:00", end_time: null },
    ]);

    expect(mockRpc).toHaveBeenCalledWith("replace_event_occurrences", {
      p_event_id: "event-1",
      p_rows: expect.any(Array),
    });
    // The old non-atomic path must not run when the RPC succeeds.
    expect(mockDelete).not.toHaveBeenCalled();
    expect(mockInsert).not.toHaveBeenCalled();
  });

  it("returns 0 when occurrences array is empty (RPC clears with an empty set)", async () => {
    const result = await upsertOccurrences("event-1", []);

    expect(result).toEqual({ created: 0 });
    expect(rpcRows()).toEqual([]);
  });

  it("passes unique (date, start_time) pairs once to the RPC", async () => {
    const occurrences: OccurrenceInsert[] = [
      { date: "2026-05-09", start_time: "09:30", end_time: "12:00" },
      { date: "2026-05-24", start_time: "09:30", end_time: "12:00" },
      { date: "2026-05-24", start_time: "15:00", end_time: "17:30" },
    ];

    const result = await upsertOccurrences("event-1", occurrences);

    expect(result).toEqual({ created: 3 });
    const rows = rpcRows();
    expect(rows).toHaveLength(3);
    expect(rows.every((r) => r.event_id === "event-1")).toBe(true);
  });

  it("deduplicates exact (date, start_time) duplicates before the RPC", async () => {
    // Two parser branches that emit the same occurrence twice should not
    // 23505 inside the RPC insert.
    const occurrences: OccurrenceInsert[] = [
      { date: "2026-05-24", start_time: "09:30", end_time: "12:00" },
      { date: "2026-05-24", start_time: "09:30", end_time: "12:00" },
      { date: "2026-05-24", start_time: "15:00", end_time: "17:30" },
    ];

    const result = await upsertOccurrences("event-1", occurrences);

    expect(result).toEqual({ created: 2 });
    const rows = rpcRows();
    expect(rows).toHaveLength(2);
    expect(rows[0].start_time).toBe("09:30");
    expect(rows[1].start_time).toBe("15:00");
  });

  it("preserves multi-show same-day rows when start_time differs", async () => {
    // Mirrors SISTIC's lite_chinesepenjing01: Sat with both 09:30 and 15:00.
    const occurrences: OccurrenceInsert[] = [
      { date: "2026-05-24", start_time: "09:30", end_time: "12:00" },
      { date: "2026-05-24", start_time: "15:00", end_time: "17:30" },
      { date: "2026-05-30", start_time: "09:30", end_time: "12:00" },
      { date: "2026-05-30", start_time: "15:00", end_time: "17:30" },
    ];

    const result = await upsertOccurrences("event-1", occurrences);

    expect(result).toEqual({ created: 4 });
    expect(rpcRows()).toHaveLength(4);
  });

  it("treats a null start_time as its own dedup key", async () => {
    const occurrences: OccurrenceInsert[] = [
      { date: "2026-05-09", start_time: null, end_time: null },
      { date: "2026-05-09", start_time: null, end_time: null },
      { date: "2026-05-09", start_time: "10:00", end_time: null },
    ];

    const result = await upsertOccurrences("event-1", occurrences);

    expect(result).toEqual({ created: 2 });
  });

  it("falls back to non-atomic delete+insert when the RPC is unavailable", async () => {
    // Migration not applied yet: rpc returns an error → legacy path runs.
    mockRpc.mockResolvedValue({ error: { message: "function does not exist" } });

    const result = await upsertOccurrences("event-1", [
      { date: "2026-05-09", start_time: "10:00", end_time: null },
    ]);

    expect(result).toEqual({ created: 1 });
    expect(mockDelete).toHaveBeenCalled();
    expect(mockInsert).toHaveBeenCalled();
  });

  it("throws when both the RPC and the fallback insert fail", async () => {
    mockRpc.mockResolvedValue({ error: { message: "function does not exist" } });
    mockInsert.mockResolvedValue({ error: { message: "constraint violation" } });

    await expect(
      upsertOccurrences("event-1", [{ date: "2026-05-09", start_time: "10:00", end_time: null }]),
    ).rejects.toEqual({ message: "constraint violation" });
  });
});
