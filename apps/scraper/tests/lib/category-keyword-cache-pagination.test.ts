/**
 * `loadCategoryKeywords` must page — PostgREST clamps every response at the
 * project's `db-max-rows` (1000).
 *
 * Measured against production on 2026-08-10: `category_keywords` held 1,445
 * active rows, the un-paged loader received exactly 1000, and 445 rules (30.8%)
 * were NEVER loaded — onepa 166 / luma 75 / sistic 52 / eventbrite 51 / nlb 46,
 * i.e. the highest-volume sources. 31 events whose normalized title EXACTLY
 * equals a stored keyword were still being sent to DeepSeek on every scrape:
 * the rule had been learned and persisted, but never reached `categorizeEvent`.
 *
 * `priority` is hardcoded to 5 by `buildKeywordRules`, so `ORDER BY priority
 * DESC` has no discriminating power — WHICH 445 rows got dropped was arbitrary
 * and could differ between runs. That makes the failure both silent and
 * non-deterministic: the sticky-learning loop (issue #5/#7) simply stopped
 * closing for a third of its rules once the table crossed 1000.
 *
 * Same class of bug as the one `fetchAllPages` was introduced for in
 * packages/supabase-client (see events.ts) — a full-but-clamped page is
 * indistinguishable from a short final page, so exhaustion is driven by the
 * exact `count` rather than page fullness.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";

const mockRange = vi.fn();
vi.mock("../../src/lib/supabase.js", () => ({
  supabase: {
    from: () => ({
      select: () => ({
        eq: () => ({
          order: () => ({ range: (from: number, to: number) => mockRange(from, to) }),
        }),
      }),
    }),
  },
}));

import {
  loadCategoryKeywords,
  clearCategoryKeywordCache,
} from "../../src/lib/category-keyword-cache.js";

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

    // The exact production regression: 1445 stored, 1000 received, 445 lost.
    expect(got).toHaveLength(1445);
    expect(mockRange.mock.calls.length).toBeGreaterThan(1);
  });

  it("keeps the rules the un-paged query silently dropped", async () => {
    serveClamped(1445);

    const got = await loadCategoryKeywords();

    // A rule beyond the first page must be present — this is the one that was
    // learned, persisted, and then never applied.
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
