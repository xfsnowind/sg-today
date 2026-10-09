import { describe, it, expect } from "vitest";
import { isAdultOnly } from "../../src/social/family.js";

// 2026-10-09 batch: an NLB improv workshop reached the family post although
// its description said "suitable for participants ... 17 years and above". The
// family theme is selected by category alone, so nothing read the age line.
describe("isAdultOnly — family theme hard drop", () => {
  it("drops an explicit adult age floor", () => {
    for (const description of [
      "Note: This workshop is suitable for participants interested in dance or theatre and 17 years and above.",
      "Open to participants aged 18 & above.",
      "For adults only. Light refreshments provided.",
      "Ages 16+ welcome, no experience needed.",
      "Participants must be 21 years old and above.",
    ]) {
      expect(isAdultOnly({ title: "Workshop", description }), description).toBe(true);
    }
  });

  it("keeps child and all-ages events", () => {
    for (const description of [
      "Storytime for children 4 years and above, accompanied by an adult.",
      "Suitable for ages 7 and above.",
      "Parents and adults must accompany children at all times.",
      "Kids aged 5-12. Adult supervision required.",
      "Recommended for 13 years and above.",
    ]) {
      expect(isAdultOnly({ title: "Storytime", description }), description).toBe(false);
    }
  });

  it("reads the title too", () => {
    expect(isAdultOnly({ title: "Wine Tasting (18+)", description: "" })).toBe(true);
  });
});
