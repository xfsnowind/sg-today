/**
 * The price path loads "already asked DeepSeek about this prose" from the
 * database before it asks.
 *
 * This is the test class that was missing in 2026-08 and let a shipped fix be
 * measurably inert in production. `price-asked-state.test.ts` verified that
 * `applyPriceAutoFix` skips when the event carries a stamp, but hand-constructed
 * the stamp — a state the scraper path could never produce, because it never read
 * the database. Two slow runs each re-paid 2,293 tokens with every unit test
 * green. So the event here is as a source builds it, without a stamp.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { ScraperEvent } from "@sg-today/types";

const db = await vi.hoisted(async () => {
  const { fakeSupabase } = await import("../helpers/supabase-fake.js");
  return fakeSupabase();
});
const { ask } = vi.hoisted(() => ({ ask: vi.fn() }));

vi.mock("../../src/lib/store/supabase.js", () => ({ supabase: db.client }));
vi.mock("../../src/lib/price/price-auto-fix.js", async (original) => ({
  ...(await original<typeof import("../../src/lib/price/price-auto-fix.js")>()),
  processPriceAutoFix: ask,
}));

import { enrichPriceFromProse } from "../../src/lib/price/price-enrichment.js";
import { clearPricePatternCache } from "../../src/lib/price/price-runner.js";
import { clearScrapeSessionDedup } from "../../src/lib/run/scrape-session-dedup.js";

const PROSE = "Works are priced below S$15,000";
const card = () =>
  ({
    title: "Affordable Art Fair",
    description: PROSE,
    source: "visitsg",
    source_id: "card-1",
    is_free: false,
  }) as ScraperEvent;
const stored = (price_asked_at: string | null) => ({
  source: "visitsg",
  source_id: "card-1",
  raw_price_text: PROSE,
  price_asked_at,
});

beforeEach(() => {
  vi.clearAllMocks();
  ask.mockResolvedValue({ resolved: false, price: null, deepseekResponse: null, truncated: false });
  clearPricePatternCache();
  clearScrapeSessionDedup();
});

describe("enrichPriceFromProse and the stored ask", () => {
  it("does not ask again about prose the database says was asked about", async () => {
    db.reset({ events: [stored(new Date().toISOString())] });
    await enrichPriceFromProse("visitsg", [card()]);
    expect(ask).not.toHaveBeenCalled();
  });

  it("asks when the database has no stamp for the event", async () => {
    db.reset({ events: [stored(null)] });
    await enrichPriceFromProse("visitsg", [card()]);
    expect(ask).toHaveBeenCalledTimes(1);
  });
});

/** The order lives in `enrichPriceFromProse`, so a source must not rebuild the path from its parts. */
describe("no source builds the price path itself", () => {
  const SOURCES = join(import.meta.dirname, "../../src/sources");
  const files = readdirSync(SOURCES).filter((f) => f.endsWith(".ts"));
  const calling = (name: string) =>
    files.filter((f) => readFileSync(join(SOURCES, f), "utf8").includes(`${name}(`));

  it("visitsg and mandai call enrichPriceFromProse, and no source calls what it orders", () => {
    // The scan must see the wired sources, or a renamed call passes it empty.
    expect(calling("enrichPriceFromProse")).toEqual(["mandai.ts", "stb.ts"]);
    expect(calling("hydratePriceAskState")).toEqual([]);
    expect(calling("applyPriceAutoFix")).toEqual([]);
  });
});
