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
import { describe, it, expect, vi, beforeEach } from "vitest";

const { mockUpsertRows, mockUpsert, mockTouch, mockLoadKeywords } = vi.hoisted(() => ({
  mockUpsertRows: vi.fn(),
  mockUpsert: vi.fn(),
  mockTouch: vi.fn().mockResolvedValue(undefined),
  mockLoadKeywords: vi.fn(),
}));

vi.mock("../../src/lib/supabase.js", () => ({
  supabase: {
    from: vi.fn(() => ({
      select: vi.fn(() => ({ eq: vi.fn(() => ({ in: vi.fn().mockResolvedValue({ data: [] }) })) })),
      upsert: vi.fn((rows: unknown) => {
        mockUpsertRows(rows);
        return { select: mockUpsert };
      }),
    })),
  },
}));

vi.mock("../../src/lib/category-keyword-cache.js", () => ({
  loadCategoryKeywords: mockLoadKeywords,
  touchCategoryKeywords: mockTouch,
}));

vi.mock("../../src/lib/category-fix-buffer.js", () => ({
  enqueueSuspicious: vi.fn(),
  flushAll: vi.fn().mockResolvedValue(undefined),
  _resetBuffer: vi.fn(),
}));

vi.mock("../../src/lib/deepseek-category-cache.js", () => ({
  getCachedDeepSeekCategory: vi.fn().mockResolvedValue(null),
  putCachedDeepSeekCategory: vi.fn().mockResolvedValue(undefined),
  invalidateCachedDeepSeekCategory: vi.fn().mockResolvedValue(undefined),
  CATEGORY_CACHE_TTL_DAYS: 30,
}));

vi.mock("../../src/lib/inline-autofix.js", () => ({
  applyDateAutoFix: vi.fn().mockResolvedValue(undefined),
  applyPriceAutoFix: vi.fn().mockResolvedValue(undefined),
  applyOccurrenceAutoFix: vi.fn().mockResolvedValue(undefined),
}));

import { upsertEvents } from "../../src/lib/upsert.js";

function event(over: Record<string, unknown> = {}) {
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

beforeEach(() => {
  vi.clearAllMocks();
  mockUpsert.mockResolvedValue({ data: [], error: null });
  mockTouch.mockResolvedValue(undefined);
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

describe("upsertEvents keyword-usage write-back", () => {
  it("stamps last_used_at for the anchor that fired", async () => {
    await upsertEvents([event()]);

    expect(mockTouch).toHaveBeenCalledTimes(1);
    expect([...(mockTouch.mock.calls[0][0] as Set<string>)]).toEqual(["morning exercise"]);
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
      event({ title: "20260811 Morning Exercise at Rainbow Ville" }),
      event({ title: "20260812 Durian Party at Tampines" }),
    ]);

    expect(mockTouch).toHaveBeenCalledTimes(1);
    expect([...(mockTouch.mock.calls[0][0] as Set<string>)].sort()).toEqual([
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

    await upsertEvents([event()]);

    // A no-op call would be harmless, but asserting it keeps the guard against
    // an empty IN() request at the layer that knows the batch is empty.
    const calls = mockTouch.mock.calls.filter((c) => (c[0] as Set<string>).size > 0);
    expect(calls).toHaveLength(0);
  });
});

// #253: a failed category_keywords read rejects instead of answering "no
// keywords". It must not cost the batch: the events are categorised by the
// built-in keywords alone, as on a day no anchor matches, and the digest names
// the failed read.
describe("upsertEvents when the category_keywords read fails (#253)", () => {
  it("still writes the batch, with no learned keyword fired", async () => {
    mockLoadKeywords.mockRejectedValue(
      new Error("category_keywords read failed: upstream timeout"),
    );
    const ev = event();

    await expect(upsertEvents([ev])).resolves.toEqual({ created: 1, updated: 0 });

    const written = mockUpsertRows.mock.calls.flatMap(([rows]) => rows as { source_id: string }[]);
    expect(written.map((r) => r.source_id)).toEqual([(ev as { source_id: string }).source_id]);
    const fired = mockTouch.mock.calls.filter((c) => (c[0] as Set<string>).size > 0);
    expect(fired).toHaveLength(0);
  });
});
