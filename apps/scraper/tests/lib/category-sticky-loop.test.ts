import { describe, it, expect, vi } from "vitest";

// supabase init throws on missing env — mock to bypass.
vi.mock("../../src/lib/store/supabase.js", () => ({ supabase: {} }));
vi.mock("../../src/lib/category/category-keyword-cache.js", () => ({
  clearCategoryKeywordCache: vi.fn(),
}));

/**
 * Issue #5 + #7 — sticky-learning loop integration test.
 *
 * Goal: prove that once category_keywords has a learned rule, the
 * recompute path inside upsertEvents reproduces DeepSeek's correction
 * instead of clobbering it.
 *
 * Strategy:
 *   1. Cron tick 1: scraper → categorize() (no DB rules) returns
 *      ["others"] for "Toastmasters Public Speaking Club @ Bishan CC".
 *   2. runCategoryFix runs in parallel: DeepSeek says ["workshops"],
 *      buildKeywordRules emits a row, upsertEvents writes to category_keywords.
 *   3. Cron tick 2 (6 hours later): scraper re-fetches the same event;
 *      this time loadCategoryKeywords returns the rule. categorize() now
 *      returns ["workshops"] (DB rule fired, hardcoded skipped).
 *
 * Without issue #5, tick 2 would still output ["others"] and the
 * DeepSeek correction in events.category would be clobbered. With #5,
 * tick 2 reproduces the correction — no override needed (closes #7).
 */
import { categorizeEvent } from "../../src/lib/category/categorize.js";
import { buildKeywordRules } from "../../src/lib/category/category-fix.js";

describe("category sticky-learning loop (issue #5 + #7)", () => {
  it("simulates cron 1 → DeepSeek fix → cron 2 → output reproduces correction", () => {
    // Renamed 2026-08-17: the old "Tech Speech Networking" title now matches the
    // new `tech` category, which is irrelevant to what this test covers — the
    // DeepSeek-correction → category_keywords → next-scrape loop.
    const event = {
      title: "Elevator Speech Networking @ Bishan CC",
      description: "Casual networking event",
      source: "meetup",
    };

    // ── Cron tick 1: no DB rules, hardcoded falls back to "others" ──
    const tick1 = categorizeEvent({
      title: event.title,
      description: event.description,
      isFree: false,
      source: event.source,
      priceMin: 0,
      priceMax: 0,
      learnedRules: [],
    }).categories;
    expect(tick1).toEqual(["others"]);

    // ── runCategoryFix: DeepSeek says ["workshops"] ──
    // This corresponds to the upsert into category_keywords inside
    // runCategoryFix (after the events.category UPDATE).
    const learnedRules = buildKeywordRules(event, ["workshops"]);
    // The keyword is the title without its "@ Bishan CC" venue suffix.
    expect(learnedRules).toEqual([
      {
        keyword: "elevator speech networking",
        category: "workshops",
        source: "meetup",
        match_scope: "both",
        priority: 5,
        auto_generated: true,
        is_active: true,
        source_event_count: 1,
      },
    ]);

    // ── Cron tick 2: loadCategoryKeywords returns the new rule ──
    // Simulate by passing learnedRules directly. categorize() should
    // now hit the DB rule and skip hardcoded.
    const tick2 = categorizeEvent({
      title: event.title,
      description: event.description,
      isFree: false,
      source: event.source,
      priceMin: 0,
      priceMax: 0,
      learnedRules,
    }).categories;
    expect(tick2).toEqual(["workshops"]);
  });

  it("learning generalizes — same series at a different venue gets the corrected category", () => {
    // Rule learned from Bishan CC event:
    const learnedRules = buildKeywordRules(
      { title: "Toastmasters Public Speaking Club @ Bishan CC", source: "meetup" },
      ["workshops"],
    );

    // Same series, different venue — should match the same keyword:
    const cats = categorizeEvent({
      title: "Toastmasters Public Speaking Club @ Tampines CC",
      description: "Weekly meeting at our Tampines branch",
      isFree: false,
      source: "meetup",
      priceMin: 0,
      priceMax: 0,
      learnedRules,
    }).categories;
    expect(cats).toEqual(["workshops"]);
  });

  // #406: the anchor is taken from the scraped title, but Step 0 read the title
  // after the false-positive phrases and in-word punctuation were removed, so
  // these anchors never matched the event they were learned from.
  it.each([
    ["Board Games Night", "workshops"],
    ["Card Games Social", "workshops"],
    ["Photo Walk Chinatown", "arts"],
    ["Resistance Band Exercises", "sports"],
    ["Walk-in Clinic for Cyclists", "sports"],
    ["Jalan Jalan with Friends", "sports"],
    ["Storytime in the Garden", "arts"],
    ["Spark!Lab", "workshops"],
    ["R&B Day Party", "music"],
  ])("a rule learned from %j fires on that title", (title, category) => {
    const learnedRules = buildKeywordRules({ title, source: "onepa" }, [category]);
    const cats = categorizeEvent({
      title,
      isFree: false,
      source: "onepa",
      priceMin: 0,
      priceMax: 0,
      learnedRules,
    }).categories;
    expect(cats).toEqual([category]);
  });

  it("source-scoped rules don't bleed across sources", () => {
    // Rule learned for meetup:
    const learnedRules = buildKeywordRules(
      { title: "Free Tasting Workshop @ Bishan CC", source: "meetup" },
      ["food"],
    );

    // Different source — rule should NOT fire:
    const eventbriteCats = categorizeEvent({
      title: "Free Tasting Workshop @ Bishan CC",
      isFree: true,
      source: "eventbrite",
      priceMin: 0,
      priceMax: 0,
      learnedRules,
    }).categories;
    // The hardcoded table drives: "tasting" → food, "workshop" → workshops. A
    // rule that bled across would skip it and leave ["food", "free"].
    expect(eventbriteCats).toEqual(["food", "workshops", "free"]);
  });
});
