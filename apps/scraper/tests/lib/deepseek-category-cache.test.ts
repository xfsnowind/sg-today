import { describe, it, expect, vi, beforeEach } from "vitest";

const mockFrom = vi.fn();
vi.mock("../../src/lib/store/supabase.js", () => ({
  supabase: {
    from: (...args: unknown[]) => mockFrom(...args),
  },
}));

import {
  getCachedDeepSeekCategory,
  putCachedDeepSeekCategory,
  invalidateCachedDeepSeekCategory,
  CATEGORY_CACHE_TTL_DAYS,
} from "../../src/lib/deepseek/deepseek-category-cache.js";

beforeEach(() => {
  mockFrom.mockReset();
});

describe("getCachedDeepSeekCategory", () => {
  function mockSelect(row: Record<string, unknown> | null) {
    const update = vi.fn().mockReturnValue({
      eq: vi.fn().mockReturnValue({ eq: vi.fn().mockResolvedValue({ error: null }) }),
    });
    mockFrom.mockReturnValue({
      select: vi.fn().mockReturnValue({
        eq: vi.fn().mockReturnValue({
          eq: vi.fn().mockReturnValue({
            maybeSingle: vi.fn().mockResolvedValue({ data: row, error: null }),
          }),
        }),
      }),
      update,
    });
  }

  it("returns null on cache miss", async () => {
    mockSelect(null);
    const result = await getCachedDeepSeekCategory("sistic", "abc123");
    expect(result).toBeNull();
  });

  it("returns parsed answer on cache hit within TTL", async () => {
    const recent = new Date(Date.now() - 1_000_000).toISOString();
    mockSelect({
      categories: ["music", "free"],
      created_at: recent,
      hit_count: 3,
    });

    const result = await getCachedDeepSeekCategory("sistic", "abc123");
    // `viaTitleKey: false` was added when the normalised-title fallback landed;
    // an exact-key hit must still report itself as exact.
    expect(result).toEqual({ categories: ["music", "free"], viaTitleKey: false });
  });

  it("returns null when row is older than CATEGORY_CACHE_TTL_DAYS", async () => {
    const stale = new Date(Date.now() - (CATEGORY_CACHE_TTL_DAYS + 1) * 86_400_000).toISOString();
    mockSelect({
      categories: ["music"],
      created_at: stale,
      hit_count: 5,
    });

    const result = await getCachedDeepSeekCategory("sistic", "stale");
    expect(result).toBeNull();
  });

  it("throws when supabase returns an error", async () => {
    mockFrom.mockReturnValue({
      select: vi.fn().mockReturnValue({
        eq: vi.fn().mockReturnValue({
          eq: vi.fn().mockReturnValue({
            maybeSingle: vi
              .fn()
              .mockResolvedValue({ data: null, error: { message: "rls denied" } }),
          }),
        }),
      }),
    });

    await expect(getCachedDeepSeekCategory("sistic", "x")).rejects.toThrow(/rls denied/);
  });

  it("fires the telemetry UPDATE chain on cache hit (regression: void on a thenable never invokes .then)", async () => {
    // See deepseek-cache.test.ts for rationale — same regression guard.
    const recent = new Date(Date.now() - 1_000_000).toISOString();
    const terminalEq = vi.fn().mockResolvedValue({ error: null });
    const update = vi.fn().mockReturnValue({
      eq: vi.fn().mockReturnValue({ eq: terminalEq }),
    });
    mockFrom.mockReturnValue({
      select: vi.fn().mockReturnValue({
        eq: vi.fn().mockReturnValue({
          eq: vi.fn().mockReturnValue({
            maybeSingle: vi.fn().mockResolvedValue({
              data: {
                categories: ["music", "free"],
                created_at: recent,
                hit_count: 7,
              },
              error: null,
            }),
          }),
        }),
      }),
      update,
    });

    await getCachedDeepSeekCategory("sistic", "telemetry-probe");
    await Promise.resolve();

    expect(update).toHaveBeenCalledWith(expect.objectContaining({ hit_count: 8 }));
    expect(terminalEq).toHaveBeenCalledOnce();
  });
});

describe("putCachedDeepSeekCategory", () => {
  it("upserts with the (source, source_id) conflict key", async () => {
    const upsert = vi.fn().mockResolvedValue({ error: null });
    mockFrom.mockReturnValue({ upsert });

    await putCachedDeepSeekCategory("sistic", "abc123", ["music", "free"]);

    expect(mockFrom).toHaveBeenCalledWith("deepseek_category_cache");
    expect(upsert).toHaveBeenCalledOnce();
    const [row, opts] = upsert.mock.calls[0]!;
    expect(opts).toEqual({ onConflict: "source,source_id" });
    expect(row).toMatchObject({
      source: "sistic",
      source_id: "abc123",
      categories: ["music", "free"],
    });
  });

  it("throws when supabase returns an error", async () => {
    mockFrom.mockReturnValue({
      upsert: vi.fn().mockResolvedValue({ error: { message: "permission denied" } }),
    });

    await expect(putCachedDeepSeekCategory("sistic", "x", ["music"])).rejects.toThrow(
      /permission denied/,
    );
  });
});

/**
 * Category cache TTL raised 30d -> 365d.
 *
 * A long TTL is safe here, unlike the date cache: an event's genre doesn't
 * change, whereas a date can be rescheduled. Every expired row reads as a miss
 * and re-pays for a DeepSeek batch that already answered it. Still finite so a
 * bad classification nobody notices eventually ages out.
 */
describe("category cache TTL", () => {
  function selectReturning(row: unknown) {
    return {
      select: () => ({
        eq: () => ({ eq: () => ({ maybeSingle: async () => ({ data: row, error: null }) }) }),
      }),
      update: () => ({ eq: () => ({ eq: () => ({ then: (r: () => void) => r() }) }) }),
    };
  }

  it("is one year, not the date cache's 30 days", async () => {
    expect(CATEGORY_CACHE_TTL_DAYS).toBe(365);
  });

  it("still serves an entry far past the OLD 30-day cutoff", async () => {
    // 58 days is the production median age: under the old TTL the typical row
    // read as a miss and re-paid for a DeepSeek batch.
    const age58d = new Date(Date.now() - 58 * 86_400_000).toISOString();
    mockFrom.mockReturnValue(
      selectReturning({ categories: ["music"], created_at: age58d, hit_count: 3 }),
    );

    const hit = await getCachedDeepSeekCategory("onepa", "evt-1");

    expect(hit).not.toBeNull();
    expect(hit?.categories).toEqual(["music"]);
  });

  it("refreshes created_at on re-write so a re-corrected answer restarts its TTL", async () => {
    // Without this, an entry expires 365d after its FIRST write however many
    // times it was re-corrected since — the same slow bleed, just later.
    const upsert = vi.fn().mockResolvedValue({ error: null });
    mockFrom.mockReturnValue({ upsert });

    await putCachedDeepSeekCategory("sistic", "evt-2", ["music", "arts"]);

    const row = upsert.mock.calls[0][0] as Record<string, unknown>;
    expect(row.created_at).toBeTypeOf("string");
    expect(Date.parse(row.created_at as string)).toBeGreaterThan(Date.now() - 10_000);
  });
});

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
            // The title of the row's own event: gone, as eventbrite's old events are.
            maybeSingle: async () => ({ data: null, error: null }),
          }),
        }),
      };
    }),
  }));
}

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

describe("invalidateCachedDeepSeekCategory", () => {
  it("deletes by (source, source_id)", async () => {
    const eq2 = vi.fn().mockResolvedValue({ error: null });
    const eq1 = vi.fn().mockReturnValue({ eq: eq2 });
    const del = vi.fn().mockReturnValue({ eq: eq1 });
    mockFrom.mockReturnValue({ delete: del });

    await invalidateCachedDeepSeekCategory("sistic", "abc123");

    expect(mockFrom).toHaveBeenCalledWith("deepseek_category_cache");
    expect(del).toHaveBeenCalledOnce();
  });

  it("throws when supabase returns an error", async () => {
    const eq2 = vi.fn().mockResolvedValue({ error: { message: "no privilege" } });
    const eq1 = vi.fn().mockReturnValue({ eq: eq2 });
    mockFrom.mockReturnValue({ delete: vi.fn().mockReturnValue({ eq: eq1 }) });

    await expect(invalidateCachedDeepSeekCategory("sistic", "x")).rejects.toThrow(/no privilege/);
  });
});
