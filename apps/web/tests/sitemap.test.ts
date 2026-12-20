import { describe, it, expect, vi } from "vitest";

// Marketing-audit #11: the sitemap emitted only { en, "zh-Hans" } alternates,
// while every page's <head> (via buildAlternates) also emits x-default. Search
// engines flag the mismatch. This test locks the sitemap to the same three-key
// alternates shape as buildAlternates, with x-default pointing at the English
// URL (the default locale).

// getCellLastModified() pages the bucket window with .range() and reads the
// global newest with .limit(1). Mock a chainable that resolves to no rows so the
// sitemap falls back to the global timestamp and we can assert the alternates.
vi.mock("@/lib/supabase-server", () => {
  const chain: Record<string, unknown> = {};
  for (const m of ["from", "select", "eq", "gte", "lt", "order"]) {
    chain[m] = () => chain;
  }
  chain.limit = () => Promise.resolve({ data: [] });
  chain.range = () => Promise.resolve({ data: [], count: 0 });
  return { getServerSupabase: () => chain };
});

import sitemap from "@/app/sitemap";
import { CATEGORIES, DATES } from "@/lib/ssg-constants";

describe("sitemap alternates (#11)", () => {
  it("every entry carries en, zh-Hans AND x-default, with x-default = English URL", async () => {
    const entries = await sitemap();
    expect(entries.length).toBeGreaterThan(0);
    for (const entry of entries) {
      const langs = entry.alternates?.languages as Record<string, string> | undefined;
      expect(langs, `missing alternates on ${entry.url}`).toBeDefined();
      expect(Object.keys(langs!).sort()).toEqual(["en", "x-default", "zh-Hans"]);
      // x-default must equal the English (non-/zh) URL of the pair.
      expect(langs!["x-default"]).toBe(langs!["en"]);
      expect(langs!["x-default"]).not.toMatch(/\/zh(\/|$)/);
    }
  });
});

/**
 * The sitemap kept its own copy of the category list, and the Tech category
 * (a0e54e6c, 2026-08-17) was added to `lib/ssg-constants.ts` only: the ten
 * `/events/{date}/tech` pages were prerendered and linked from every page but
 * never listed, and Search Console found `/zh/events/today/tech` on its own
 * ("Crawled - currently not indexed", 2026-12-07).
 */
describe("sitemap cells", () => {
  it("lists every prerendered date x category cell, in both locales", async () => {
    const urls = new Set((await sitemap()).map((e) => e.url));
    for (const date of DATES) {
      for (const category of CATEGORIES) {
        expect(urls).toContain(`https://sgtoday.sg/events/${date}/${category}`);
        expect(urls).toContain(`https://sgtoday.sg/zh/events/${date}/${category}`);
      }
    }
  });

  it("includes the tech cells", async () => {
    const urls = (await sitemap()).map((e) => e.url);
    expect(urls).toContain("https://sgtoday.sg/events/weekend/tech");
  });
});
