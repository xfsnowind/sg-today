import { describe, it, expect } from "vitest";
import { getScraperSchedules, type ScraperSchedule } from "@/lib/scraper-schedule";

describe("getScraperSchedules", () => {
  const schedules = getScraperSchedules();

  // 2026-08-15: the fast (02:00) / slow (04:00) split was merged into one
  // `scrape` group at 04:00 SGT. The same commit fixed a pre-existing drift —
  // luma / heritage-museum / heritage-fest were scraped by the orchestrator but
  // missing from this list, so /admin/scrapers reported 14 of 17 sources.
  it("returns all 17 active scrapers", () => {
    const active = schedules.filter((s) => s.enabled);
    expect(active).toHaveLength(17);
  });

  it("runs every active scraper in one group daily at 04:00 SGT", () => {
    const active = schedules.filter((s) => s.group === "scrape" && s.enabled);
    expect(active.map((s) => s.source).sort()).toEqual([
      "activesg",
      "esplanade",
      "eventbrite",
      "gbtb",
      "heritage-fest",
      "heritage-museum",
      "luma",
      "mandai",
      "meetup",
      "natgallery",
      "nlb",
      "nparks",
      "onepa",
      "sentosa",
      "sistic",
      "sportshub",
      "visitsg",
    ]);
    for (const s of active) {
      expect(s.cron).toBe("0 4 * * *");
      expect(s.timezone).toBe("Asia/Singapore");
      expect(s.frequency).toMatch(/daily at 04:00/i);
    }
  });

  // The old "fast"/"slow" labels had inverted against reality (the 4-source
  // fast group measured 5-7 min vs the 13-source slow group's 2-3.5 min).
  // Assert they are gone so a partial revert can't reintroduce them.
  it("no longer exposes fast/slow groups", () => {
    expect(schedules.some((s) => s.group === ("fast" as string))).toBe(false);
    expect(schedules.some((s) => s.group === ("slow" as string))).toBe(false);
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
