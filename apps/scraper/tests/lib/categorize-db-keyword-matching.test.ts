/**
 * Step 0 (DB keyword) matching semantics — word boundaries + whitespace parity.
 *
 * A Step 0 hit sets `dbMatched = true` and skips the hardcoded block ENTIRELY,
 * so a keyword firing inside an unrelated word doesn't just add a stray tag — it
 * REPLACES a classification the hardcoded rules would have got right. Boundaries
 * apply only at ASCII-alphanumeric keyword edges (see the CJK / non-alnum cases).
 */
import { describe, it, expect } from "vitest";
import { categorizeEvent, type CategoryKeywordRule } from "../../src/lib/category/categorize.js";

const rule = (over: Partial<CategoryKeywordRule> = {}): CategoryKeywordRule => ({
  keyword: "chit",
  category: "food",
  source: null,
  match_scope: "both",
  priority: 5,
  ...over,
});

describe("Step 0 DB keyword matching — word boundaries", () => {
  it("does not fire a short keyword inside a longer word", () => {
    // Under substring matching "reading" matched "Proofreading", and because
    // Step 0 short-circuits it replaced the hardcoded answer.
    const cats = categorizeEvent({
      title: "Proofreading Workshop",
      isFree: false,
      source: "onepa",
      priceMin: 0,
      priceMax: 0,
      learnedRules: [rule({ keyword: "reading", category: "family" })],
    }).categories;
    expect(cats).not.toContain("family");
    // Hardcoded must have driven the result instead.
    expect(cats).toContain("workshops");
  });

  it("still fires when the keyword is a whole word", () => {
    const cats = categorizeEvent({
      title: "Tuesday Reading at Clementi",
      isFree: false,
      source: "onepa",
      priceMin: 0,
      priceMax: 0,
      learnedRules: [rule({ keyword: "reading", category: "family" })],
    }).categories;
    expect(cats).toContain("family");
  });

  it("fires across a hyphen — a hyphen is a word boundary", () => {
    const cats = categorizeEvent({
      title: "Zone 7 chit-chat and chill session",
      isFree: false,
      source: "onepa",
      priceMin: 0,
      priceMax: 0,
      learnedRules: [rule({ keyword: "chit" })],
    }).categories;
    expect(cats).toContain("food");
  });

  it("does not fire when the keyword is glued into another word", () => {
    const cats = categorizeEvent({
      title: "Chitchat Marathon",
      isFree: false,
      source: "onepa",
      priceMin: 0,
      priceMax: 0,
      learnedRules: [rule({ keyword: "chit" })],
    }).categories;
    expect(cats).not.toContain("food");
  });

  it("matches a multi-word keyword at a word boundary", () => {
    const cats = categorizeEvent({
      title: "HGRC Morning exercise 9 July",
      isFree: false,
      source: "onepa",
      priceMin: 0,
      priceMax: 0,
      learnedRules: [rule({ keyword: "morning exercise", category: "sports" })],
    }).categories;
    expect(cats).toContain("sports");
  });

  it("keeps substring behaviour for CJK keywords, which have no word boundaries", () => {
    // CJK has no word boundaries: an ASCII \b-style guard would make this
    // keyword unmatchable inside a longer Chinese title.
    const cats = categorizeEvent({
      title: "今天陪你看报纸吧",
      isFree: false,
      source: "nlb",
      priceMin: 0,
      priceMax: 0,
      learnedRules: [rule({ keyword: "陪你看报纸", category: "workshops" })],
    }).categories;
    expect(cats).toContain("workshops");
  });

  it("keeps substring behaviour when the keyword edge is not alphanumeric", () => {
    // "[limbang" starts with '[' — no boundary can apply on that side.
    const cats = categorizeEvent({
      title: "[Limbang - CSN] North West FitnessX Club",
      isFree: false,
      source: "onepa",
      priceMin: 0,
      priceMax: 0,
      learnedRules: [rule({ keyword: "[limbang", category: "family" })],
    }).categories;
    expect(cats).toContain("family");
  });
});

describe("Step 0 DB keyword matching — whitespace parity with the anchor", () => {
  it("matches its own title when the title has a double space", () => {
    // extractCategoryKeyword collapses "\s+" -> " " when building the anchor, so
    // the haystack must be collapsed identically or the anchor cannot match the
    // very event it was learned from — silently breaking the issue #5/#7 guarantee.
    const cats = categorizeEvent({
      title: "AHG Taijiquan  220626",
      isFree: false,
      source: "onepa",
      priceMin: 0,
      priceMax: 0,
      learnedRules: [rule({ keyword: "ahg taijiquan 220626", category: "sports" })],
    }).categories;
    expect(cats).toContain("sports");
  });

  it("matches its own title across a newline / tab run", () => {
    const cats = categorizeEvent({
      title: "CV RN Recreational Sessions\n\tJune 26  SY",
      isFree: false,
      source: "onepa",
      priceMin: 0,
      priceMax: 0,
      learnedRules: [
        rule({ keyword: "cv rn recreational sessions june 26 sy", category: "sports" }),
      ],
    }).categories;
    expect(cats).toContain("sports");
  });

  it("normalizes the description side too, since match_scope defaults to both", () => {
    const cats = categorizeEvent({
      title: "Some Unrelated Title",
      description: "details:  durian   party  this weekend",
      isFree: false,
      source: "onepa",
      priceMin: 0,
      priceMax: 0,
      learnedRules: [rule({ keyword: "durian party", category: "food" })],
    }).categories;
    expect(cats).toContain("food");
  });
});
