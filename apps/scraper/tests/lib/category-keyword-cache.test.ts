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

beforeEach(() => {
  clearCategoryKeywordCache();
  mockFrom.mockReset();
});

describe("loadCategoryKeywords", () => {
  // The loader pages via `.range()` (PostgREST clamps every response at
  // db-max-rows; see category-keyword-cache-pagination.test.ts). These fixtures
  // all fit a single page, so `count` is the row total and the walk exits after
  // one round-trip.
  function mockSelect(data: CategoryKeywordRule[] | null) {
    const query = {
      select: () => query,
      eq: () => query,
      order: () => query,
      range: async () => ({ data, count: data?.length ?? 0 }),
    };
    mockFrom.mockReturnValue(query);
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
