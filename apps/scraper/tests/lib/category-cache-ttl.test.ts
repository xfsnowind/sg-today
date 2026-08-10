/**
 * Category cache TTL raised 30d -> 365d (2026-08-10).
 *
 * Measured against production on 2026-08-10: 857 of 1,150 rows (74.5%) were
 * past the 30-day TTL, median age 58 days, and the cache skewed heavily toward
 * the fast group (onepa 487 + eventbrite 115 + sistic 84 + luma 77 = 763 of
 * 1,000 sampled). Every expired row reads as a miss, so the event re-enters the
 * category-fix buffer and pays for a DeepSeek batch that already answered it —
 * which is why one fast run flushed 7 batches / 140 events while only 26 fast
 * events were actually suspicious in the DB at the time.
 *
 * Why a long TTL is safe HERE, unlike the date cache: an event's genre does not
 * change. "Is this concert music?" has the same answer at day 31 as at day 1,
 * whereas a date can legitimately be rescheduled. The 30-day figure was copied
 * from the date cache, where it protects correctness; here it protected nothing
 * and just discarded paid-for answers on a timer.
 *
 * Correctness is guarded by mechanisms independent of the TTL:
 *   - `review_status='confirmed'` suppresses cache application entirely, so
 *     admin edits always win (upsert.ts).
 *   - `putCachedDeepSeekCategory` overwrites `categories` on re-correction.
 *   - `invalidateCachedDeepSeekCategory` exists for explicit admin eviction.
 *
 * Not infinity: a bounded TTL still bounds the blast radius of a bad
 * classification nobody notices, and keeps the row set eventually collectable.
 */
import { describe, expect, it, vi, beforeEach } from "vitest";

const mockFrom = vi.fn();
vi.mock("../../src/lib/supabase.js", () => ({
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
    const { CATEGORY_CACHE_TTL_DAYS } = await import("../../src/lib/deepseek-category-cache.js");
    expect(CATEGORY_CACHE_TTL_DAYS).toBe(365);
  });

  it("still serves an entry far past the OLD 30-day cutoff", async () => {
    // The exact regression that caused the waste: a 58-day-old row (production
    // median) read as a miss and re-paid for a DeepSeek batch.
    const age58d = new Date(Date.now() - 58 * 86_400_000).toISOString();
    mockFrom.mockReturnValue(
      selectReturning({ categories: ["music"], created_at: age58d, hit_count: 3 }),
    );

    const { getCachedDeepSeekCategory } = await import("../../src/lib/deepseek-category-cache.js");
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

    const { getCachedDeepSeekCategory } = await import("../../src/lib/deepseek-category-cache.js");
    expect(await getCachedDeepSeekCategory("onepa", "evt-old")).toBeNull();
  });

  it("refreshes created_at on re-write so a re-corrected answer restarts its TTL", async () => {
    // Without this, an entry expires 365d after its FIRST write however many
    // times it was re-corrected since — the same slow bleed, just later.
    const upsert = vi.fn().mockResolvedValue({ error: null });
    mockFrom.mockReturnValue({ upsert });

    const { putCachedDeepSeekCategory } = await import("../../src/lib/deepseek-category-cache.js");
    await putCachedDeepSeekCategory("sistic", "evt-2", ["music", "arts"]);

    const row = upsert.mock.calls[0][0] as Record<string, unknown>;
    expect(row.created_at).toBeTypeOf("string");
    expect(Date.parse(row.created_at as string)).toBeGreaterThan(Date.now() - 10_000);
  });
});
