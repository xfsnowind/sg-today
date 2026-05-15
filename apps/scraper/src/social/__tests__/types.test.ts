import { describe, it, expect } from "vitest";
import { THEMES, BATCH_THEMES, PLATFORM_DIMENSIONS, BRAND_ORANGE } from "../types.js";

describe("social types", () => {
  it("has all 5 themes defined", () => {
    expect(Object.keys(THEMES)).toHaveLength(5);
    expect(THEMES["weekend-free"].dateFilter).toBe("weekend");
    // weekend-free no longer hard-filters by category — `free` is a SOFT
    // signal via valueBias only. See docs/marketing/strategy/overview.md
    // "Free is a soft signal, never a hard filter".
    expect(THEMES["weekend-free"].categoryFilter).toBe("all");
    expect(THEMES["weekend-free"].valueBias).toBe("free");
  });

  it("batch themes match defined themes", () => {
    for (const key of BATCH_THEMES) {
      expect(THEMES[key]).toBeDefined();
    }
  });

  it("platform dimensions are correct", () => {
    expect(PLATFORM_DIMENSIONS.rednote).toEqual({ width: 1080, height: 1440 });
    expect(PLATFORM_DIMENSIONS.instagram).toEqual({ width: 1080, height: 1350 });
  });

  it("brand color is defined", () => {
    expect(BRAND_ORANGE).toBe("#FF6B35");
  });
});
