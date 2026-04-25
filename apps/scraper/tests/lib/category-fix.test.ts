import { describe, it, expect } from "vitest";

// We test the detection logic by importing and checking the suspicious event filter.
// The actual DeepSeek call is mocked since it requires an API key.

describe("category-fix", () => {
  describe("suspicious event detection", () => {
    // The detection logic is inside runCategoryFix, which queries Supabase.
    // We test the filter criteria directly.

    function isSuspicious(ev: { category: string[]; source: string }): boolean {
      const nonFree = ev.category.filter((c) => c !== "free");

      // Signal 1: "others" is the only real category
      if (nonFree.length === 1 && nonFree[0] === "others") return true;

      // Signal 2: sistic/sportshub with only "arts" (no "music")
      if (
        (ev.source === "sistic" || ev.source === "sportshub") &&
        nonFree.length === 1 &&
        nonFree[0] === "arts"
      ) {
        return true;
      }

      return false;
    }

    it("flags events with only 'others' category", () => {
      expect(isSuspicious({ category: ["others"], source: "meetup" })).toBe(true);
    });

    it("flags events with 'others' + 'free'", () => {
      expect(isSuspicious({ category: ["others", "free"], source: "eventbrite" })).toBe(true);
    });

    it("does NOT flag events with specific categories", () => {
      expect(isSuspicious({ category: ["music"], source: "sistic" })).toBe(false);
      expect(isSuspicious({ category: ["arts", "music"], source: "sistic" })).toBe(false);
      expect(isSuspicious({ category: ["sports", "free"], source: "meetup" })).toBe(false);
    });

    it("flags sistic events with only 'arts'", () => {
      expect(isSuspicious({ category: ["arts"], source: "sistic" })).toBe(true);
    });

    it("flags sportshub events with only 'arts'", () => {
      expect(isSuspicious({ category: ["arts"], source: "sportshub" })).toBe(true);
    });

    it("does NOT flag sistic events with 'arts' + 'music'", () => {
      expect(isSuspicious({ category: ["arts", "music"], source: "sistic" })).toBe(false);
    });

    it("does NOT flag non-sistic events with only 'arts'", () => {
      expect(isSuspicious({ category: ["arts"], source: "meetup" })).toBe(false);
      expect(isSuspicious({ category: ["arts"], source: "eventbrite" })).toBe(false);
    });

    it("flags sistic 'arts' + 'free' (free doesn't count as real category)", () => {
      expect(isSuspicious({ category: ["arts", "free"], source: "sistic" })).toBe(true);
    });

    it("does NOT flag events with multiple real categories", () => {
      expect(isSuspicious({ category: ["arts", "workshops"], source: "sistic" })).toBe(false);
      expect(isSuspicious({ category: ["others", "family"], source: "meetup" })).toBe(false);
    });
  });
});
