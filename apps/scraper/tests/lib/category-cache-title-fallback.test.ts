import { describe, it, expect, vi, beforeEach } from "vitest";

const mockFrom = vi.fn();
vi.mock("../../src/lib/store/supabase.js", () => ({
  supabase: { from: (...args: unknown[]) => mockFrom(...args) },
}));

import {
  getCachedDeepSeekCategory,
  putCachedDeepSeekCategory,
} from "../../src/lib/deepseek/deepseek-category-cache.js";

const noopUpdate = () => ({
  eq: vi.fn().mockReturnValue({ eq: vi.fn().mockResolvedValue({ error: null }) }),
});

/**
 * Mock the two-stage read: the exact (source, source_id) lookup, then the
 * (source, title_key) fallback.
 */
function mockTwoStage(exactRow: unknown, fallbackRows: unknown[]) {
  let call = 0;
  mockFrom.mockImplementation(() => ({
    update: vi.fn().mockImplementation(noopUpdate),
    select: vi.fn().mockImplementation(() => {
      call += 1;
      if (call === 1) {
        // exact: .eq().eq().maybeSingle()
        return {
          eq: () => ({
            eq: () => ({ maybeSingle: async () => ({ data: exactRow, error: null }) }),
          }),
        };
      }
      // fallback: .eq().eq().order().limit()
      return {
        eq: () => ({
          eq: () => ({
            order: () => ({ limit: async () => ({ data: fallbackRows, error: null }) }),
          }),
        }),
      };
    }),
  }));
}

beforeEach(() => mockFrom.mockReset());

describe("getCachedDeepSeekCategory — normalised-title fallback", () => {
  it("returns the exact-key answer without consulting the fallback", async () => {
    mockTwoStage({ categories: ["music"], created_at: new Date().toISOString(), hit_count: 1 }, []);
    const r = await getCachedDeepSeekCategory("sistic", "abc", "Jazz Night at Esplanade");
    expect(r?.categories).toEqual(["music"]);
    // Exact hit must win: an event with a stable id keeps its own answer.
    expect(r?.viaTitleKey).toBe(false);
  });

  it("falls back to a normalised-title match when the exact key misses", async () => {
    // The eventbrite case: same listing, new source_id every day.
    mockTwoStage(null, [{ categories: ["others"], created_at: new Date().toISOString() }]);
    const r = await getCachedDeepSeekCategory(
      "eventbrite",
      "1985697026259",
      "Function Room Rental Singapore (KOKOMO Beach Club & Sentosa)",
    );
    expect(r?.categories).toEqual(["others"]);
    expect(r?.viaTitleKey).toBe(true);
  });

  it("ignores a fallback row that is past the TTL", async () => {
    const old = new Date(Date.now() - 400 * 86_400_000).toISOString();
    mockTwoStage(null, [{ categories: ["music"], created_at: old }]);
    const r = await getCachedDeepSeekCategory("onepa", "PA-1", "WVRN Karaoke IG (29 Jun 2026)");
    expect(r).toBeNull();
  });

  it("does not attempt a fallback when no title is supplied", async () => {
    // Back-compat: legacy 2-arg callers must behave exactly as before.
    mockTwoStage(null, [{ categories: ["music"], created_at: new Date().toISOString() }]);
    const r = await getCachedDeepSeekCategory("onepa", "PA-1");
    expect(r).toBeNull();
  });

  it("does not attempt a fallback when the title normalises to nothing", async () => {
    // A bare date must never become a shared key.
    mockTwoStage(null, [{ categories: ["music"], created_at: new Date().toISOString() }]);
    const r = await getCachedDeepSeekCategory("onepa", "PA-1", "[ 25-08-2026 ]");
    expect(r).toBeNull();
  });

  it("returns null when the fallback finds nothing", async () => {
    mockTwoStage(null, []);
    const r = await getCachedDeepSeekCategory("onepa", "PA-1", "Some Real Programme Name");
    expect(r).toBeNull();
  });
});

describe("putCachedDeepSeekCategory — stores the title key", () => {
  it("writes title_key alongside the answer so later events can reuse it", async () => {
    const upsert = vi.fn().mockResolvedValue({ error: null });
    mockFrom.mockReturnValue({ upsert });
    await putCachedDeepSeekCategory("onepa", "PA-1", ["music"], "WVRN Karaoke IG (29 Jun 2026)");
    const row = upsert.mock.calls[0][0];
    expect(row.title_key).toBe("wvrn karaoke ig");
    expect(row.categories).toEqual(["music"]);
  });

  it("writes a null title_key when the title carries no reusable signal", async () => {
    const upsert = vi.fn().mockResolvedValue({ error: null });
    mockFrom.mockReturnValue({ upsert });
    await putCachedDeepSeekCategory("onepa", "PA-1", ["music"], "2026");
    expect(upsert.mock.calls[0][0].title_key).toBeNull();
  });

  it("omits title_key for legacy 3-arg callers rather than inventing one", async () => {
    const upsert = vi.fn().mockResolvedValue({ error: null });
    mockFrom.mockReturnValue({ upsert });
    await putCachedDeepSeekCategory("sistic", "abc", ["music"]);
    expect(upsert.mock.calls[0][0].title_key).toBeNull();
  });
});

describe("digest telemetry", () => {
  it("reports title-key hits separately from exact hits", async () => {
    // A sibling's answer is a real saving, but it is NOT the same event's own
    // answer. Folding both into one number would hide how much of the cache is
    // reuse-by-similarity — and hide it breaking if normalisation regressed.
    const { resetStats, recordCategoryCacheHit, getStats } =
      await import("../../src/lib/deepseek/deepseek-stats.js");
    resetStats();
    recordCategoryCacheHit("eventbrite");
    recordCategoryCacheHit("onepa", true);
    recordCategoryCacheHit("onepa", true);
    const s = getStats();
    expect(s.category_cache_hits_by_source).toEqual({ eventbrite: 1, onepa: 2 });
    expect(s.category_cache_title_hits_by_source).toEqual({ onepa: 2 });
  });
});

describe("unapplied-migration safety", () => {
  it("degrades to exact-key behaviour when title_key is missing from the schema", async () => {
    // Verified on production 2026-08-24: the column did not exist yet, and
    // PostgREST fails the WHOLE request when a query names an unknown column.
    // The write must still land its answer (losing the reusable key is a
    // missed optimisation; losing the cached answer means re-paying DeepSeek).
    const upsert = vi
      .fn()
      .mockResolvedValueOnce({
        error: { message: "column deepseek_category_cache.title_key does not exist" },
      })
      .mockResolvedValueOnce({ error: null });
    mockFrom.mockReturnValue({ upsert });

    await putCachedDeepSeekCategory("onepa", "PA-1", ["music"], "WVRN Karaoke IG (29 Jun 2026)");

    // Retried without title_key rather than throwing the answer away.
    expect(upsert).toHaveBeenCalledTimes(2);
    expect(upsert.mock.calls[0][0]).toHaveProperty("title_key");
    expect(upsert.mock.calls[1][0]).not.toHaveProperty("title_key");
    expect(upsert.mock.calls[1][0].categories).toEqual(["music"]);
  });

  it("reports a missing-column read as a schema problem, not a cache miss", async () => {
    // A silent miss here would look exactly like a cold cache, so the operator
    // would never learn the migration is unapplied — the failure mode this
    // whole change set exists to remove.
    let call = 0;
    mockFrom.mockImplementation(() => ({
      update: vi.fn().mockImplementation(noopUpdate),
      select: vi.fn().mockImplementation(() => {
        call += 1;
        if (call === 1) {
          return {
            eq: () => ({ eq: () => ({ maybeSingle: async () => ({ data: null, error: null }) }) }),
          };
        }
        return {
          eq: () => ({
            eq: () => ({
              order: () => ({
                limit: async () => ({
                  data: null,
                  error: { message: "column deepseek_category_cache.title_key does not exist" },
                }),
              }),
            }),
          }),
        };
      }),
    }));

    await expect(
      getCachedDeepSeekCategory("onepa", "PA-1", "WVRN Karaoke IG (29 Jun 2026)"),
    ).rejects.toThrow(/title_key/);
  });
});
