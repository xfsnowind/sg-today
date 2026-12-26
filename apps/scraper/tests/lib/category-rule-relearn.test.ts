/**
 * #467: learning a category rule that is already stored must leave the stored
 * row alone. The write set `is_active: true` on it, so a rule that the operator
 * had switched off in /admin/category-keywords was on again after the next event
 * with the same answer.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const db = await vi.hoisted(async () => {
  const { fakeSupabase } = await import("../helpers/supabase-fake.js");
  return fakeSupabase({
    schema: {
      category_keywords: { unique: [["keyword", "category", "source", "match_scope"]] },
      deepseek_category_cache: { unique: [["source", "source_id"]] },
    },
  });
});
vi.mock("../../src/lib/store/supabase.js", () => ({ supabase: db.client }));

import { drainAutoFix, resetAutoFixBuffer } from "../../src/lib/autofix/autofix-buffer.js";
import { processBatch } from "../../src/lib/category/category-batch.js";

const EVENT = {
  id: "e1",
  source_id: "sid-1",
  title: "Pickleball Social Session",
  description: null,
  source: "onepa",
  category: ["others"],
};
const RULE = {
  keyword: "pickleball social session",
  category: "sports",
  source: "onepa",
  match_scope: "both",
  priority: 5,
  is_active: false,
  auto_generated: true,
  source_event_count: 1,
};

/** Classify EVENT with a stubbed DeepSeek answer. No request leaves the process. */
async function answer(category: string[]) {
  vi.stubEnv("DEEPSEEK_API_KEY", "test-key");
  vi.stubGlobal(
    "fetch",
    vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({
        choices: [{ message: { content: JSON.stringify({ results: [{ id: "e1", category }] }) } }],
        usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 },
      }),
    }),
  );
  return processBatch([EVENT]);
}

const storedRules = () =>
  db.rows("category_keywords").map(({ keyword, category, is_active }) => ({
    keyword,
    category,
    is_active,
  }));

beforeEach(() => {
  vi.spyOn(console, "log").mockImplementation(() => {});
  resetAutoFixBuffer();
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("learning a category rule", () => {
  it("stores a new rule, switched on", async () => {
    db.reset({ events: [EVENT], category_keywords: [] });
    await answer(["sports"]);
    expect(storedRules()).toEqual([{ keyword: RULE.keyword, category: "sports", is_active: true }]);
  });

  it("leaves a rule off that the operator switched off", async () => {
    db.reset({ events: [EVENT], category_keywords: [RULE] });
    await answer(["sports"]);
    expect(storedRules()).toEqual([
      { keyword: RULE.keyword, category: "sports", is_active: false },
    ]);
  });

  it("counts a rule as saved only when it was written", async () => {
    db.reset({ events: [EVENT], category_keywords: [] });
    expect((await answer(["sports"])).keywordsLearned).toBe(1);
    expect(drainAutoFix().category.rulesSaved).toBe(1);

    db.reset({ events: [EVENT], category_keywords: [RULE] });
    expect((await answer(["sports"])).keywordsLearned).toBe(0);
    expect(drainAutoFix().category.rulesSaved).toBe(0);
  });

  it("stores no rule for an unsure answer, and still corrects the event", async () => {
    db.reset({ events: [EVENT], category_keywords: [] });
    await answer(["sports", "others"]);
    expect(storedRules()).toEqual([]);
    expect(db.rows("events")[0].category).toEqual(["sports", "others"]);
  });
});
