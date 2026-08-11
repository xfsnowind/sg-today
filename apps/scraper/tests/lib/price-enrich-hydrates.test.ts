/**
 * Both price-enrichment call sites MUST hydrate the ask-state before running the
 * autofix.
 *
 * This is the test class that was missing last round and let a shipped fix be
 * measurably inert in production. `price-asked-state.test.ts` verified that
 * `applyPriceAutoFix` skips when the event carries a stamp, but hand-constructed
 * the stamp — a state the scraper path could never produce, because it never read
 * the database. Two slow runs each re-paid 2,293 tokens with every unit test
 * green.
 *
 * So these assert the WIRING, not the behaviour of the pieces: if a call site
 * stops hydrating, the suppression silently stops working again and no other test
 * fails.
 */
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const SRC = join(import.meta.dirname, "../../src");

function read(rel: string): string {
  return readFileSync(join(SRC, rel), "utf8");
}

describe("stb.ts price enrichment", () => {
  const src = read("sources/stb.ts");

  it("imports the hydrator", () => {
    expect(src).toMatch(/hydratePriceAskState/);
  });

  it("hydrates BEFORE calling applyPriceAutoFix", () => {
    // Ordering is the whole point: hydrating after the autofix would read state
    // the autofix already needed.
    const hydrate = src.indexOf("hydratePriceAskState(");
    const autofix = src.indexOf("applyPriceAutoFix(");
    expect(hydrate).toBeGreaterThan(-1);
    expect(autofix).toBeGreaterThan(-1);
    // Deliberately an index comparison rather than a proximity window: a
    // character budget would be measuring comment length, not structure.
    expect(hydrate).toBeLessThan(autofix);
  });
});

describe("mandai.ts price enrichment", () => {
  const src = read("sources/mandai.ts");

  it("imports the hydrator", () => {
    expect(src).toMatch(/hydratePriceAskState/);
  });

  it("hydrates BEFORE calling applyPriceAutoFix", () => {
    const hydrate = src.indexOf("hydratePriceAskState(");
    const autofix = src.indexOf("applyPriceAutoFix(");
    expect(hydrate).toBeGreaterThan(-1);
    expect(autofix).toBeGreaterThan(-1);
    expect(hydrate).toBeLessThan(autofix);
  });
});

describe("no other source calls applyPriceAutoFix unhydrated", () => {
  it("every applyPriceAutoFix call site also hydrates", () => {
    // visitsg + mandai are the only wired sources today. If a third is migrated
    // and forgets to hydrate, it would silently re-pay on every scrape — the
    // exact failure this file exists to prevent.
    const sources = ["sources/stb.ts", "sources/mandai.ts"];
    for (const rel of sources) {
      const src = read(rel);
      if (!src.includes("applyPriceAutoFix(")) continue;
      expect(src, `${rel} calls applyPriceAutoFix without hydrating`).toMatch(
        /hydratePriceAskState/,
      );
    }
  });
});
