/**
 * `processBatch` persists the model's anchor, not the whole title.
 *
 * The anchor has to survive from the DeepSeek response all the way to the
 * `category_keywords` row, and a missing `anchor` must degrade to the previous
 * mechanical behaviour rather than dropping the rule — that is what keeps this an
 * ADD rather than a change in what gets learned.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";

const { mockFetch, mockUpsert, mockUpdateEq, capturedUpserts } = vi.hoisted(() => {
  const capturedUpserts: unknown[][] = [];
  return {
    capturedUpserts,
    mockFetch: vi.fn(),
    mockUpsert: vi.fn((rows: unknown[]) => {
      capturedUpserts.push(rows);
      return Promise.resolve({ error: null });
    }),
    mockUpdateEq: vi.fn().mockResolvedValue({ error: null }),
  };
});

vi.mock("../../src/lib/store/supabase.js", () => ({
  supabase: {
    from: vi.fn((table: string) => ({
      update: () => ({ eq: mockUpdateEq }),
      upsert: (rows: unknown[]) => {
        if (table === "category_keywords") {
          return { select: async () => ({ data: rows, ...(await mockUpsert(rows)) }) };
        }
        return Promise.resolve({ error: null });
      },
    })),
  },
}));

vi.mock("../../src/lib/category/category-keyword-cache.js", () => ({
  clearCategoryKeywordCache: vi.fn(),
}));
vi.mock("../../src/lib/deepseek/deepseek-category-cache.js", () => ({
  putCachedDeepSeekCategory: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("../../src/lib/deepseek/deepseek-stats.js", () => ({
  CATEGORY_BATCH_SOURCE: "category-batch",
  recordCallDetail: vi.fn(),
  recordCategoryCall: vi.fn(),
}));
vi.mock("../../src/lib/autofix/autofix-buffer.js", () => ({ recordCategoryFix: vi.fn() }));

import { processBatch } from "../../src/lib/category/category-batch.js";
import { extractCategoryKeyword } from "../../src/lib/category/category-anchor.js";
import { putCachedDeepSeekCategory } from "../../src/lib/deepseek/deepseek-category-cache.js";

const TITLE = "20260811 Morning Exercise at Rainbow Ville";

function batch() {
  return [
    {
      id: "e1",
      source_id: "sid-1",
      title: TITLE,
      description: null,
      source: "onepa",
      category: ["others"],
    },
  ];
}

/** Stub the DeepSeek HTTP layer with one results row. */
function respondWith(result: Record<string, unknown>) {
  vi.stubGlobal(
    "fetch",
    vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({
        choices: [{ message: { content: JSON.stringify({ results: [result] }) } }],
        usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 },
      }),
    }),
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  capturedUpserts.length = 0;
  process.env.DEEPSEEK_API_KEY = "test-key";
  process.env.DEEPSEEK_MIN_INTERVAL_MS = "0";
  delete process.env.SKIP_DEEPSEEK;
});

describe("processBatch anchor persistence", () => {
  it("persists the model anchor rather than the mechanical whole-title anchor", async () => {
    respondWith({ id: "e1", category: ["sports"], anchor: "Morning Exercise" });

    const { keywordsLearned } = await processBatch(batch(), { learnAnchor: true });

    expect(keywordsLearned).toBe(1);
    const rows = capturedUpserts[0] as Array<{ keyword: string }>;
    expect(rows[0].keyword).toBe("morning exercise");
    expect(rows[0].keyword).not.toBe(extractCategoryKeyword(TITLE));
  });

  // 2026-11-14: batches are no longer split by anchor length, so an event whose
  // mechanical anchor is already short (<= 3 words) can sit in a batch that asks
  // for anchors. It keeps the mechanical anchor, exactly as when it went in the
  // short lane, whatever the model suggests for it.
  it("keeps the mechanical anchor for a short-anchor event in an anchor batch", async () => {
    respondWith({ id: "e1", category: ["arts"], anchor: "Craft" });

    await processBatch(
      [
        {
          id: "e1",
          source_id: "sid-1",
          title: "Kids Craft Workshop",
          description: null,
          source: "onepa",
          category: ["others"],
        },
      ],
      { learnAnchor: true },
    );

    const rows = capturedUpserts[0] as Array<{ keyword: string }>;
    expect(rows[0].keyword).toBe(extractCategoryKeyword("Kids Craft Workshop"));
    expect(rows[0].keyword).not.toBe("craft");
  });

  it("falls back to the mechanical anchor when the model returns anchor:null", async () => {
    respondWith({ id: "e1", category: ["sports"], anchor: null });

    await processBatch(batch(), { learnAnchor: true });

    const rows = capturedUpserts[0] as Array<{ keyword: string }>;
    expect(rows[0].keyword).toBe(extractCategoryKeyword(TITLE));
  });

  it("falls back when the model omits anchor entirely — old response shape", async () => {
    // The response contract must stay backward compatible: an older cached or
    // retried answer without the field must still learn what it learned before.
    respondWith({ id: "e1", category: ["sports"] });

    await processBatch(batch(), { learnAnchor: true });

    const rows = capturedUpserts[0] as Array<{ keyword: string }>;
    expect(rows[0].keyword).toBe(extractCategoryKeyword(TITLE));
  });

  it("accepts the classification even when the anchor is a hallucination", async () => {
    // The category correction is the primary product; a bad anchor must only
    // cost us the reusable rule, never the fix itself.
    respondWith({ id: "e1", category: ["sports"], anchor: "fitness class" });

    const { fixed } = await processBatch(batch(), { learnAnchor: true });

    expect(fixed).toBe(1);
    const rows = capturedUpserts[0] as Array<{ keyword: string }>;
    expect(rows[0].keyword).toBe(extractCategoryKeyword(TITLE));
  });

  it("keeps the answer but saves no rule when the anchor only names the organiser (#796)", async () => {
    respondWith({ id: "e1", category: ["food"] });
    const log = vi.spyOn(console, "log").mockImplementation(() => {});

    const { fixed, keywordsLearned } = await processBatch(
      [
        {
          id: "e1",
          source_id: "sid-1",
          title: "Punggol Gems RN - Egg Boiling Activity",
          description: "(Punggol Gems RN)",
          source: "onepa",
          category: ["others"],
        },
      ],
      { learnAnchor: false },
    );

    expect(fixed).toBe(1);
    expect(putCachedDeepSeekCategory).toHaveBeenCalledOnce();
    expect(keywordsLearned).toBe(0);
    expect(capturedUpserts).toEqual([]);
    // Without a trace, a refused activity would look like a rule that was there already.
    expect(log).toHaveBeenCalledWith(
      "[category-fix] 1 keyword(s) not saved, only the name of the organiser: punggol gems rn",
    );
    log.mockRestore();
  });

  it("says nothing about refused keywords when none was refused", async () => {
    respondWith({ id: "e1", category: ["sports"], anchor: "Morning Exercise" });
    const log = vi.spyOn(console, "log").mockImplementation(() => {});

    await processBatch(batch(), { learnAnchor: true });

    expect(log.mock.calls.flat().join("\n")).not.toContain("not saved");
    log.mockRestore();
  });

  it("does not reject a result row just because anchor is a non-string", async () => {
    // Validation must stay on `id` + `category`. Tightening it to require a
    // well-typed anchor would discard a paid-for classification.
    respondWith({ id: "e1", category: ["sports"], anchor: 42 });

    const { fixed } = await processBatch(batch(), { learnAnchor: true });
    expect(fixed).toBe(1);
  });
});

void mockFetch;
