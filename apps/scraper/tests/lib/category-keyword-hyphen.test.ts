/**
 * `extractCategoryKeyword` must not cut a hyphenated COMPOUND WORD.
 *
 * Why (measured 2026-08-11 over 10,726 active events): the suffix regex was
 * `/\s*[@—–\-—]\s*[^()]*$/u` — `\s*` makes the surrounding whitespace optional,
 * so it strips from the FIRST hyphen to end of string whether or not that hyphen
 * is a separator. 867 titles contain a joint hyphenated word and **573 anchors
 * were truncated mid-word**:
 *
 *   "K-bridge Social Mix"            -> "k"                     (then vetoed as <4 alnum)
 *   "Building Multi-Agent AI Systems"-> "building multi"
 *   "Off-the-Beaten-Track Hike"      -> "off"
 *   "... A Hands-On Workshop"        -> "getting started with quarto: a hands"
 *   "爱的天地-刘家昌新加坡纪念音乐会2" -> "爱的天地"
 *
 * A truncated anchor is worse than a long one: it either matches nothing useful
 * or, when short enough, gets vetoed by `isUsableCategoryKeyword` so the event
 * learns nothing at all despite a paid-for DeepSeek correction.
 *
 * The fix requires whitespace on BOTH sides of the separator. The 2,688 titles
 * with a genuine spaced " - Venue" suffix keep being stripped — pinned below and
 * by the pre-existing "Tai Chi Class - Tampines CC" case in category-fix.test.ts.
 */
import { describe, it, expect, vi } from "vitest";

vi.mock("../../src/lib/store/supabase.js", () => ({ supabase: {} }));
vi.mock("../../src/lib/category/category-keyword-cache.js", () => ({
  clearCategoryKeywordCache: vi.fn(),
}));

import { extractCategoryKeyword } from "../../src/lib/category/category-fix.js";

describe("extractCategoryKeyword keeps joint hyphenated words", () => {
  it("keeps a leading compound word instead of collapsing to one letter", () => {
    // Production's worst case: the anchor became "k", which
    // isUsableCategoryKeyword then vetoes, so nothing was learned at all.
    expect(extractCategoryKeyword("K-bridge Social Mix")).toBe("k-bridge social mix");
  });

  it("keeps a mid-title compound word", () => {
    expect(extractCategoryKeyword("Building Multi-Agent AI Systems")).toBe(
      "building multi-agent ai systems",
    );
  });

  it("keeps a multiply-hyphenated compound", () => {
    expect(extractCategoryKeyword("Off-the-Beaten-Track Hike")).toBe("off-the-beaten-track hike");
  });

  it("keeps a hyphenated adjective before a noun", () => {
    expect(extractCategoryKeyword("A Hands-On Workshop")).toBe("a hands-on workshop");
  });

  it("keeps a CJK title joined by a hyphen", () => {
    expect(extractCategoryKeyword("爱的天地-刘家昌新加坡纪念音乐会")).toBe(
      "爱的天地-刘家昌新加坡纪念音乐会",
    );
  });

  it("keeps a hyphenated source-prefixed title", () => {
    expect(extractCategoryKeyword("FLV-WWR RN Fruits Party 2026")).toBe(
      "flv-wwr rn fruits party 2026",
    );
  });
});

describe("extractCategoryKeyword still strips real separators", () => {
  it("strips a spaced ' - Venue' suffix", () => {
    expect(extractCategoryKeyword("Tai Chi Class - Tampines CC")).toBe("tai chi class");
  });

  it("strips '@ Venue'", () => {
    expect(extractCategoryKeyword("Toastmasters Public Speaking Club @ Bishan CC")).toBe(
      "toastmasters public speaking club",
    );
  });

  it("strips an em-dash suffix", () => {
    expect(extractCategoryKeyword("Jazz Night — Esplanade Concert Hall")).toBe("jazz night");
  });

  it("strips an en-dash suffix", () => {
    expect(extractCategoryKeyword("Board Games & Chill – Tuesday at Open Sourced")).toBe(
      "board games & chill",
    );
  });

  it("strips a trailing parenthetical", () => {
    expect(extractCategoryKeyword("Hatha Yoga (May 2026)")).toBe("hatha yoga");
  });

  it("strips a spaced separator even when the title ALSO has a compound word", () => {
    // Both rules apply: keep "multi-agent", drop " - with Echo Gao".
    expect(extractCategoryKeyword("Building Multi-Agent AI Systems - with Echo Gao")).toBe(
      "building multi-agent ai systems",
    );
  });

  it("collapses internal whitespace", () => {
    expect(extractCategoryKeyword("Yoga    in   the    Park")).toBe("yoga in the park");
  });
});
