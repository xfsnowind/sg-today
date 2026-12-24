/**
 * `callDeepSeekCategory` must record the batch's member events on the call log.
 *
 * The renderer side is pinned by `email-category-batch-detail.test.ts`, but a
 * working renderer over a field nobody populates shows an empty section forever
 * and no test would fail — the same shape as the `last_used_at` column that had
 * no writer for months. This pins the producer.
 *
 * The titles are free here: the call site already holds the full event array to
 * build the prompt.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";

const recordCallDetail = vi.fn();

vi.mock("../../src/lib/deepseek/deepseek-stats.js", () => ({
  recordCallDetail,
  recordCategoryCall: vi.fn(),
  recordDateCall: vi.fn(),
  recordPriceCall: vi.fn(),
  recordDateCacheHit: vi.fn(),
  recordCategoryCacheHit: vi.fn(),
  CATEGORY_BATCH_SOURCE: "category-batch",
}));

// Return a well-formed batch answer so the call reaches the logging step.
// Spread the real module rather than listing exports: category-batch.ts also pulls
// UNTRUSTED_NOTE / sanitizeUntrusted from here, and an enumerated mock silently
// rots as exports are added (the trap CLAUDE.md documents for deepseek-stats).
vi.mock("../../src/lib/deepseek/deepseek.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../src/lib/deepseek/deepseek.js")>()),
  fetchDeepSeekJsonWithUsage: vi.fn().mockResolvedValue({
    parsed: { results: [] },
    usage: { prompt: 575, completion: 322, total: 897 },
    attempts: 1,
    timedOut: false,
  }),
}));

// category-batch.ts builds a service-role client at module load; the batch path
// under test never issues a query (processBatch only writes when DeepSeek returns
// corrections, and the mock returns none).
vi.mock("../../src/lib/store/supabase.js", () => ({
  supabase: {
    from: () => ({
      select: () => ({ in: () => Promise.resolve({ data: [], error: null }) }),
      update: () => ({ eq: () => Promise.resolve({ error: null }) }),
      upsert: () => Promise.resolve({ error: null }),
    }),
  },
}));

beforeEach(() => {
  vi.clearAllMocks();
  process.env.DEEPSEEK_API_KEY = "sk-test";
  delete process.env.SKIP_DEEPSEEK;
});

describe("category batch call log", () => {
  it("records every event title and source in the batch", async () => {
    const { processBatch } = await import("../../src/lib/category/category-batch.js");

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

    expect(recordCallDetail).toHaveBeenCalled();
    const rec = recordCallDetail.mock.calls.at(-1)![0];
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
