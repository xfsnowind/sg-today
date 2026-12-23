/**
 * Step 0 (DB keyword) matching semantics — word boundaries + whitespace parity.
 *
 * A Step 0 hit sets `dbMatched = true` and skips the hardcoded block ENTIRELY,
 * so a keyword firing inside an unrelated word doesn't just add a stray tag — it
 * REPLACES a classification the hardcoded rules would have got right. Boundaries
 * apply only at ASCII-alphanumeric keyword edges (see the CJK / non-alnum cases).
 */
import { describe, it, expect } from "vitest";
import { categorizeEvent } from "../../src/lib/category/categorize.js";

const rule = (
  over: Partial<
    Parameters<typeof categorizeEvent>[6] extends (infer R)[] | undefined ? R : never
  > = {},
) => ({
  keyword: "chit",
  category: "food",
  source: null,
  match_scope: "both" as const,
  priority: 5,
  ...over,
});

describe("Step 0 DB keyword matching — word boundaries", () => {
  it("does not fire a short keyword inside a longer word", () => {
    // Under substring matching "reading" matched "Proofreading", and because
    // Step 0 short-circuits it replaced the hardcoded answer.
    const cats = categorizeEvent("Proofreading Workshop", null, false, "onepa", 0, 0, [
      rule({ keyword: "reading", category: "family" }),
    ]);
    expect(cats).not.toContain("family");
    // Hardcoded must have driven the result instead.
    expect(cats).toContain("workshops");
  });

  it("still fires when the keyword is a whole word", () => {
    const cats = categorizeEvent("Tuesday Reading at Clementi", null, false, "onepa", 0, 0, [
      rule({ keyword: "reading", category: "family" }),
    ]);
    expect(cats).toContain("family");
  });

  it("fires across a hyphen — a hyphen is a word boundary", () => {
    const cats = categorizeEvent("Zone 7 chit-chat and chill session", null, false, "onepa", 0, 0, [
      rule({ keyword: "chit" }),
    ]);
    expect(cats).toContain("food");
  });

  it("does not fire when the keyword is glued into another word", () => {
    const cats = categorizeEvent("Chitchat Marathon", null, false, "onepa", 0, 0, [
      rule({ keyword: "chit" }),
    ]);
    expect(cats).not.toContain("food");
  });

  it("matches a multi-word keyword at a word boundary", () => {
    const cats = categorizeEvent("HGRC Morning exercise 9 July", null, false, "onepa", 0, 0, [
      rule({ keyword: "morning exercise", category: "sports" }),
    ]);
    expect(cats).toContain("sports");
  });

  it("keeps substring behaviour for CJK keywords, which have no word boundaries", () => {
    // CJK has no word boundaries: an ASCII \b-style guard would make this
    // keyword unmatchable inside a longer Chinese title.
    const cats = categorizeEvent("今天陪你看报纸吧", null, false, "nlb", 0, 0, [
      rule({ keyword: "陪你看报纸", category: "workshops" }),
    ]);
    expect(cats).toContain("workshops");
  });

  it("keeps substring behaviour when the keyword edge is not alphanumeric", () => {
    // "[limbang" starts with '[' — no boundary can apply on that side.
    const cats = categorizeEvent(
      "[Limbang - CSN] North West FitnessX Club",
      null,
      false,
      "onepa",
      0,
      0,
      [rule({ keyword: "[limbang", category: "family" })],
    );
    expect(cats).toContain("family");
  });
});

describe("Step 0 DB keyword matching — whitespace parity with the anchor", () => {
  it("matches its own title when the title has a double space", () => {
    // extractCategoryKeyword collapses "\s+" -> " " when building the anchor, so
    // the haystack must be collapsed identically or the anchor cannot match the
    // very event it was learned from — silently breaking the issue #5/#7 guarantee.
    const cats = categorizeEvent("AHG Taijiquan  220626", null, false, "onepa", 0, 0, [
      rule({ keyword: "ahg taijiquan 220626", category: "sports" }),
    ]);
    expect(cats).toContain("sports");
  });

  it("matches its own title across a newline / tab run", () => {
    const cats = categorizeEvent(
      "CV RN Recreational Sessions\n\tJune 26  SY",
      null,
      false,
      "onepa",
      0,
      0,
      [rule({ keyword: "cv rn recreational sessions june 26 sy", category: "sports" })],
    );
    expect(cats).toContain("sports");
  });

  it("normalizes the description side too, since match_scope defaults to both", () => {
    const cats = categorizeEvent(
      "Some Unrelated Title",
      "details:  durian   party  this weekend",
      false,
      "onepa",
      0,
      0,
      [rule({ keyword: "durian party", category: "food" })],
    );
    expect(cats).toContain("food");
  });
});
