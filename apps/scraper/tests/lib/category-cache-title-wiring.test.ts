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

/** A `deepseek_category_cache` row written today. */
function storedAnswer(source: string, source_id: string, title_key: string, categories: string[]) {
  const created_at = new Date().toISOString();
  return { source, source_id, title_key, categories, created_at, hit_count: 0 };
}

describe("an answer goes to its own title only (#785)", () => {
  const TALK = "【走近文化】吃的语言学视角：藏在食物名称背后的故事 | Read Chinese";
  const STORY = "原来我也很厉害！| Read Chinese";

  it("a children's story does not get the answer about a talk with the same English label", async () => {
    // The stored row and the event as they are on 2026-12-23. The library's own
    // event type is what says "family".
    db.reset({
      events: [{ id: "talk", source: "nlb", source_id: "5971078", title: TALK }],
      deepseek_category_cache: [
        storedAnswer("nlb", "5971078", "read chinese", ["workshops", "free"]),
      ],
    });

    await upsertEvents([
      {
        source: "nlb",
        source_id: "5984155",
        title: STORY,
        description: null,
        start_time: "2027-01-09T06:00:00.000Z",
        category: [],
        is_free: true,
        _categoryHint: "Children Jurong West Library",
      },
    ]);

    const story = db.rows("events").find((r) => r.source_id === "5984155");
    expect(story?.category).toEqual(["family", "free"]);
  });

  it("the next session of a Chinese title gets the answer, another Chinese title does not", async () => {
    vi.stubGlobal("fetch", deepseekAnswers([{ id: "row-1", category: ["workshops"] }]));

    await processBatch([{ ...suspicious(TALK), source: "nlb", source_id: "5971078" }]);

    expect(await getCachedDeepSeekCategory("nlb", "next", TALK)).toEqual({
      categories: ["workshops"],
      viaTitleKey: true,
    });
    expect(await getCachedDeepSeekCategory("nlb", "5984155", STORY)).toBeNull();
  });

  it("an English title does not get a row whose key lost the rest of its title", async () => {
    db.reset({
      events: [
        { id: "a", source: "onepa", source_id: "PA-1", title: "Deepa Oli 2026 தீப ஒளி 2026" },
      ],
      deepseek_category_cache: [storedAnswer("onepa", "PA-1", "deepa oli", ["arts"])],
    });

    const title = "Deepa Oli 2026 (One Community Fiesta @Pioneer)";
    expect(await getCachedDeepSeekCategory("onepa", "PA-2", title)).toBeNull();

    // An unread title is a failed read for the digest, not an answer.
    db.fault = ({ table }) => (table === "events" ? { error: { message: "timeout" } } : undefined);
    await expect(getCachedDeepSeekCategory("onepa", "PA-2", title)).rejects.toThrow(/timeout/);
  });

  it("a row still answers for the title it was stored under after its event got a new title", async () => {
    db.reset({
      events: [{ id: "a", source: "luma", source_id: "evt-1", title: "Trail Chats: MacRitchie" }],
      deepseek_category_cache: [
        storedAnswer("luma", "evt-1", "trail chats chestnut nature park", ["sports"]),
      ],
    });

    const title = "Trail Chats: Chestnut Nature Park";
    expect((await getCachedDeepSeekCategory("luma", "evt-2", title))?.categories).toEqual([
      "sports",
    ]);
  });

  it("so does a row under a Chinese title, which the title of its event cannot refute", async () => {
    // Only a key from before #785 lost words, and such a key has none in Chinese.
    db.reset({
      events: [
        { id: "a", source: "nlb", source_id: "1", title: "亲子故事会（第二季）| Read Chinese" },
      ],
      deepseek_category_cache: [storedAnswer("nlb", "1", "亲子故事会 read chinese", ["family"])],
    });

    const answer = await getCachedDeepSeekCategory("nlb", "2", "亲子故事会 | Read Chinese");
    expect(answer).toEqual({ categories: ["family"], viaTitleKey: true });
    expect(db.requests.filter((r) => r.table === "events")).toEqual([]);
  });
});
