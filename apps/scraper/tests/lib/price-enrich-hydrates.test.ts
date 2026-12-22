/**
 * Every price-enrichment call site MUST hydrate the ask-state before running the
 * autofix.
 *
 * This is the test class that was missing last round and let a shipped fix be
 * measurably inert in production. `price-asked-state.test.ts` verified that
 * `applyPriceAutoFix` skips when the event carries a stamp, but hand-constructed
 * the stamp — a state the scraper path could never produce, because it never read
 * the database. Two slow runs each re-paid 2,293 tokens with every unit test
 * green.
 *
 * So this asserts the WIRING, not the behaviour of the pieces: if a call site
 * stops hydrating, the suppression silently stops working again and no other test
 * fails. It scans every source, so a newly wired one is held to the same rule.
 */
import { describe, it, expect } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

const SOURCES = join(import.meta.dirname, "../../src/sources");

describe("price enrichment hydrates the ask-state first", () => {
  it("every source that calls applyPriceAutoFix calls hydratePriceAskState before it", () => {
    const callers: string[] = [];
    const unhydrated: string[] = [];
    for (const file of readdirSync(SOURCES)) {
      if (!file.endsWith(".ts")) continue;
      const src = readFileSync(join(SOURCES, file), "utf8");
      const autofix = src.indexOf("applyPriceAutoFix(");
      if (autofix === -1) continue;
      callers.push(file);
      // Ordering is the whole point: hydrating after the autofix would read state
      // the autofix already needed. An index comparison rather than a proximity
      // window: a character budget would be measuring comment length, not
      // structure.
      const hydrate = src.indexOf("hydratePriceAskState(");
      if (hydrate === -1 || hydrate > autofix) unhydrated.push(file);
    }
    expect(unhydrated).toEqual([]);
    // The scan must see the wired sources, or a renamed call passes it empty.
    expect(callers).toEqual(expect.arrayContaining(["mandai.ts", "stb.ts"]));
  });
});
