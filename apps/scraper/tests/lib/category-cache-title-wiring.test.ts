/**
 * The normalised-title fallback only pays off if BOTH ends thread the title
 * through. A read that omits it can never hit the fallback, and a write that
 * omits it stores title_key = NULL so nothing can ever match — in both cases
 * the feature silently does nothing and the event is re-billed every run.
 *
 * onepa stamps the date into each session's title and gives each session its
 * own source_id, so a weekly programme is a new (source, source_id) every
 * week. "Coffee Chat" matches no category keyword, so its computed category is
 * ["others"], which is what sends it to the cache and to DeepSeek. These tests run the real cache module over
 * the shared PostgREST fake: an answer stored for one session must be found
 * for the next one.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

const db = await vi.hoisted(async () => {
  const { fakeSupabase } = await import("../helpers/supabase-fake.js");
  return fakeSupabase({
    schema: {
      events: {
        unique: [["source", "source_id"]],
        defaults: (n) => ({ id: `row-${n}`, review_status: null }),
      },
      deepseek_category_cache: { unique: [["source", "source_id"]] },
      category_keywords: { unique: [["keyword", "category", "source", "match_scope"]] },
    },
  });
});

vi.mock("../../src/lib/store/supabase.js", () => ({ supabase: db.client }));

import { upsertEvents } from "../../src/lib/store/upsert.js";
import { processBatch } from "../../src/lib/category/category-batch.js";
import { getCachedDeepSeekCategory } from "../../src/lib/deepseek/deepseek-category-cache.js";
import { _resetBuffer } from "../../src/lib/category/category-fix-buffer.js";
import { _resetDeepSeekThrottle } from "../../src/lib/deepseek/deepseek.js";
import { clearCategoryKeywordCache } from "../../src/lib/category/category-keyword-cache.js";

const LAST_WEEK = "WVRN Coffee Chat IG (29 Jun 2026)";
const THIS_WEEK = "WVRN Coffee Chat IG (6 Jul 2026)";
const NEXT_WEEK = "WVRN Coffee Chat IG (13 Jul 2026)";

/** DeepSeek's chat-completions answer carrying `results`. */
function deepseekAnswers(results: Array<{ id: string; category: string[] }>) {
  return vi.fn(async () => ({
    ok: true,
    status: 200,
    json: async () => ({
      choices: [{ message: { content: JSON.stringify({ results }) }, finish_reason: "stop" }],
      usage: { prompt_tokens: 100, completion_tokens: 20, total_tokens: 120 },
    }),
  }));
}

/** A suspicious onepa session as the category buffer hands it to processBatch. */
function suspicious(title: string) {
  return {
    id: "row-1",
    source_id: "PA-1",
    title,
    description: null,
    source: "onepa",
    category: ["others"],
    is_free: false,
  };
}

beforeEach(() => {
  db.reset();
  _resetBuffer();
  clearCategoryKeywordCache();
  _resetDeepSeekThrottle();
  process.env.DEEPSEEK_API_KEY = "test-key";
  process.env.DEEPSEEK_MIN_INTERVAL_MS = "0";
  delete process.env.SKIP_DEEPSEEK;
  vi.spyOn(console, "log").mockImplementation(() => {});
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  delete process.env.DEEPSEEK_API_KEY;
  delete process.env.DEEPSEEK_MIN_INTERVAL_MS;
});

describe("category cache title-key wiring", () => {
  it("upsertEvents applies an answer cached under another session's id by title", async () => {
    db.reset({
      deepseek_category_cache: [
        {
          source: "onepa",
          source_id: "PA-1",
          categories: ["food"],
          title_key: "wvrn coffee chat ig",
          created_at: new Date().toISOString(),
          hit_count: 0,
        },
      ],
    });

    await upsertEvents([
      {
        source: "onepa",
        source_id: "PA-2",
        title: THIS_WEEK,
        description: null,
        start_time: "2026-07-06T11:00:00.000Z",
        category: [],
        is_free: false,
      },
    ]);

    expect(db.rows("events").map((r) => [r.source_id, r.category])).toEqual([["PA-2", ["food"]]]);
  });

  it("processBatch stores a correction where the next session's read finds it", async () => {
    vi.stubGlobal("fetch", deepseekAnswers([{ id: "row-1", category: ["food"] }]));

    await processBatch([suspicious(LAST_WEEK)]);

    expect(await getCachedDeepSeekCategory("onepa", "PA-3", NEXT_WEEK)).toEqual({
      categories: ["food"],
      viaTitleKey: true,
    });
  });

  it("processBatch stores a confirmation where the next session's read finds it", async () => {
    // Confirmations (DeepSeek agreeing with the current category) are the most
    // common answer; stored without a title key they would be the least reusable.
    vi.stubGlobal("fetch", deepseekAnswers([{ id: "row-1", category: ["others"] }]));

    await processBatch([suspicious(LAST_WEEK)]);

    expect(await getCachedDeepSeekCategory("onepa", "PA-3", NEXT_WEEK)).toEqual({
      categories: ["others"],
      viaTitleKey: true,
    });
  });
});
