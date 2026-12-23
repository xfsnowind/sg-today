/**
 * Category cache TTL raised 30d -> 365d.
 *
 * A long TTL is safe here, unlike the date cache: an event's genre doesn't
 * change, whereas a date can be rescheduled. Every expired row reads as a miss
 * and re-pays for a DeepSeek batch that already answered it. Still finite so a
 * bad classification nobody notices eventually ages out.
 */
import { describe, expect, it, vi, beforeEach } from "vitest";

// Mocked at module load: supabase.js init throws without env.
const mockFrom = vi.fn();
vi.mock("../../src/lib/store/supabase.js", () => ({
  supabase: { from: (...a: unknown[]) => mockFrom(...a) },
}));

function selectReturning(row: unknown) {
  return {
    select: () => ({
      eq: () => ({ eq: () => ({ maybeSingle: async () => ({ data: row, error: null }) }) }),
    }),
    update: () => ({ eq: () => ({ eq: () => ({ then: (r: () => void) => r() }) }) }),
  };
}

describe("category cache TTL", () => {
  beforeEach(() => {
    mockFrom.mockReset();
  });

  it("is one year, not the date cache's 30 days", async () => {
    const { CATEGORY_CACHE_TTL_DAYS } =
      await import("../../src/lib/deepseek/deepseek-category-cache.js");
    expect(CATEGORY_CACHE_TTL_DAYS).toBe(365);
  });

  it("still serves an entry far past the OLD 30-day cutoff", async () => {
    // 58 days is the production median age: under the old TTL the typical row
    // read as a miss and re-paid for a DeepSeek batch.
    const age58d = new Date(Date.now() - 58 * 86_400_000).toISOString();
    mockFrom.mockReturnValue(
      selectReturning({ categories: ["music"], created_at: age58d, hit_count: 3 }),
    );

    const { getCachedDeepSeekCategory } =
      await import("../../src/lib/deepseek/deepseek-category-cache.js");
    const hit = await getCachedDeepSeekCategory("onepa", "evt-1");

    expect(hit).not.toBeNull();
    expect(hit?.categories).toEqual(["music"]);
  });

  it("still expires an entry past the new TTL", async () => {
    // The TTL is longer, not absent — a stale classification must still age out.
    const ancient = new Date(Date.now() - 400 * 86_400_000).toISOString();
    mockFrom.mockReturnValue(
      selectReturning({ categories: ["arts"], created_at: ancient, hit_count: 1 }),
    );

    const { getCachedDeepSeekCategory } =
      await import("../../src/lib/deepseek/deepseek-category-cache.js");
    expect(await getCachedDeepSeekCategory("onepa", "evt-old")).toBeNull();
  });

  it("refreshes created_at on re-write so a re-corrected answer restarts its TTL", async () => {
    // Without this, an entry expires 365d after its FIRST write however many
    // times it was re-corrected since — the same slow bleed, just later.
    const upsert = vi.fn().mockResolvedValue({ error: null });
    mockFrom.mockReturnValue({ upsert });

    const { putCachedDeepSeekCategory } =
      await import("../../src/lib/deepseek/deepseek-category-cache.js");
    await putCachedDeepSeekCategory("sistic", "evt-2", ["music", "arts"]);

    const row = upsert.mock.calls[0][0] as Record<string, unknown>;
    expect(row.created_at).toBeTypeOf("string");
    expect(Date.parse(row.created_at as string)).toBeGreaterThan(Date.now() - 10_000);
  });
});
