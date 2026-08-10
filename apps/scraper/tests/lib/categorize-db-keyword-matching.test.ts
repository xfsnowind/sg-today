/**
 * Step 0 (DB keyword) matching semantics — word boundaries + whitespace parity.
 *
 * Step 0 matched with a bare `haystack.includes(keyword)`. Two consequences
 * measured against production on 2026-08-10 (1,445 active rules, 11,024 events):
 *
 * 1. NO WORD BOUNDARY. A short learned keyword fires inside unrelated words.
 *    `"chit"` (from "Zone 7 Chit Chat") matched 29 events, 24 of which had a
 *    different stored category; `"wec"` matched 193 events / 165 disagreeing;
 *    `"hgrc"` 53 / 52. Because a Step 0 hit sets `dbMatched = true` and skips
 *    the hardcoded block ENTIRELY, these are not additive noise — they REPLACE
 *    a classification that the hardcoded rules would have got right. Across the
 *    table, 1,522 matched events carried a Step 0 answer contradicting their
 *    stored category; word boundaries cut that to 1,172.
 *
 * 2. WHITESPACE ASYMMETRY. `extractCategoryKeyword` collapses runs of
 *    whitespace (`\s+` -> " ") when it builds the anchor, but the haystack was
 *    never collapsed. So an event title containing a double space produced an
 *    anchor that could not match its OWN title — 13 such events in production
 *    ("AHG Taijiquan  220626", "CV RN Recreational Sessions June 26  SY").
 *    That silently breaks the issue #5/#7 anchor guarantee: the whole point is
 *    that the recompute reproduces DeepSeek's correction for the same event.
 *
 * Boundaries are applied ONLY at ASCII-alphanumeric keyword edges. CJK has no
 * word boundaries, so a `\b`-style guard around `陪你看报纸` (22 production
 * events) would make it unmatchable inside a longer Chinese title. Non-alnum
 * edges (`"[limbang"`, `"k!dz"`) likewise keep plain substring behaviour on that
 * side.
 *
 * Deliberately NOT changed here: `match_scope`. Forcing title-only scope was
 * measured and rejected — 485 events match only via their description, and
 * only 1 of those has its own title anchor, so title-only scope would drop 484
 * genuine description-driven classifications to win nothing on the anchor
 * guarantee. `buildKeywordRules` still writes `match_scope: "both"`.
 */
import { describe, it, expect } from "vitest";
import { categorizeEvent } from "../../src/lib/categorize.js";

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
    // "reading" must not match "Proofreading". Under substring matching it did,
    // and because Step 0 short-circuits, it replaced the hardcoded answer.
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
    // "chit" SHOULD match "chit-chat": the learned anchor came from that series.
    const cats = categorizeEvent("Zone 7 chit-chat and chill session", null, false, "onepa", 0, 0, [
      rule({ keyword: "chit" }),
    ]);
    expect(cats).toContain("food");
  });

  it("does not fire when the keyword is glued into another word", () => {
    // "chitchat" (no separator) must NOT match the "chit" anchor.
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
    // 22 production events use this keyword. An ASCII \b-style guard would make
    // it unmatchable inside a longer Chinese title.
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
    // extractCategoryKeyword collapses "\s+" -> " " when building the anchor,
    // so the haystack must be collapsed identically or the anchor cannot match
    // the very event it was learned from (13 such events in production).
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
