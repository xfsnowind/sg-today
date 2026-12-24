import { describe, it, expect, vi, beforeEach } from "vitest";

const mockFrom = vi.fn();
vi.mock("../../src/lib/store/supabase.js", () => ({
  supabase: {
    from: (...args: unknown[]) => mockFrom(...args),
  },
}));

import {
  loadCategoryKeywords,
  clearCategoryKeywordCache,
  touchCategoryKeywords,
} from "../../src/lib/category/category-keyword-cache.js";
import type { CategoryKeywordRule } from "../../src/lib/category/categorize.js";

function makeKeyword(overrides: Partial<CategoryKeywordRule> = {}): CategoryKeywordRule {
  return {
    keyword: "concert",
    category: "music",
    source: null,
    match_scope: "title",
    priority: 5,
    ...overrides,
  };
}

/** One page of `category_keywords`: rows `from` to `to`, both included, and the exact row count. */
const mockRange = vi.fn();

beforeEach(() => {
  clearCategoryKeywordCache();
  mockRange.mockReset();
  const query = {
    select: () => query,
    eq: () => query,
    order: () => query,
    range: (from: number, to: number) => mockRange(from, to),
  };
  mockFrom.mockReset().mockReturnValue(query);
});

describe("loadCategoryKeywords", () => {
  // The loader pages via `.range()` (PostgREST clamps every response at
  // db-max-rows; see the pagination cases below). These fixtures all fit a single
  // page, so `count` is the row total and the walk exits after one round-trip.
  function mockSelect(data: CategoryKeywordRule[] | null) {
    mockRange.mockResolvedValue({ data, count: data?.length ?? 0, error: null });
  }

  it("fetches active rules from category_keywords ordered by priority desc", async () => {
    const rules = [
      makeKeyword({ keyword: "concert", category: "music", priority: 10 }),
      makeKeyword({ keyword: "yoga", category: "sports", priority: 5 }),
    ];
    mockSelect(rules);

    const got = await loadCategoryKeywords();

    expect(got).toHaveLength(2);
    expect(got[0].keyword).toBe("concert");
    expect(mockFrom).toHaveBeenCalledWith("category_keywords");
  });

  it("caches the result — second call does not hit supabase", async () => {
    mockSelect([makeKeyword()]);
    await loadCategoryKeywords();

    mockFrom.mockClear();
    const cached = await loadCategoryKeywords();

    expect(cached).toHaveLength(1);
    expect(mockFrom).not.toHaveBeenCalled();
  });

  it("returns empty array when supabase data is null", async () => {
    mockSelect(null);
    const got = await loadCategoryKeywords();
    expect(got).toEqual([]);
  });

  it("clearCategoryKeywordCache forces a fresh fetch on the next call", async () => {
    mockSelect([makeKeyword({ keyword: "concert" })]);
    await loadCategoryKeywords();

    clearCategoryKeywordCache();
    mockFrom.mockClear();
    mockSelect([makeKeyword({ keyword: "yoga" })]);
    const fresh = await loadCategoryKeywords();

    expect(fresh[0].keyword).toBe("yoga");
    expect(mockFrom).toHaveBeenCalled();
  });
});

/**
 * `loadCategoryKeywords` must page. 1000 is the SERVER cap (PostgREST
 * `db-max-rows`), not a page-size preference — asking for more silently returns
 * 1000, so rows beyond it were learned, persisted, and never applied. A
 * full-but-clamped page is indistinguishable from a short final page, so
 * exhaustion is driven by the exact `count` (same fix as `fetchAllPages` in
 * packages/supabase-client).
 */
describe("loadCategoryKeywords pagination", () => {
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

/**
 * `touchCategoryKeywords` writes `last_used_at` for the anchors that fired.
 *
 * Why (2026-08-11): the column has had no writer since it was created, so all
 * 1,506 production rows are null and `/admin/category-keywords` has never shown
 * its "last used …" line. Firing telemetry is the prerequisite for retiring dead
 * anchors on evidence rather than on a title-match snapshot.
 *
 * Shape constraints this pins:
 *  - ONE round-trip per batch, not one per event. A slow-group scrape upserts
 *    hundreds of events and Step 0 fires on many of them; per-event writes would
 *    add hundreds of requests to every scrape for pure telemetry.
 *  - Best-effort: a failure must never fail the upsert. The events are already
 *    correctly categorised — losing a timestamp is strictly less bad than losing
 *    the scrape.
 *  - Matched on `keyword` only, so every row sharing that anchor (one per
 *    category — 1,506 rows over 1,291 distinct anchors) is touched together.
 */
describe("touchCategoryKeywords", () => {
  const inFn = vi.fn();
  const update = vi.fn((_patch: Record<string, unknown>) => ({ in: inFn }));

  beforeEach(() => {
    update.mockClear();
    inFn.mockReset().mockResolvedValue({ error: null });
    mockFrom.mockReset().mockReturnValue({ update });
  });

  it("writes last_used_at for every fired anchor in one request", async () => {
    await touchCategoryKeywords(new Set(["morning exercise", "durian party"]));

    expect(mockFrom).toHaveBeenCalledTimes(1);
    expect(mockFrom).toHaveBeenCalledWith("category_keywords");
    expect(update).toHaveBeenCalledTimes(1);
    const [patch] = update.mock.calls[0];
    expect(Object.keys(patch)).toEqual(["last_used_at"]);
    expect(typeof (patch as { last_used_at: string }).last_used_at).toBe("string");
    // Matched by keyword so all category rows for that anchor are touched.
    expect(inFn).toHaveBeenCalledWith("keyword", ["morning exercise", "durian party"]);
  });

  it("is a no-op when nothing fired — no empty IN() request", async () => {
    await touchCategoryKeywords(new Set());
    expect(mockFrom).not.toHaveBeenCalled();
  });

  it("swallows a write failure — telemetry must never fail the scrape", async () => {
    inFn.mockResolvedValue({ error: { message: "boom" } });
    await expect(touchCategoryKeywords(new Set(["x"]))).resolves.toBeUndefined();
  });

  it("swallows a thrown network error too", async () => {
    inFn.mockRejectedValue(new Error("network down"));
    await expect(touchCategoryKeywords(new Set(["x"]))).resolves.toBeUndefined();
  });
});
