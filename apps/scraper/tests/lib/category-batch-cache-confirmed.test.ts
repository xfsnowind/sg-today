/**
 * `processBatch` must cache a DeepSeek answer that CONFIRMS the existing
 * categories, not just one that changes them.
 *
 * Why (2026-08-10): the original loop `continue`d when the answer equalled the
 * current category, skipping both the (unnecessary) events UPDATE and the
 * (necessary) cache write. Such an event stays "suspicious" forever, so every
 * scrape re-sends and re-bills it. Measured in production: 247 of 278 suspicious
 * fast-group events (89%) had no cache row — ~13 batches per run of pure repeat
 * work, twice a day. Run 1 on 2026-08-10 sent 127 events, corrected 25, and
 * wrote only 8 cache rows; the other 102 paid-for answers were discarded.
 *
 * This restores the intent of the commit that introduced the cache (34057d4),
 * whose stated goal was to stop "the same handful of stubborn rows re-entering
 * the batch every cron". A confirmed-correct row IS the stubborn row.
 *
 * The events UPDATE is still correctly skipped — there is nothing to write.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { upsertReply } from "../helpers/upsert-reply.js";

const mockUpdate = vi.fn();
const mockUpdateEq = vi.fn();

vi.mock("../../src/lib/store/supabase.js", () => ({
  supabase: {
    from: vi.fn().mockImplementation(() => ({
      update: mockUpdate.mockImplementation(() => ({ eq: mockUpdateEq })),
      upsert: () => upsertReply(),
    })),
  },
}));

vi.mock("../../src/lib/category/category-keyword-cache.js", () => ({
  clearCategoryKeywordCache: vi.fn(),
}));

const { mockPutCachedCategory } = vi.hoisted(() => ({
  mockPutCachedCategory: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("../../src/lib/deepseek/deepseek-category-cache.js", () => ({
  putCachedDeepSeekCategory: mockPutCachedCategory,
  getCachedDeepSeekCategory: vi.fn().mockResolvedValue(null),
  invalidateCachedDeepSeekCategory: vi.fn().mockResolvedValue(undefined),
}));

const { mockFetchDeepSeekJson } = vi.hoisted(() => ({ mockFetchDeepSeekJson: vi.fn() }));
vi.mock("../../src/lib/deepseek/deepseek.js", () => ({
  fetchDeepSeekJson: mockFetchDeepSeekJson,
  fetchDeepSeekJsonWithUsage: async (...args: unknown[]) => ({
    parsed: await mockFetchDeepSeekJson(...args),
  }),
  sanitizeUntrusted: (t: string) => t.replace(/<\/?untrusted_data>/gi, ""),
  UNTRUSTED_NOTE: "",
  callDeepSeek: vi.fn(),
  callDeepSeekPrice: vi.fn(),
}));

import { processBatch } from "../../src/lib/category/category-batch.js";

beforeEach(() => {
  vi.clearAllMocks();
  process.env.DEEPSEEK_API_KEY = "test-key";
  delete process.env.SKIP_DEEPSEEK;
  mockUpdate.mockImplementation(() => ({ eq: mockUpdateEq }));
  mockUpdateEq.mockResolvedValue({ error: null });
});

describe("processBatch caches confirmed-correct answers", () => {
  it("WRITES the cache when DeepSeek confirms the existing categories", async () => {
    mockFetchDeepSeekJson.mockResolvedValueOnce({
      results: [{ id: "db-1", category: ["others"] }],
    });

    await processBatch([
      {
        id: "db-1",
        source_id: "ev-confirm-1",
        title: "Genuinely uncategorizable thing",
        description: null,
        source: "onepa",
        category: ["others"],
        is_free: false,
      },
    ]);

    expect(mockPutCachedCategory).toHaveBeenCalledWith(
      "onepa",
      "ev-confirm-1",
      ["others"],
      // 4th arg: the title, which backs the normalised-title cache key.
      expect.any(String),
    );
  });

  it("does NOT issue an events UPDATE for a confirmed answer", async () => {
    // Nothing changed, so there is nothing to write to `events`.
    mockFetchDeepSeekJson.mockResolvedValueOnce({
      results: [{ id: "db-2", category: ["others"] }],
    });

    await processBatch([
      {
        id: "db-2",
        source_id: "ev-confirm-2",
        title: "Stuck",
        description: null,
        source: "onepa",
        category: ["others"],
        is_free: false,
      },
    ]);

    expect(mockUpdate).not.toHaveBeenCalled();
  });

  it("does NOT count a confirmed answer as a fix", async () => {
    // `fixed` drives the digest's "reclassified" list; a confirmation is not a
    // reclassification and must not inflate it.
    mockFetchDeepSeekJson.mockResolvedValueOnce({
      results: [{ id: "db-3", category: ["others"] }],
    });

    const result = await processBatch([
      {
        id: "db-3",
        source_id: "ev-confirm-3",
        title: "Stuck",
        description: null,
        source: "onepa",
        category: ["others"],
        is_free: false,
      },
    ]);

    expect(result.fixed).toBe(0);
  });

  it("preserves the 'free' flag when caching a confirmed answer", async () => {
    mockFetchDeepSeekJson.mockResolvedValueOnce({
      results: [{ id: "db-4", category: ["sports"] }],
    });

    await processBatch([
      {
        id: "db-4",
        source_id: "ev-confirm-4",
        title: "Free Morning Run",
        description: null,
        source: "onepa",
        category: ["sports", "free"],
        is_free: true,
      },
    ]);

    // Cached shape must match what a cache HIT would apply to events.category,
    // otherwise a hit would silently strip "free".
    expect(mockPutCachedCategory).toHaveBeenCalledWith(
      "onepa",
      "ev-confirm-4",
      expect.arrayContaining(["sports", "free"]),
      // 4th arg: the title, which backs the normalised-title cache key.
      expect.any(String),
    );
  });

  it("treats a reordered answer as confirmation, not a change", async () => {
    // Set-equal but differently ordered — must not trigger an UPDATE, and must
    // still be cached.
    mockFetchDeepSeekJson.mockResolvedValueOnce({
      results: [{ id: "db-5", category: ["workshops", "family"] }],
    });

    const result = await processBatch([
      {
        id: "db-5",
        source_id: "ev-confirm-5",
        title: "Kids Craft",
        description: null,
        source: "onepa",
        category: ["family", "workshops"],
        is_free: false,
      },
    ]);

    expect(result.fixed).toBe(0);
    expect(mockUpdate).not.toHaveBeenCalled();
    expect(mockPutCachedCategory).toHaveBeenCalledWith(
      "onepa",
      "ev-confirm-5",
      expect.arrayContaining(["family", "workshops"]),
      // 4th arg: the title, which backs the normalised-title cache key.
      expect.any(String),
    );
  });

  it("still skips the cache write when source_id is missing", async () => {
    mockFetchDeepSeekJson.mockResolvedValueOnce({
      results: [{ id: "db-6", category: ["others"] }],
    });

    await processBatch([
      {
        id: "db-6",
        title: "No source_id",
        description: null,
        source: "onepa",
        category: ["others"],
        is_free: false,
      },
    ]);

    expect(mockPutCachedCategory).not.toHaveBeenCalled();
  });

  it("survives a cache-write throw on a confirmed answer", async () => {
    mockFetchDeepSeekJson.mockResolvedValueOnce({
      results: [
        { id: "db-7", category: ["others"] },
        { id: "db-8", category: ["music"] },
      ],
    });
    mockPutCachedCategory.mockRejectedValueOnce(new Error("supabase down"));

    const result = await processBatch([
      {
        id: "db-7",
        source_id: "ev-confirm-7",
        title: "Confirmed",
        description: null,
        source: "onepa",
        category: ["others"],
        is_free: false,
      },
      {
        id: "db-8",
        source_id: "ev-confirm-8",
        title: "Changed",
        description: null,
        source: "onepa",
        category: ["others"],
        is_free: false,
      },
    ]);

    // The throw on the confirmed row must not abort the batch.
    expect(result.fixed).toBe(1);
    expect(mockPutCachedCategory).toHaveBeenCalledTimes(2);
  });
});
