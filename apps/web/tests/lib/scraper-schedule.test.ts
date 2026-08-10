import { describe, it, expect } from "vitest";
import { getScraperSchedules, type ScraperSchedule } from "@/lib/scraper-schedule";

describe("getScraperSchedules", () => {
  const schedules = getScraperSchedules();

  it("returns the 14 active scrapers (3 fast + 11 slow)", () => {
    const active = schedules.filter((s) => s.enabled);
    expect(active).toHaveLength(14);
  });

  it("includes the 3 fast scrapers running daily at 02:00 SGT", () => {
    const fast = schedules.filter((s) => s.group === "fast" && s.enabled);
    expect(fast.map((s) => s.source).sort()).toEqual(["eventbrite", "onepa", "sistic"]);
    for (const s of fast) {
      expect(s.cron).toBe("0 2 * * *");
      expect(s.timezone).toBe("Asia/Singapore");
      expect(s.frequency).toMatch(/daily at 02:00/i);
    }
  });

  it("includes the 11 slow scrapers running daily at 04:00 SGT", () => {
    const slow = schedules.filter((s) => s.group === "slow" && s.enabled);
    expect(slow.map((s) => s.source).sort()).toEqual([
      "activesg",
      "esplanade",
      "gbtb",
      "mandai",
      "meetup",
      "natgallery",
      "nlb",
      "nparks",
      "sentosa",
      "sportshub",
      "visitsg",
    ]);
    for (const s of slow) {
      expect(s.cron).toBe("0 4 * * *");
      expect(s.frequency).toMatch(/daily at 04:00/i);
    }
  });

  it("marks reddit as disabled with a reason", () => {
    const reddit = schedules.find((s) => s.source === "reddit");
    expect(reddit).toBeDefined();
    expect(reddit?.enabled).toBe(false);
    expect(reddit?.disabledReason).toMatch(/low content quality/i);
  });

  it("each schedule has a human-readable label distinct from the source key", () => {
    for (const s of schedules) {
      const entry = s as ScraperSchedule;
      expect(entry.label.length).toBeGreaterThan(0);
    }
    const labels = schedules.map((s) => s.label);
    expect(new Set(labels).size).toBe(labels.length);
  });
});
