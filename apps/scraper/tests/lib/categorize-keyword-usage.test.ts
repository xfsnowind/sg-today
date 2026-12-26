/**
 * Step 0 must report WHICH learned keywords fired, so `last_used_at` can be
 * written back.
 *
 * Why (measured 2026-08-11): `category_keywords.last_used_at` has existed since
 * migration 20260503000000 and `/admin/category-keywords` renders "last used …"
 * from it, but a repo-wide grep found NO writer — all 1,506 production rows are
 * null and that line has never once displayed. Without it there is no evidence
 * of which anchors ever fire, and "never fired in N scrapes" is the only sound
 * basis for retiring a rule: 73.2% of anchors currently match exactly one event,
 * but a title-match snapshot cannot distinguish a dead one-off from a series
 * that happens to have one edition listed today.
 *
 * `categorizeEvent` is a PURE function (its doc comment says so — the rule shape
 * is re-declared inline specifically to avoid a supabase dependency), so it must
 * not do the write itself. It returns them as `fired`, and the caller
 * (`upsert.ts`) persists in one batch.
 */
import { describe, it, expect } from "vitest";
import { categorizeEvent, type CategoryKeywordRule } from "../../src/lib/category/categorize.js";

function rule(over: Partial<CategoryKeywordRule> = {}): CategoryKeywordRule {
  return {
    keyword: "morning exercise",
    category: "sports",
    source: "onepa",
    match_scope: "both",
    priority: 5,
    ...over,
  };
}

describe("categorizeEvent keyword-usage reporting", () => {
  it("reports the keyword that fired", () => {
    const { categories, fired } = categorizeEvent({
      title: "20260811 Morning Exercise at Rainbow Ville",
      isFree: false,
      source: "onepa",
      learnedRules: [rule()],
    });

    expect(categories).toContain("sports");
    expect(fired).toEqual(["morning exercise"]);
  });

  it("reports every keyword that fired, not just the first", () => {
    const { fired } = categorizeEvent({
      title: "Kids Craft Workshop",
      isFree: false,
      source: "nlb",
      learnedRules: [
        rule({ keyword: "kids craft", category: "family", source: "nlb" }),
        rule({ keyword: "workshop", category: "workshops", source: "nlb" }),
      ],
    });

    expect([...fired].sort()).toEqual(["kids craft", "workshop"]);
  });

  it("reports a keyword once when it has a rule for each of two categories", () => {
    const { categories, fired } = categorizeEvent({
      title: "Morning Exercise",
      isFree: false,
      source: "onepa",
      learnedRules: [rule(), rule({ category: "family" })],
    });

    expect(categories).toEqual(["sports", "family"]);
    expect(fired).toEqual(["morning exercise"]);
  });

  it("does NOT report a rule that was skipped for a source mismatch", () => {
    const { fired } = categorizeEvent({
      title: "Morning Exercise",
      isFree: false,
      source: "nlb",
      learnedRules: [rule()],
    });
    expect(fired).toEqual([]);
  });

  it("does NOT report a rule whose keyword is absent from the haystack", () => {
    const { fired } = categorizeEvent({
      title: "Durian Party",
      isFree: false,
      source: "onepa",
      learnedRules: [rule()],
    });
    expect(fired).toEqual([]);
  });

  it("reports the STORED keyword casing, not the lowercased match form", () => {
    // The write-back keys on `keyword`, so a case-folded value would fail to
    // match the row it came from.
    const { fired } = categorizeEvent({
      title: "Coldplay World Tour 2026",
      isFree: false,
      source: "sistic",
      learnedRules: [rule({ keyword: "Coldplay World Tour", category: "music", source: "sistic" })],
    });
    expect(fired).toEqual(["Coldplay World Tour"]);
  });

  it("reports nothing when no learned rules are given", () => {
    const { fired } = categorizeEvent({
      title: "Morning Exercise",
      isFree: false,
      source: "onepa",
    });
    expect(fired).toEqual([]);
  });
});
