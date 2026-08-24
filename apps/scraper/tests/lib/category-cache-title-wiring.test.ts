import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

/**
 * Guard tests: the normalised-title fallback only pays off if BOTH call sites
 * thread the title through. A read that omits it can never hit the fallback,
 * and a write that omits it stores title_key = NULL so nothing can ever match
 * — in both cases the feature silently does nothing and no behavioural test
 * fails. Same failure shape as the `learnRule` / inline-rule-learning guards.
 */
const src = (p: string) => readFileSync(join(import.meta.dirname, "../../src/lib", p), "utf8");

describe("category cache title-key wiring", () => {
  it("upsert.ts passes the event title to the cache READ", () => {
    const s = src("upsert.ts");
    const call = /getCachedDeepSeekCategory\(([^)]*)\)/.exec(s);
    expect(call, "getCachedDeepSeekCategory call not found in upsert.ts").not.toBeNull();
    // Must pass a third argument carrying the title.
    expect(call![1]).toMatch(/title/);
  });

  it("category-fix.ts passes the event title to the cache WRITE", () => {
    const s = src("category-fix.ts");
    const call = /putCachedDeepSeekCategory\(([\s\S]{0,160}?)\)/.exec(s);
    expect(call, "putCachedDeepSeekCategory call not found in category-fix.ts").not.toBeNull();
    expect(call![1]).toMatch(/title/);
  });

  it("cacheAnswer forwards a title so confirmations are reusable too", () => {
    // Confirmations (DeepSeek agreeing with the current category) go through
    // the same helper; if they stored a null title_key, the most common answer
    // would be the least reusable one.
    const s = src("category-fix.ts");
    expect(/async function cacheAnswer\([\s\S]{0,400}?title/.test(s)).toBe(true);
  });
});
