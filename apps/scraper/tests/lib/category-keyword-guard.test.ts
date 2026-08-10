/**
 * Write-side admission guard for learned `category_keywords` anchors.
 *
 * A noise-only anchor (bare year, acronym fragment, month name) carries no
 * category signal, and since a Step 0 hit skips the hardcoded block ENTIRELY it
 * REPLACES a classification the hardcoded rules would have got right. Word
 * boundaries can't help — `"2026"` IS a whole word. Only the reusable rule is
 * withheld; the DeepSeek correction to `events.category` still lands.
 */
import { describe, it, expect, vi } from "vitest";

// category-fix.ts imports supabase, whose module-load init throws without env.
vi.mock("../../src/lib/supabase.js", () => ({ supabase: {} }));

import { isUsableCategoryKeyword, buildKeywordRules } from "../../src/lib/category-fix.js";

describe("isUsableCategoryKeyword", () => {
  it("rejects a bare year — the production rule that mislabelled 3,247 events", () => {
    expect(isUsableCategoryKeyword("2026")).toBe(false);
  });

  it("rejects a bare date-like number run", () => {
    expect(isUsableCategoryKeyword("20260606")).toBe(false);
    expect(isUsableCategoryKeyword("220626")).toBe(false);
  });

  it("rejects short acronym fragments seen in production", () => {
    for (const kw of ["co", "m3", "sv", "aac", "wec", "bwc", "dfc", "eae", "hug"]) {
      expect(isUsableCategoryKeyword(kw), kw).toBe(false);
    }
  });

  it("rejects a bare month or weekday, with or without a year", () => {
    for (const kw of ["may", "july", "july'26", "sept 2026", "tuesday", "sat"]) {
      expect(isUsableCategoryKeyword(kw), kw).toBe(false);
    }
  });

  it("rejects an anchor with nothing alphanumeric", () => {
    expect(isUsableCategoryKeyword("---")).toBe(false);
    expect(isUsableCategoryKeyword("")).toBe(false);
    expect(isUsableCategoryKeyword("   ")).toBe(false);
  });

  it("accepts a real title that merely CONTAINS a year", () => {
    // Pinned by an existing test — must not regress.
    expect(isUsableCategoryKeyword("coldplay world tour 2026")).toBe(true);
  });

  it("accepts ordinary multi-word anchors", () => {
    for (const kw of [
      "toastmasters public speaking club",
      "morning exercise",
      "durian party",
      "tai chi class",
    ]) {
      expect(isUsableCategoryKeyword(kw), kw).toBe(true);
    }
  });

  it("accepts a single word of 4+ characters", () => {
    expect(isUsableCategoryKeyword("zumba")).toBe(true);
    expect(isUsableCategoryKeyword("jomfest")).toBe(true);
  });

  it("accepts a short CJK anchor — codepoints, not the ASCII length floor", () => {
    // A 4-char ASCII floor would drop real Chinese anchors of 2-3 characters.
    expect(isUsableCategoryKeyword("陪你看报纸")).toBe(true);
    expect(isUsableCategoryKeyword("音乐会")).toBe(true);
  });

  it("accepts an anchor whose length comes from letters plus punctuation", () => {
    expect(isUsableCategoryKeyword("k!dz fest")).toBe(true);
  });
});

describe("buildKeywordRules admission", () => {
  it("emits no rule when the title reduces to a bare year", () => {
    const rules = buildKeywordRules({ title: "2026", source: "onepa" }, ["sports"]);
    expect(rules).toEqual([]);
  });

  it("emits no rule for a short acronym title", () => {
    const rules = buildKeywordRules({ title: "WEC", source: "onepa" }, ["food"]);
    expect(rules).toEqual([]);
  });

  it("still emits rules for a legitimate title", () => {
    const rules = buildKeywordRules(
      { title: "Toastmasters Public Speaking Club @ Bishan CC", source: "meetup" },
      ["workshops"],
    );
    expect(rules).toHaveLength(1);
    expect(rules[0].keyword).toBe("toastmasters public speaking club");
  });

  it("still emits a rule when a real title ends in a year", () => {
    const rules = buildKeywordRules({ title: "Coldplay World Tour 2026", source: "sistic" }, [
      "music",
    ]);
    expect(rules).toHaveLength(1);
    expect(rules[0].keyword).toBe("coldplay world tour 2026");
  });
});
