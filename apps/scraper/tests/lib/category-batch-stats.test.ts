/**
 * processBatch → deepseek-stats call log.
 *
 * The email digest lists WHICH events burned DeepSeek calls, plus per-source
 * token cost. Category corrections are billed per BATCH (≤20 events mixed
 * across sources), so they land under the synthetic `category-batch` source
 * with an "N events" label rather than one row per event.
 *
 * Mocked at the supabase + fetchDeepSeekJsonWithUsage boundary — no real
 * network or DB.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { upsertReply } from "../helpers/upsert-reply.js";

vi.mock("../../src/lib/store/supabase.js", () => ({
  supabase: {
    from: vi.fn().mockImplementation(() => ({
      update: vi.fn().mockImplementation(() => ({
        eq: vi.fn().mockResolvedValue({ error: null }),
      })),
      upsert: () => upsertReply(),
    })),
  },
}));

vi.mock("../../src/lib/category/category-keyword-cache.js", () => ({
  clearCategoryKeywordCache: vi.fn(),
}));

vi.mock("../../src/lib/deepseek/deepseek-category-cache.js", () => ({
  putCachedDeepSeekCategory: vi.fn().mockResolvedValue(undefined),
  getCachedDeepSeekCategory: vi.fn().mockResolvedValue(null),
  invalidateCachedDeepSeekCategory: vi.fn().mockResolvedValue(undefined),
}));

const { mockFetchWithUsage } = vi.hoisted(() => ({
  mockFetchWithUsage: vi.fn(),
}));
vi.mock("../../src/lib/deepseek/deepseek.js", () => ({
  fetchDeepSeekJson: vi.fn(),
  fetchDeepSeekJsonWithUsage: mockFetchWithUsage,
  sanitizeUntrusted: (t: string) => t.replace(/<\/?untrusted_data>/gi, ""),
  UNTRUSTED_NOTE: "",
  callDeepSeek: vi.fn(),
  callDeepSeekPrice: vi.fn(),
}));

import { processBatch } from "../../src/lib/category/category-batch.js";
import { getStats, resetStats } from "../../src/lib/deepseek/deepseek-stats.js";

function makeBatch(n: number) {
  return Array.from({ length: n }, (_, i) => ({
    id: `db-${i}`,
    source_id: `ev-${i}`,
    title: `Event ${i}`,
    description: null,
    source: "sistic",
    category: ["others"],
    is_free: false,
  }));
}

beforeEach(() => {
  vi.clearAllMocks();
  resetStats();
  process.env.DEEPSEEK_API_KEY = "test-key";
  delete process.env.SKIP_DEEPSEEK;
});

describe("processBatch → DeepSeek call log", () => {
  it("logs one call-log row per batch, labelled with the batch size", async () => {
    mockFetchWithUsage.mockResolvedValueOnce({
      parsed: { results: [{ id: "db-0", category: ["music"] }] },
      usage: { prompt: 8000, completion: 1200, total: 9200 },
    });

    await processBatch(makeBatch(3));

    const s = getStats();
    // One row for the batch, NOT three (the API charge is per batch).
    expect(s.calls).toHaveLength(1);
    // toMatchObject, not toEqual: this test owns the "one row, labelled with the
    // batch size" contract. The row also carries the batch's member titles for
    // the digest's bottom section (pinned by email-category-batch-detail.test.ts
    // and by the title case below); asserting exact shape here
    // would make every additive field a failure in an unrelated test.
    expect(s.calls?.[0]).toMatchObject({
      source: "category-batch",
      kind: "category",
      title: "3 events",
      outcome: "resolved",
      usage: { prompt: 8000, completion: 1200, total: 9200 },
    });
  });

  it("aggregates batch tokens under the category-batch source", async () => {
    mockFetchWithUsage.mockResolvedValue({
      parsed: { results: [{ id: "db-0", category: ["music"] }] },
      usage: { prompt: 1000, completion: 100, total: 1100 },
    });

    await processBatch(makeBatch(2));
    await processBatch(makeBatch(2));

    const s = getStats();
    expect(s.token_usage_by_source?.["category-batch"].category).toEqual({
      calls: 2,
      prompt: 2000,
      completion: 200,
      total: 2200,
    });
    expect(s.total_tokens?.total).toBe(2200);
  });

  it("logs a failed batch (null parse) as outcome 'failed'", async () => {
    mockFetchWithUsage.mockResolvedValueOnce({ parsed: null });

    await processBatch(makeBatch(4));

    const s = getStats();
    expect(s.calls).toHaveLength(1);
    expect(s.calls?.[0]).toMatchObject({
      source: "category-batch",
      kind: "category",
      title: "4 events",
      outcome: "failed",
    });
    expect(s.calls![0].usage).toBeUndefined();
  });

  it("does not log a call when SKIP_DEEPSEEK short-circuits", async () => {
    process.env.SKIP_DEEPSEEK = "1";

    await processBatch(makeBatch(2));

    expect(getStats().calls).toHaveLength(0);
    expect(mockFetchWithUsage).not.toHaveBeenCalled();
    delete process.env.SKIP_DEEPSEEK;
  });

  // The renderer is pinned by email-category-batch-detail.test.ts, but a working
  // renderer over a field nobody fills shows an empty section forever and no test
  // would fail, like the `last_used_at` column that had no writer for months.
  it("records every event title and source in the batch", async () => {
    mockFetchWithUsage.mockResolvedValueOnce({
      parsed: { results: [] },
      usage: { prompt: 575, completion: 322, total: 897 },
      attempts: 1,
      timedOut: false,
    });

    await processBatch(
      [
        {
          id: "1",
          source_id: "a",
          title: "Chinatown Heritage Night Walk",
          description: null,
          source: "visitsg",
          category: ["others"],
        },
        {
          id: "2",
          source_id: "b",
          title: "Toastmasters Public Speaking",
          description: null,
          source: "meetup",
          category: ["others"],
        },
      ],
      { learnAnchor: false },
    );

    const { calls } = getStats();
    expect(calls).toHaveLength(1);
    const [rec] = calls ?? [];
    expect(rec.source).toBe("category-batch");
    // The compact one-line label is unchanged — the detail is additive.
    expect(rec.title).toBe("2 events");
    expect(rec.batch_titles).toEqual([
      "Chinatown Heritage Night Walk",
      "Toastmasters Public Speaking",
    ]);
    expect(rec.batch_sources).toEqual(["visitsg", "meetup"]);
    // (source, source_id) is the identity the deepseek_category_cache is keyed
    // on, so it is the only thing that can distinguish "this event was re-sent
    // because its answer never got cached" from "this is a genuinely new
    // listing that happens to share a title with yesterday's". Eventbrite
    // republishes recurring promo listings under a fresh source_id daily, which
    // makes titles alone actively misleading.
    expect(rec.batch_source_ids).toEqual(["a", "b"]);
  });
});
