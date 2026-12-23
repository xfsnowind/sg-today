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
