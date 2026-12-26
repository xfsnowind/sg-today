import { beforeEach, describe, expect, it } from "vitest";
import {
  drainAutoFix,
  getAutoFixSnapshot,
  recordCategoryFix,
  recordDateAutoResolved,
  recordDateNeedsReview,
  recordPriceFix,
  recordTotalProcessed,
  resetAutoFixBuffer,
} from "../../src/lib/autofix/autofix-buffer.js";

describe("autofix-buffer", () => {
  beforeEach(() => {
    resetAutoFixBuffer();
  });

  it("starts empty", () => {
    const s = getAutoFixSnapshot();
    expect(s.totalProcessed).toBe(0);
    expect(s.date.autoResolved).toEqual([]);
    expect(s.date.needsReview).toEqual([]);
    expect(s.date.rulesSaved).toBe(0);
    expect(s.category.fixed).toEqual([]);
    expect(s.category.rulesSaved).toBe(0);
    expect(s.price.fixed).toEqual([]);
    expect(s.price.rulesSaved).toBe(0);
  });

  it("recordTotalProcessed accumulates across calls", () => {
    recordTotalProcessed(132);
    recordTotalProcessed(45);
    expect(getAutoFixSnapshot().totalProcessed).toBe(177);
  });

  it("recordDateAutoResolved appends and counts rulesSaved=true", () => {
    recordDateAutoResolved({
      title: "Workshop A",
      source: "sistic",
      time: "2026-05-04T14:00:00+08:00",
      ruleSaved: true,
    });
    recordDateAutoResolved({
      title: "Workshop B",
      source: "sistic",
      time: "2026-05-05T14:00:00+08:00",
      ruleSaved: false,
    });
    const s = getAutoFixSnapshot();
    expect(s.date.autoResolved).toHaveLength(2);
    expect(s.date.rulesSaved).toBe(1);
  });

  it("recordDateNeedsReview appends without touching rulesSaved", () => {
    recordDateNeedsReview({
      title: "Ambiguous Show",
      source: "gbtb",
      rawText: "Sat, 2 May",
      confidence: 60,
    });
    const s = getAutoFixSnapshot();
    expect(s.date.needsReview).toHaveLength(1);
    expect(s.date.rulesSaved).toBe(0);
  });

  it("recordCategoryFix counts rulesSaved when ruleSaved=true (default not counted)", () => {
    recordCategoryFix({
      title: "Comedy Show",
      source: "eventbrite",
      oldCategory: ["others"],
      newCategory: ["arts"],
      ruleSaved: true,
    });
    recordCategoryFix({
      title: "Volleyball Clinic",
      source: "meetup",
      oldCategory: ["others"],
      newCategory: ["sports"],
      // ruleSaved omitted
    });
    const s = getAutoFixSnapshot();
    expect(s.category.fixed).toHaveLength(2);
    expect(s.category.rulesSaved).toBe(1);
  });

  it("recordPriceFix counts rulesSaved when ruleSaved=true", () => {
    recordPriceFix({
      title: "Tickets from S$25",
      source: "visitsg",
      oldPrice: { min: null, max: null, isFree: false },
      newPrice: { min: 25, max: 25, currency: "SGD" },
      ruleSaved: true,
    });
    const s = getAutoFixSnapshot();
    expect(s.price.fixed).toHaveLength(1);
    expect(s.price.rulesSaved).toBe(1);
  });

  it("getAutoFixSnapshot returns a deep clone (caller cannot mutate buffer)", () => {
    recordDateAutoResolved({
      title: "Foo",
      source: "sistic",
      time: "2026-05-04T14:00:00+08:00",
      ruleSaved: true,
    });
    const s = getAutoFixSnapshot();
    s.date.autoResolved.push({
      title: "Mutation",
      source: "x",
      time: "x",
      ruleSaved: false,
    });
    s.date.rulesSaved = 999;
    const fresh = getAutoFixSnapshot();
    expect(fresh.date.autoResolved).toHaveLength(1);
    expect(fresh.date.rulesSaved).toBe(1);
  });

  it("resetAutoFixBuffer clears all state", () => {
    recordTotalProcessed(50);
    recordDateAutoResolved({
      title: "A",
      source: "s",
      time: "t",
      ruleSaved: true,
    });
    recordCategoryFix({
      title: "B",
      source: "s",
      oldCategory: [],
      newCategory: [],
      ruleSaved: true,
    });
    recordPriceFix({
      title: "C",
      source: "s",
      oldPrice: { min: null, max: null, isFree: false },
      newPrice: { min: 10, max: 10, currency: "SGD" },
      ruleSaved: true,
    });
    resetAutoFixBuffer();
    const s = getAutoFixSnapshot();
    expect(s.totalProcessed).toBe(0);
    expect(s.date.autoResolved).toEqual([]);
    expect(s.date.rulesSaved).toBe(0);
    expect(s.category.fixed).toEqual([]);
    expect(s.category.rulesSaved).toBe(0);
    expect(s.price.fixed).toEqual([]);
    expect(s.price.rulesSaved).toBe(0);
  });

  it("drainAutoFix returns snapshot then resets atomically", () => {
    recordTotalProcessed(7);
    recordDateAutoResolved({
      title: "X",
      source: "s",
      time: "t",
      ruleSaved: true,
    });
    const drained = drainAutoFix();
    expect(drained.totalProcessed).toBe(7);
    expect(drained.date.autoResolved).toHaveLength(1);
    expect(drained.date.rulesSaved).toBe(1);
    // Buffer is now empty
    const after = getAutoFixSnapshot();
    expect(after.totalProcessed).toBe(0);
    expect(after.date.autoResolved).toEqual([]);
    expect(after.date.rulesSaved).toBe(0);
  });
});
