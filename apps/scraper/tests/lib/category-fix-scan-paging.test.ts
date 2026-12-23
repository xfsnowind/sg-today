/**
 * The local audit's category scan reads every active event. PostgREST answers
 * at most 1000 rows per request, and one unpaged select hid each suspicious
 * row past the first 1000 (#283).
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

const db = await vi.hoisted(async () => {
  const { fakeSupabase } = await import("../helpers/supabase-fake.js");
  return fakeSupabase({ unstableTies: true });
});
vi.mock("../../src/lib/store/supabase.js", () => ({ supabase: db.client }));

import { runCategoryFix } from "../../src/lib/category/category-fix.js";

/** `n` stored events; an `["others"]` category is suspicious. */
function store(n: number, over: (i: number) => object = () => ({})) {
  db.rows("events").push(
    ...Array.from({ length: n }, (_, i) => ({
      id: `db-${String(i).padStart(5, "0")}`,
      title: `Event ${i}`,
      description: null,
      source: "onepa",
      category: ["others"],
      is_free: false,
      status: "active",
      ...over(i),
    })),
  );
}

beforeEach(() => {
  // No batch is sent: `total`, the events the scan found, is what is tested.
  vi.stubEnv("SKIP_DEEPSEEK", "1");
  vi.stubEnv("DEEPSEEK_API_KEY", "");
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
  db.reset();
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("runCategoryFix reads every active event (#283)", () => {
  it.each([999, 1000, 1001, 2500])("finds all %i suspicious events", async (n) => {
    store(n);
    expect((await runCategoryFix()).total).toBe(n);
  });

  it("finds a suspicious event that sorts after 1,500 good ones", async () => {
    store(1501, (i) => (i < 1500 ? { category: ["music"], source: "sistic" } : {}));
    expect((await runCategoryFix()).total).toBe(1);
  });

  it("leaves expired events out", async () => {
    store(1500, (i) => ({ status: i % 2 ? "active" : "expired" }));
    expect((await runCategoryFix()).total).toBe(750);
  });

  it.each([
    ["an error message", { error: { message: "statement timeout" } }, "statement timeout"],
    ["an empty body", { error: { message: "" }, status: 503 }, "HTTP 503"],
  ])("sends nothing when a later page fails with %s, and logs why", async (_, fault, reason) => {
    store(1500);
    db.fault = ({ n }) => (n === 2 ? fault : undefined);
    expect(await runCategoryFix()).toEqual({ fixed: 0, total: 0 });
    expect(console.error).toHaveBeenCalledWith(
      expect.stringContaining("Failed to query events"),
      reason,
    );
  });
});
