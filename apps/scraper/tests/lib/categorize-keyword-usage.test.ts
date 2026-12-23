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
 * not do the write itself. It reports via an optional collector and the caller
 * (`upsert.ts`, the only call site that passes dbKeywords) persists in one batch.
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
    const fired = new Set<string>();
    const cats = categorizeEvent(
      "20260811 Morning Exercise at Rainbow Ville",
      null,
      false,
      "onepa",
      null,
      null,
      [rule()],
      fired,
    );

    expect(cats).toContain("sports");
    expect([...fired]).toEqual(["morning exercise"]);
  });

  it("reports every keyword that fired, not just the first", () => {
    const fired = new Set<string>();
    categorizeEvent(
      "Kids Craft Workshop",
      null,
      false,
      "nlb",
      null,
      null,
      [
        rule({ keyword: "kids craft", category: "family", source: "nlb" }),
        rule({ keyword: "workshop", category: "workshops", source: "nlb" }),
      ],
      fired,
    );

    expect([...fired].sort()).toEqual(["kids craft", "workshop"]);
  });

  it("does NOT report a rule that was skipped for a source mismatch", () => {
    const fired = new Set<string>();
    categorizeEvent("Morning Exercise", null, false, "nlb", null, null, [rule()], fired);
    expect(fired.size).toBe(0);
  });

  it("does NOT report a rule whose keyword is absent from the haystack", () => {
    const fired = new Set<string>();
    categorizeEvent("Durian Party", null, false, "onepa", null, null, [rule()], fired);
    expect(fired.size).toBe(0);
  });

  it("reports the STORED keyword casing, not the lowercased match form", () => {
    // The write-back keys on `keyword`, so a case-folded value would fail to
    // match the row it came from.
    const fired = new Set<string>();
    categorizeEvent(
      "Coldplay World Tour 2026",
      null,
      false,
      "sistic",
      null,
      null,
      [rule({ keyword: "Coldplay World Tour", category: "music", source: "sistic" })],
      fired,
    );
    expect([...fired]).toEqual(["Coldplay World Tour"]);
  });

  it("works with the collector omitted — the 19 other call sites pass no dbKeywords", () => {
    expect(() => categorizeEvent("Morning Exercise", null, false, "onepa")).not.toThrow();
  });
});
