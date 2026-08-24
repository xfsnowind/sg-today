/**
 * Integration test for processBatch → deepseek_category_cache write.
 *
 * Verifies that a successful category correction lands in the cache so
 * a future scrape with the same (source, source_id) can skip the
 * DeepSeek batch. Live behaviour is fully mocked at the supabase +
 * fetchDeepSeekJson boundary; this test does NOT exercise real
 * network or DB.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";

const mockUpdate = vi.fn();
const mockUpdateEq = vi.fn();
const mockUpsert = vi.fn();

vi.mock("../../src/lib/supabase.js", () => ({
  supabase: {
    from: vi.fn().mockImplementation(() => ({
      update: mockUpdate.mockImplementation(() => ({ eq: mockUpdateEq })),
      upsert: mockUpsert,
    })),
  },
}));

vi.mock("../../src/lib/category-keyword-cache.js", () => ({
  clearCategoryKeywordCache: vi.fn(),
}));

const { mockPutCachedCategory } = vi.hoisted(() => ({
  mockPutCachedCategory: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("../../src/lib/deepseek-category-cache.js", () => ({
  putCachedDeepSeekCategory: mockPutCachedCategory,
  getCachedDeepSeekCategory: vi.fn().mockResolvedValue(null),
  invalidateCachedDeepSeekCategory: vi.fn().mockResolvedValue(undefined),
}));

const { mockFetchDeepSeekJson } = vi.hoisted(() => ({
  mockFetchDeepSeekJson: vi.fn(),
}));
vi.mock("../../src/lib/deepseek.js", () => ({
  fetchDeepSeekJson: mockFetchDeepSeekJson,
  // category-fix now calls the usage-aware variant (it needs the response's
  // token counts for the digest). Adapt the existing parsed-only mock so the
  // per-case `mockResolvedValueOnce({ results: [...] })` setups still apply.
  fetchDeepSeekJsonWithUsage: async (...args: unknown[]) => ({
    parsed: await mockFetchDeepSeekJson(...args),
  }),
  sanitizeUntrusted: (t: string) => t.replace(/<\/?untrusted_data>/gi, ""),
  UNTRUSTED_NOTE: "",
  callDeepSeek: vi.fn(),
  callDeepSeekPrice: vi.fn(),
}));

import { processBatch } from "../../src/lib/category-fix.js";

beforeEach(() => {
  vi.clearAllMocks();
  process.env.DEEPSEEK_API_KEY = "test-key";
  delete process.env.SKIP_DEEPSEEK;
  mockUpdate.mockImplementation(() => ({ eq: mockUpdateEq }));
  mockUpdateEq.mockResolvedValue({ error: null });
  mockUpsert.mockResolvedValue({ error: null });
});

describe("processBatch → deepseek_category_cache integration", () => {
  it("writes cache entry after a successful category correction", async () => {
    mockFetchDeepSeekJson.mockResolvedValueOnce({
      results: [{ id: "db-1", category: ["music"] }],
    });

    await processBatch([
      {
        id: "db-1",
        source_id: "ev-cache-1",
        title: "Symphony Night",
        description: null,
        source: "sistic",
        category: ["arts"],
        is_free: false,
      },
    ]);

    expect(mockPutCachedCategory).toHaveBeenCalledWith(
      "sistic",
      "ev-cache-1",
      expect.arrayContaining(["music"]),
      // 4th arg: the title, which backs the normalised-title cache key.
      expect.any(String),
    );
  });

  it("preserves 'free' flag in the cached categories", async () => {
    mockFetchDeepSeekJson.mockResolvedValueOnce({
      results: [{ id: "db-2", category: ["music"] }],
    });

    await processBatch([
      {
        id: "db-2",
        source_id: "ev-cache-2",
        title: "Free Concert",
        description: null,
        source: "meetup",
        category: ["others", "free"],
        is_free: true,
      },
    ]);

    expect(mockPutCachedCategory).toHaveBeenCalledWith(
      "meetup",
      "ev-cache-2",
      expect.arrayContaining(["music", "free"]),
      // 4th arg: the title, which backs the normalised-title cache key.
      expect.any(String),
    );
  });

  it("skips cache write when source_id is missing (legacy fixture)", async () => {
    mockFetchDeepSeekJson.mockResolvedValueOnce({
      results: [{ id: "db-3", category: ["music"] }],
    });

    await processBatch([
      {
        id: "db-3",
        title: "No source_id",
        description: null,
        source: "sistic",
        category: ["arts"],
        is_free: false,
      },
    ]);

    expect(mockPutCachedCategory).not.toHaveBeenCalled();
  });

  // BEHAVIOUR CHANGE (2026-08-10): a confirming answer is now CACHED. It was
  // previously dropped along with the (correctly skipped) events UPDATE, so the
  // event stayed suspicious and was re-sent every scrape — 89% of suspicious
  // fast-group events had no cache row, ~13 repeat batches per run. That
  // defeated the purpose of the cache as stated in the commit that added it
  // (34057d4). Full coverage in category-fix-cache-confirmed.test.ts.
  it("NOW writes cache when DeepSeek returns the same categories (no re-send)", async () => {
    mockFetchDeepSeekJson.mockResolvedValueOnce({
      results: [{ id: "db-4", category: ["others"] }],
    });

    await processBatch([
      {
        id: "db-4",
        source_id: "ev-cache-4",
        title: "Stuck",
        description: null,
        source: "meetup",
        category: ["others"],
        is_free: false,
      },
    ]);

    expect(mockPutCachedCategory).toHaveBeenCalledWith(
      "meetup",
      "ev-cache-4",
      ["others"],
      // 4th arg: the title, which backs the normalised-title cache key.
      expect.any(String),
    );
    // Still no events UPDATE — nothing changed, so there is nothing to write.
    expect(mockUpdate).not.toHaveBeenCalled();
  });

  it("survives a cache write throw and continues processing the batch", async () => {
    mockFetchDeepSeekJson.mockResolvedValueOnce({
      results: [
        { id: "db-5", category: ["music"] },
        { id: "db-6", category: ["sports"] },
      ],
    });
    mockPutCachedCategory.mockRejectedValueOnce(new Error("supabase down"));
    mockPutCachedCategory.mockResolvedValueOnce(undefined);

    const result = await processBatch([
      {
        id: "db-5",
        source_id: "ev-cache-5",
        title: "First",
        description: null,
        source: "sistic",
        category: ["arts"],
        is_free: false,
      },
      {
        id: "db-6",
        source_id: "ev-cache-6",
        title: "Second",
        description: null,
        source: "sistic",
        category: ["arts"],
        is_free: false,
      },
    ]);

    expect(result.fixed).toBe(2);
    expect(mockPutCachedCategory).toHaveBeenCalledTimes(2);
  });
});
