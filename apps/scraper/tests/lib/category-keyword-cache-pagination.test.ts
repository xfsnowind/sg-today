/**
 * `loadCategoryKeywords` must page. 1000 is the SERVER cap (PostgREST
 * `db-max-rows`), not a page-size preference — asking for more silently returns
 * 1000, so rows beyond it were learned, persisted, and never applied. A
 * full-but-clamped page is indistinguishable from a short final page, so
 * exhaustion is driven by the exact `count` (same fix as `fetchAllPages` in
 * packages/supabase-client).
 */
import { describe, it, expect, vi, beforeEach } from "vitest";

const mockRange = vi.fn();
vi.mock("../../src/lib/store/supabase.js", () => {
  const query = {
    select: () => query,
    eq: () => query,
    order: () => query,
    range: (from: number, to: number) => mockRange(from, to),
  };
  return { supabase: { from: () => query } };
});

import {
  loadCategoryKeywords,
  clearCategoryKeywordCache,
} from "../../src/lib/category/category-keyword-cache.js";

const row = (i: number) => ({
  keyword: `kw-${i}`,
  category: "workshops",
  source: "onepa",
  match_scope: "both" as const,
  priority: 5,
});

/** Serve `total` rows through a server that clamps every page at `serverCap`. */
function serveClamped(total: number, serverCap = 1000) {
  mockRange.mockImplementation(async (from: number, to: number) => {
    const requested = to - from + 1;
    const size = Math.min(requested, serverCap, Math.max(0, total - from));
    return {
      data: Array.from({ length: size }, (_, k) => row(from + k)),
      count: total,
      error: null,
    };
  });
}

beforeEach(() => {
  clearCategoryKeywordCache();
  mockRange.mockReset();
});

describe("loadCategoryKeywords pagination", () => {
  it("returns ALL rows when the table exceeds the 1000-row server cap", async () => {
    serveClamped(1445);

    const got = await loadCategoryKeywords();

    expect(got).toHaveLength(1445);
    expect(mockRange.mock.calls.length).toBeGreaterThan(1);
  });

  it("keeps the rules the un-paged query silently dropped", async () => {
    serveClamped(1445);

    const got = await loadCategoryKeywords();

    expect(got.some((r) => r.keyword === "kw-1200")).toBe(true);
    expect(got.some((r) => r.keyword === "kw-1444")).toBe(true);
  });

  it("still does a single round-trip when the table fits one page", async () => {
    serveClamped(240);

    const got = await loadCategoryKeywords();

    expect(got).toHaveLength(240);
    expect(mockRange).toHaveBeenCalledTimes(1);
  });

  it("advances by rows actually collected, so a clamped page skips nothing", async () => {
    // Server cap BELOW the requested page size — the stride must follow what
    // came back, not what was asked for, or the gap is skipped outright.
    serveClamped(1200, 500);

    const got = await loadCategoryKeywords();

    expect(got).toHaveLength(1200);
    expect(new Set(got.map((r) => r.keyword)).size).toBe(1200);
  });

  it("stops on a zero-row page instead of looping forever", async () => {
    mockRange.mockResolvedValue({ data: [], count: 9999, error: null });

    const got = await loadCategoryKeywords();

    expect(got).toEqual([]);
    expect(mockRange).toHaveBeenCalledTimes(1);
  });

  it("returns what it has when count is unavailable and a short page arrives", async () => {
    mockRange.mockImplementation(async (from: number) => ({
      data: from === 0 ? Array.from({ length: 10 }, (_, k) => row(k)) : [],
      count: null,
      error: null,
    }));

    const got = await loadCategoryKeywords();

    expect(got).toHaveLength(10);
  });

  it("caches the fully-paged result — a second call does not re-fetch", async () => {
    serveClamped(1445);
    await loadCategoryKeywords();
    const callsAfterLoad = mockRange.mock.calls.length;

    const again = await loadCategoryKeywords();

    expect(again).toHaveLength(1445);
    expect(mockRange.mock.calls.length).toBe(callsAfterLoad);
  });
});
