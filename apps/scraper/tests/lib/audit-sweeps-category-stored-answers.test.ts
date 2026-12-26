/**
 * The local audit's category scan asked DeepSeek about every event that looked
 * suspicious, also when the answer was already stored. An answer that confirms
 * the category leaves the event suspicious, so each audit paid for it again
 * (#445).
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

import { runCategoryFix } from "../../src/lib/audit/audit-sweeps.js";

const event = (id: string, over: object = {}) => ({
  id,
  source_id: `sid-${id}`,
  title: `Quiet Evening ${id}`,
  description: null,
  source: "onepa",
  category: ["others"],
  is_free: false,
  status: "active",
  ...over,
});
const answer = (id: string, categories: string[], over: object = {}) => ({
  source: "onepa",
  source_id: `sid-${id}`,
  categories,
  created_at: new Date().toISOString(),
  ...over,
});

/** The titles sent to DeepSeek. The stub answers with no result; nothing leaves the process. */
let asked: string[];
const categoryOf = (id: string) => db.rows("events").find((e) => e.id === id)?.category;

beforeEach(() => {
  asked = [];
  vi.stubEnv("DEEPSEEK_API_KEY", "test-key");
  vi.stubGlobal(
    "fetch",
    vi.fn(async (_url: string, init: { body: string }) => {
      asked.push(...new Set(init.body.match(/Quiet Evening \w+/g)));
      return {
        ok: true,
        status: 200,
        json: async () => ({ choices: [{ message: { content: '{"results":[]}' } }] }),
      };
    }),
  );
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("runCategoryFix with stored answers", () => {
  it("asks only about the event that has none", async () => {
    db.reset({
      events: [event("a"), event("b")],
      deepseek_category_cache: [answer("a", ["others"])],
    });
    await runCategoryFix();
    expect(asked).toEqual(["Quiet Evening b"]);
  });

  it("writes a stored answer that differs, without asking", async () => {
    db.reset({
      events: [event("a")],
      deepseek_category_cache: [answer("a", ["workshops"])],
    });
    expect(await runCategoryFix()).toEqual({ fixed: 1, total: 1 });
    expect(categoryOf("a")).toEqual(["workshops"]);
    expect(asked).toEqual([]);
  });

  // `free` says what the event is now, the stored row what it was when asked.
  it.each([
    ["a paid event", ["others"], ["others", "free"], ["others"], 0],
    ["a free event", ["others", "free"], ["others"], ["others", "free"], 0],
    ["a free event with another answer", ["others", "free"], ["arts"], ["arts", "free"], 1],
  ])("keeps the free tag of %s", async (_, category, stored, expected, fixed) => {
    db.reset({
      events: [event("a", { category })],
      deepseek_category_cache: [answer("a", stored)],
    });
    expect(await runCategoryFix()).toEqual({ fixed, total: 1 });
    expect(categoryOf("a")).toEqual(expected);
    expect(asked).toEqual([]);
  });

  // Until #402 it left these alone. The operator confirms a time, never a category.
  it("treats an event whose time the operator confirmed like any other", async () => {
    db.reset({
      events: [
        event("a", { review_status: "confirmed" }),
        event("b", { review_status: "confirmed" }),
      ],
      deepseek_category_cache: [answer("a", ["workshops"])],
    });
    expect(await runCategoryFix()).toMatchObject({ total: 2 });
    expect(categoryOf("a")).toEqual(["workshops"]);
    expect(asked).toEqual(["Quiet Evening b"]);
  });

  it("asks again once the answer is older than the cache keeps it", async () => {
    db.reset({
      events: [event("a")],
      deepseek_category_cache: [answer("a", ["others"], { created_at: "2024-01-01T00:00:00Z" })],
    });
    await runCategoryFix();
    expect(asked).toEqual(["Quiet Evening a"]);
  });

  it("does not take the answer of another source with the same id", async () => {
    db.reset({
      events: [event("a", { source: "nlb" })],
      deepseek_category_cache: [answer("a", ["others"])],
    });
    await runCategoryFix();
    expect(asked).toEqual(["Quiet Evening a"]);
  });

  it("asks nothing when the stored answers cannot be read", async () => {
    db.reset({ events: [event("a")], deepseek_category_cache: [] });
    db.fault = ({ table }) =>
      table === "deepseek_category_cache" ? { error: { message: "timeout" } } : undefined;
    await runCategoryFix();
    db.fault = undefined;
    expect(asked).toEqual([]);
    expect(console.error).toHaveBeenCalled();
  });

  // The ids travel in the GET URL, which has a length limit.
  it("reads the stored answers of 120 events 50 ids at a time", async () => {
    const ids = Array.from({ length: 120 }, (_, i) => `n${i}`);
    db.reset({
      events: ids.map((id) => event(id)),
      deepseek_category_cache: ids.map((id) => answer(id, ["others"])),
    });
    await runCategoryFix();
    expect(asked).toEqual([]);
    expect(db.requests.filter((r) => r.table === "deepseek_category_cache")).toHaveLength(3);
  });

  it("scans only the sources it is given", async () => {
    db.reset({ events: [event("a"), event("b", { source: "nlb" })] });
    await runCategoryFix(new Set(["nlb"]));
    expect(asked).toEqual(["Quiet Evening b"]);
  });
});
