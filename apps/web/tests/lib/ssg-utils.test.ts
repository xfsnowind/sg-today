import { describe, it, expect } from "vitest";
import { generateRelatedLinks } from "@/lib/ssg-utils";

describe("generateRelatedLinks", () => {
  it("returns same-date other-category links for date+category page", () => {
    const { sameDateLinks } = generateRelatedLinks("today", "music");
    expect(sameDateLinks.length).toBeGreaterThan(0);
    // Should contain other categories but not music
    const labels = sameDateLinks.map((l) => l.label);
    expect(labels).not.toContain("Music & Nightlife");
    expect(labels).toContain("Arts & Culture");
    expect(labels).toContain("Food & Drink");
  });

  it("returns same-category other-date links for date+category page", () => {
    const { sameCategoryLinks } = generateRelatedLinks("today", "music");
    expect(sameCategoryLinks.length).toBeGreaterThan(0);
    // Should contain other dates but not today
    const labels = sameCategoryLinks.map((l) => l.label);
    expect(labels).not.toContain("Today");
    expect(labels).toContain("Tomorrow");
    expect(labels).toContain("This Weekend");
  });

  it("excludes current page from results", () => {
    const { sameDateLinks, sameCategoryLinks } = generateRelatedLinks("weekend", "sports");
    // No link should point to /events/weekend/sports
    const allHrefs = [...sameDateLinks, ...sameCategoryLinks].map((l) => l.href);
    expect(allHrefs).not.toContain("/events/weekend/sports");
  });

  it("generates correct href paths (/events/weekend/music)", () => {
    const { sameDateLinks } = generateRelatedLinks("weekend", "food");
    const musicLink = sameDateLinks.find((l) => l.label === "Music & Nightlife");
    expect(musicLink).toBeDefined();
    expect(musicLink!.href).toBe("/events/weekend/music");
  });

  it("uses human-readable labels (Music & Nightlife, This Weekend)", () => {
    const { sameDateLinks, sameCategoryLinks } = generateRelatedLinks("today", "music");
    const artLink = sameDateLinks.find((l) => l.href === "/events/today/arts");
    expect(artLink).toBeDefined();
    expect(artLink!.label).toBe("Arts & Culture");

    const weekendLink = sameCategoryLinks.find((l) => l.href === "/events/weekend/music");
    expect(weekendLink).toBeDefined();
    expect(weekendLink!.label).toBe("This Weekend");
  });

  it("returns only date links for date-only page (no category)", () => {
    const { sameDateLinks, sameCategoryLinks } = generateRelatedLinks("today");
    // No category means sameDateLinks is empty (no category cross-links to show)
    expect(sameDateLinks).toHaveLength(0);
    // sameCategoryLinks should have other dates
    expect(sameCategoryLinks.length).toBeGreaterThan(0);
    const labels = sameCategoryLinks.map((l) => l.label);
    expect(labels).not.toContain("Today");
    expect(labels).toContain("Tomorrow");
  });

  it("each link has href and label properties", () => {
    const { sameDateLinks, sameCategoryLinks } = generateRelatedLinks("today", "music");
    for (const link of [...sameDateLinks, ...sameCategoryLinks]) {
      expect(link).toHaveProperty("href");
      expect(link).toHaveProperty("label");
      expect(typeof link.href).toBe("string");
      expect(typeof link.label).toBe("string");
      expect(link.href.startsWith("/events/")).toBe(true);
    }
  });
});
