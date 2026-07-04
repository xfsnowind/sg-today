import { describe, it, expect, vi } from "vitest";

// Marketing-audit #11: the sitemap emitted only { en, "zh-Hans" } alternates,
// while every page's <head> (via buildAlternates) also emits x-default. Search
// engines flag the mismatch. This test locks the sitemap to the same three-key
// alternates shape as buildAlternates, with x-default pointing at the English
// URL (the default locale).

// getCellLastModified() calls getServerSupabase().from(...).select(...).eq(...)
// .order(...).limit(...). Mock a chainable that resolves to no rows so the
// sitemap falls back to the global timestamp and we can assert the alternates.
vi.mock("@/lib/supabase-server", () => {
  const chain: Record<string, unknown> = {};
  for (const m of ["from", "select", "eq", "order"]) {
    chain[m] = () => chain;
  }
  chain.limit = () => Promise.resolve({ data: [] });
  return { getServerSupabase: () => chain };
});

import sitemap from "@/app/sitemap";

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
