import { describe, it, expect } from "vitest";
import { buildKeywordRules, extractCategoryKeyword } from "../../src/lib/category/category-anchor.js";

describe("category-anchor", () => {
  // Issue #5 — sticky learning helpers
  describe("extractCategoryKeyword", () => {
    it("strips '@ Venue' suffix and lowercases", () => {
      expect(extractCategoryKeyword("Toastmasters Public Speaking Club @ Bishan CC")).toBe(
        "toastmasters public speaking club",
      );
    });

    it("strips ' - venue' suffix when present", () => {
      expect(extractCategoryKeyword("Tai Chi Class - Tampines CC")).toBe("tai chi class");
    });

    it("returns lowercased title when no separator present", () => {
      expect(extractCategoryKeyword("Coldplay World Tour 2026")).toBe("coldplay world tour 2026");
    });

    it("strips parenthetical date suffix '(May 2026)'", () => {
      expect(extractCategoryKeyword("Hatha Yoga (May 2026)")).toBe("hatha yoga");
    });

    it("collapses internal whitespace", () => {
      expect(extractCategoryKeyword("Yoga    in   the    Park")).toBe("yoga in the park");
    });
  });

  describe("buildKeywordRules", () => {
    it("creates one row per category, source-scoped, skipping 'free'", () => {
      const rules = buildKeywordRules(
        { title: "Toastmasters Public Speaking Club @ Bishan CC", source: "meetup" },
        ["workshops", "free"],
      );
      expect(rules).toHaveLength(1);
      expect(rules[0]).toEqual({
        keyword: "toastmasters public speaking club",
        category: "workshops",
        source: "meetup",
        match_scope: "both",
        priority: 5,
        is_active: true,
        auto_generated: true,
        source_event_count: 1,
      });
    });

    it("emits multiple rules for multi-category corrections", () => {
      const rules = buildKeywordRules(
        { title: "Kids Cooking Class @ Tampines CC", source: "onepa" },
        ["food", "family", "workshops"],
      );
      expect(rules).toHaveLength(3);
      expect(rules.map((r) => r.category).sort()).toEqual(["family", "food", "workshops"]);
      expect(rules.every((r) => r.keyword === "kids cooking class")).toBe(true);
    });

    it("returns empty array when keyword extraction yields empty string", () => {
      // Pathological — only venue suffix
      const rules = buildKeywordRules({ title: "@ Bishan CC", source: "meetup" }, ["workshops"]);
      expect(rules).toEqual([]);
    });

    it("learns nothing from an answer that also says 'others' (#467)", () => {
      const ev = { title: "Board Games for Seniors", source: "onepa" };
      expect(buildKeywordRules(ev, ["family", "others"])).toEqual([]);
      expect(buildKeywordRules(ev, ["family"])).toHaveLength(1);
    });

    it("returns empty array when DeepSeek result is only 'others'/'free'", () => {
      const rules = buildKeywordRules({ title: "Networking Event", source: "meetup" }, [
        "others",
        "free",
      ]);
      expect(rules).toEqual([]);
    });
  });
});
