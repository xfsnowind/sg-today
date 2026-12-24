import { describe, it, expect } from "vitest";
import {
  THEMES,
  BATCH_THEMES,
  PLATFORM_DIMENSIONS,
  BRAND_ORANGE,
  eventFloor,
  eventTarget,
} from "../../src/social/types.js";

describe("social types", () => {
  it("has all 8 themes defined", () => {
    expect(Object.keys(THEMES)).toHaveLength(8);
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
    // 🚨 CHANGED from `weekend-lookahead` — a deliberate spec change, not a
    // test loosened to go green.
    //
    // The old premise ("Thu publish, so the window must reach the weekend it
    // is selling") is still accurate about the DAY — phase-a.ts:26 puts
    // live-music at Monday+3 = Thursday. What it got wrong is the POOL: a
    // Thursday `[release, next Monday)` window is 4 days, and it can only ever
    // hold shows PLAYING in those 4 days. All 22 of the Sports Hub's future
    // music events play between October and next April, so the arena
    // headliners this theme exists to feature were structurally unreachable.
    //
    // `next-week` gives a stable 7 days, and `liveMusicWindowPool` adds the second
    // door for events whose TICKETS are the news regardless of play date.
    expect(THEMES["live-music"].dateFilter).toBe("next-week");
    // Concerts are the draw; paid marquee shows should outrank generic free gigs.
    expect(THEMES["live-music"].valueBias).toBe("value");
  });

  it("keeps both new themes in the batch cadence", () => {
    expect(BATCH_THEMES).toContain("tech");
    expect(BATCH_THEMES).toContain("live-music");
  });

  // `friday-night` (Fri 08:00) sells that evening across every category; the
  // window is the release day's 17:00 to midnight — see computeDateWindow.
  it("friday-night is an all-category theme over the release evening", () => {
    expect(THEMES["friday-night"].dateFilter).toBe("tonight");
    expect(THEMES["friday-night"].categoryFilter).toBe("all");
    expect(THEMES["friday-night"].valueBias).toBe("balanced");
  });

  // Same publish date as weekend-essentials, earlier slot. BATCH_THEMES is the
  // feed order Phase A's cover de-collision walks (each cover avoids the one
  // just before it), so the Friday pair must sit in publish-time order.
  it("runs friday-night immediately before weekend-essentials", () => {
    const i = BATCH_THEMES.indexOf("friday-night");
    expect(i).toBeGreaterThanOrEqual(0);
    expect(BATCH_THEMES[i + 1]).toBe("weekend-essentials");
  });

  // The 12/9 floor assumes an "all"-category pool. Measured tech pools ran
  // 14 usable events in the nearest week but only 5 in each of the two after,
  // so a uniform 12 would force either padding or a short post.
  it("tech carries a lower event floor than the all-category themes", () => {
    expect(eventFloor("tech", "rednote")).toBe(6);
    expect(eventFloor("tech", "instagram")).toBe(6);
  });

  // One evening is a far thinner pool than a weekend: measured for Fri
  // 2026-10-16 a week out, 25 events start after 17:00, 22 survive the
  // availability check, and picks 13-17 were "Individual Consultations" and a
  // palliative-care talk. 12 / 10 stops above that tail; 8 / 6 is the floor.
  it("friday-night carries its own floor and target", () => {
    expect(eventFloor("friday-night", "rednote")).toBe(8);
    expect(eventFloor("friday-night", "instagram")).toBe(6);
    expect(eventTarget("friday-night", "rednote")).toBe(12);
    expect(eventTarget("friday-night", "instagram")).toBe(10);
  });

  it("every other theme keeps the 12 / 9 floor", () => {
    for (const t of BATCH_THEMES.filter((k) => k !== "tech" && k !== "friday-night")) {
      expect(eventFloor(t, "rednote")).toBe(12);
      expect(eventFloor(t, "instagram")).toBe(9);
    }
  });

  // Target is what Phase A aims for; floor is only what the lint fails below.
  // 17 / 14 EVENTS = 18 / 15 IMAGES once the cover is counted, and 18 is
  // Xiaohongshu's hard per-note image cap — an 18th event slide would make a
  // 19th image that the composer rejects.
  it("targets 17 rednote / 14 instagram events for the all-category themes", () => {
    for (const t of BATCH_THEMES.filter((k) => k !== "tech" && k !== "friday-night")) {
      expect(eventTarget(t, "rednote")).toBe(17);
      expect(eventTarget(t, "instagram")).toBe(14);
    }
  });

  // tech deliberately does NOT expand: its category pool runs ~5 usable events
  // most weeks, so a higher target would only backfill generic workshop filler
  // — the exact outcome the lower floor exists to avoid.
  it("leaves tech at 6 for both target and floor", () => {
    expect(eventTarget("tech", "rednote")).toBe(6);
    expect(eventTarget("tech", "instagram")).toBe(6);
    expect(eventTarget("tech", "rednote")).toBe(eventFloor("tech", "rednote"));
  });

  it("never targets below the floor for any theme or platform", () => {
    for (const t of BATCH_THEMES) {
      for (const p of ["rednote", "instagram"] as const) {
        expect(eventTarget(t, p)).toBeGreaterThanOrEqual(eventFloor(t, p));
      }
    }
  });

  // Guard the platform cap directly: cover + targeted events must stay ≤ 18 on
  // rednote. If someone raises the target, this fails before a run does.
  it("keeps rednote at or under Xiaohongshu's 18-image cap including the cover", () => {
    for (const t of BATCH_THEMES) {
      expect(1 + eventTarget(t, "rednote")).toBeLessThanOrEqual(18);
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
