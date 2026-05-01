import { describe, it, expect } from "vitest";
import { _dateKeyForStartForTest, _categoryKeyForTest } from "@/app/sitemap";

// #86 — sitemap.ts now buckets each event into a {date}/{category} cell so
// the sitemap can carry per-cell `lastModified` instead of one global
// timestamp. The bucketing helpers are internal but exposed via _*ForTest
// re-exports so we can lock in the SGT day boundaries and category fallback
// without re-running a full Supabase round-trip.

const NOW = new Date("2026-04-15T06:00:00Z"); // Wed 14:00 SGT (2026-04-15 SGT)

describe("dateKeyForStart (sitemap per-cell bucketing)", () => {
  it("buckets the same SGT day into 'today'", () => {
    expect(_dateKeyForStartForTest(new Date("2026-04-15T08:00:00+08:00"), NOW)).toBe("today");
  });

  it("buckets the next SGT day into 'tomorrow'", () => {
    expect(_dateKeyForStartForTest(new Date("2026-04-16T10:00:00+08:00"), NOW)).toBe("tomorrow");
  });

  it("buckets a Saturday afternoon into 'weekend'", () => {
    expect(_dateKeyForStartForTest(new Date("2026-04-18T14:00:00+08:00"), NOW)).toBe("weekend");
  });

  it("buckets a Friday in the same week into 'week'", () => {
    expect(_dateKeyForStartForTest(new Date("2026-04-17T10:00:00+08:00"), NOW)).toBe("week");
  });

  it("buckets day 8 into 'next-week'", () => {
    expect(_dateKeyForStartForTest(new Date("2026-04-23T10:00:00+08:00"), NOW)).toBe("next-week");
  });

  it("returns null for events outside the rolling window (>14d ahead)", () => {
    expect(_dateKeyForStartForTest(new Date("2026-06-01T10:00:00+08:00"), NOW)).toBeNull();
  });
});

describe("categoryKey (sitemap per-cell bucketing)", () => {
  it("returns 'others' for null/empty categories", () => {
    expect(_categoryKeyForTest(null)).toBe("others");
    expect(_categoryKeyForTest([])).toBe("others");
  });

  it("returns the first matching primary category", () => {
    expect(_categoryKeyForTest(["music", "arts"])).toBe("music");
    expect(_categoryKeyForTest(["family", "workshops"])).toBe("family");
  });

  it("returns 'others' when no category in the list is a known primary", () => {
    expect(_categoryKeyForTest(["unknown-tag"])).toBe("others");
  });
});
