/**
 * #253: a failed `category_keywords` read must not pass for "no learned
 * keywords", and must not be cached as that for the rest of the run.
 *
 * Same fault as `date_format_rules` (#134) and `price_patterns` (#243):
 * supabase-js returns `{ data: null, error }` instead of throwing, and
 * `loadCategoryKeywords` read only `data`. A timeout became an empty keyword
 * list, cached for the run, and said nowhere, so every upsert of the run
 * categorised its events without the learned anchors.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// An Error entry stands for a query that rejects instead of returning `{ error }`.
const pages: Array<{ data: unknown; error: unknown; count: number | null } | Error> = [];
const table = { queries: 0 };
vi.mock("../../src/lib/supabase.js", () => {
  const chain = {
    select: () => chain,
    eq: () => chain,
    order: () => chain,
    // A tick of latency, like a real round trip, so concurrent callers overlap.
    range: () =>
      new Promise((resolve, reject) =>
        setTimeout(() => {
          const next = pages.shift() ?? { data: [], error: null, count: 0 };
          if (next instanceof Error) reject(next);
          else resolve(next);
        }, 0),
      ),
  };
  return {
    supabase: {
      from: () => {
        table.queries += 1;
        return chain;
      },
    },
  };
});

import {
  clearCategoryKeywordCache,
  loadCategoryKeywords,
} from "../../src/lib/category-keyword-cache.js";
import { drainRuleReadFailures, MAX_RULE_READS } from "../../src/lib/rule-engine.js";

const KEYWORD = {
  keyword: "morning exercise",
  category: "sports",
  source: "onepa",
  match_scope: "both",
  priority: 5,
};
const TIMEOUT = { data: null, error: { message: "upstream timeout" }, count: null };

let errorSpy: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  clearCategoryKeywordCache();
  drainRuleReadFailures();
  pages.length = 0;
  table.queries = 0;
  errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => vi.restoreAllMocks());

const logsNaming = (needle: string) =>
  errorSpy.mock.calls.filter((c) => c.join(" ").includes(needle));

describe("a failed category_keywords read (#253)", () => {
  it("control: a good read returns the keywords", async () => {
    pages.push({ data: [KEYWORD], error: null, count: 1 });
    expect(await loadCategoryKeywords()).toEqual([KEYWORD]);
  });

  it("rejects instead of answering an empty keyword list", async () => {
    pages.push(TIMEOUT);
    await expect(loadCategoryKeywords()).rejects.toThrow("upstream timeout");
  });

  it("is not cached as 'no keywords' for the rest of the run", async () => {
    pages.push(TIMEOUT);
    pages.push({ data: [KEYWORD], error: null, count: 1 });
    await loadCategoryKeywords().catch(() => {});
    expect(await loadCategoryKeywords()).toEqual([KEYWORD]);
  });

  // 1,500 rows take two pages. A failed second page left the first page's 1,000
  // rows, an arbitrary two thirds of the anchors.
  it("fails the whole read when a later page fails, not only the first", async () => {
    pages.push({
      data: Array.from({ length: 1000 }, (_, i) => ({ ...KEYWORD, keyword: `kw-${i}` })),
      error: null,
      count: 1500,
    });
    pages.push(TIMEOUT);
    await expect(loadCategoryKeywords()).rejects.toThrow("upstream timeout");
  });

  it("is recorded for the digest, as a category read", async () => {
    pages.push(TIMEOUT);
    await loadCategoryKeywords().catch(() => {});
    expect(drainRuleReadFailures()).toEqual([
      { kind: "category", source: "all sources", error: "upstream timeout", count: 1 },
    ]);
    const lines = logsNaming("category_keywords");
    expect(lines).toHaveLength(1);
    expect(lines[0].join(" ")).toContain("upstream timeout");
  });

  it("reports a query that rejects, like one that returns an error", async () => {
    pages.push(new Error("fetch failed"));
    await expect(loadCategoryKeywords()).rejects.toThrow("fetch failed");
    expect(drainRuleReadFailures()).toEqual([
      { kind: "category", source: "all sources", error: "fetch failed", count: 1 },
    ]);
  });

  // All 15 sources upsert at once under runScrapers' Promise.allSettled.
  it("shares one read among concurrent upserts", async () => {
    pages.push(TIMEOUT, TIMEOUT, TIMEOUT);
    const results = await Promise.allSettled(
      Array.from({ length: 6 }, () => loadCategoryKeywords()),
    );
    expect(results.every((r) => r.status === "rejected")).toBe(true);
    expect(table.queries).toBe(1);
    expect(drainRuleReadFailures()).toEqual([
      { kind: "category", source: "all sources", error: "upstream timeout", count: 1 },
    ]);
  });

  it("stops reading the table after MAX_RULE_READS failures, and still reports them", async () => {
    const batches = MAX_RULE_READS + 4;
    for (let i = 0; i < batches; i++) pages.push(TIMEOUT);
    for (let i = 0; i < batches; i++) await expect(loadCategoryKeywords()).rejects.toThrow();
    expect(table.queries).toBe(MAX_RULE_READS);
    expect(drainRuleReadFailures()).toEqual([
      { kind: "category", source: "all sources", error: "upstream timeout", count: MAX_RULE_READS },
    ]);
  });

  it("a new run (clearCategoryKeywordCache) reads the table again after giving up", async () => {
    for (let i = 0; i < MAX_RULE_READS; i++) pages.push(TIMEOUT);
    for (let i = 0; i < MAX_RULE_READS + 1; i++) await loadCategoryKeywords().catch(() => {});
    clearCategoryKeywordCache();
    pages.length = 0;
    pages.push({ data: [KEYWORD], error: null, count: 1 });
    expect(await loadCategoryKeywords()).toEqual([KEYWORD]);
  });
});
