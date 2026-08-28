import { describe, it, expect } from "vitest";
import { THEMES, BATCH_THEMES, PLATFORM_DIMENSIONS, BRAND_ORANGE, eventFloor } from "../types.js";

describe("social types", () => {
  it("has all 7 themes defined", () => {
    expect(Object.keys(THEMES)).toHaveLength(7);
    expect(THEMES["weekend-essentials"].dateFilter).toBe("weekend");
    // weekend-essentials does not hard-filter by category — `free` is a SOFT
    // signal applied via valueBias only. See docs/marketing/strategy/overview.md
    // → "Free is a soft signal".
    expect(THEMES["weekend-essentials"].categoryFilter).toBe("all");
    expect(THEMES["weekend-essentials"].valueBias).toBe("free");
  });

  it("batch themes match defined themes", () => {
    for (const key of BATCH_THEMES) {
      expect(THEMES[key]).toBeDefined();
    }
  });

  // `tech` publishes Tue and `live-music` publishes Thu in the weekly cadence.
  // Both are category-filtered, so their pools are far narrower than the
  // "all"-category themes — see eventFloor for why tech carries its own floor.
  it("tech theme filters to the tech category over the release week", () => {
    expect(THEMES.tech.categoryFilter).toBe("tech");
    expect(THEMES.tech.dateFilter).toBe("week");
  });

  it("live-music theme filters to the music category", () => {
    expect(THEMES["live-music"].categoryFilter).toBe("music");
    // Thu publish, so the window must reach the weekend it is selling.
    expect(THEMES["live-music"].dateFilter).toBe("weekend-lookahead");
    // Concerts are the draw; paid marquee shows should outrank generic free gigs.
    expect(THEMES["live-music"].valueBias).toBe("value");
  });

  it("keeps both new themes in the batch cadence", () => {
    expect(BATCH_THEMES).toContain("tech");
    expect(BATCH_THEMES).toContain("live-music");
  });

  // The 12/9 floor assumes an "all"-category pool. Measured tech pools ran
  // 14 usable events in the nearest week but only 5 in each of the two after,
  // so a uniform 12 would force either padding or a short post.
  it("tech carries a lower event floor than the all-category themes", () => {
    expect(eventFloor("tech", "rednote")).toBe(6);
    expect(eventFloor("tech", "instagram")).toBe(6);
  });

  it("every other theme keeps the 12 / 9 floor", () => {
    for (const t of BATCH_THEMES.filter((k) => k !== "tech")) {
      expect(eventFloor(t, "rednote")).toBe(12);
      expect(eventFloor(t, "instagram")).toBe(9);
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
