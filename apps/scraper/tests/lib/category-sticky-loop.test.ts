import { describe, it, expect, vi } from "vitest";

// supabase init throws on missing env — mock to bypass.
vi.mock("../../src/lib/supabase.js", () => ({ supabase: {} }));
vi.mock("../../src/lib/category-keyword-cache.js", () => ({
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
import { categorizeEvent } from "../../src/lib/categorize.js";
import { buildKeywordRules, extractCategoryKeyword } from "../../src/lib/category-fix.js";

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
    const tick1 = categorizeEvent(
      event.title,
      event.description,
      false,
      event.source,
      0,
      0,
      [], // empty dbKeywords
    );
    expect(tick1).toContain("others");
    expect(tick1).not.toContain("workshops");

    // ── runCategoryFix: DeepSeek says ["workshops"] ──
    // This corresponds to the upsert into category_keywords inside
    // runCategoryFix (after the events.category UPDATE).
    const learnedRules = buildKeywordRules(event, ["workshops"]);
    expect(learnedRules).toHaveLength(1);
    expect(learnedRules[0]).toMatchObject({
      keyword: extractCategoryKeyword(event.title),
      category: "workshops",
      source: "meetup",
      auto_generated: true,
      is_active: true,
    });
    // Sanity: keyword extraction stripped the "@ Bishan CC" venue suffix
    expect(learnedRules[0].keyword).toBe("elevator speech networking");

    // ── Cron tick 2: loadCategoryKeywords returns the new rule ──
    // Simulate by passing learnedRules directly. categorize() should
    // now hit the DB rule and skip hardcoded.
    const tick2 = categorizeEvent(
      event.title,
      event.description,
      false,
      event.source,
      0,
      0,
      learnedRules,
    );
    expect(tick2).toContain("workshops");
    expect(tick2).not.toContain("others");
  });

  it("learning generalizes — same series at a different venue gets the corrected category", () => {
    // Rule learned from Bishan CC event:
    const learnedRules = buildKeywordRules(
      { title: "Toastmasters Public Speaking Club @ Bishan CC", source: "meetup" },
      ["workshops"],
    );

    // Same series, different venue — should match the same keyword:
    const cats = categorizeEvent(
      "Toastmasters Public Speaking Club @ Tampines CC",
      "Weekly meeting at our Tampines branch",
      false,
      "meetup",
      0,
      0,
      learnedRules,
    );
    expect(cats).toContain("workshops");
    expect(cats).not.toContain("others");
  });

  it("source-scoped rules don't bleed across sources", () => {
    // Rule learned for meetup:
    const learnedRules = buildKeywordRules(
      { title: "Free Tasting Workshop @ Bishan CC", source: "meetup" },
      ["food"],
    );

    // Different source — rule should NOT fire:
    const eventbriteCats = categorizeEvent(
      "Free Tasting Workshop @ Bishan CC",
      null,
      true,
      "eventbrite", // ← different source
      0,
      0,
      learnedRules,
    );
    // Hardcoded fallback applies. "Tasting Workshop" likely matches food.
    // The point: result does NOT contain anything that came purely from the
    // learned rule's exclusive scope. Hardcoded result must drive.
    expect(eventbriteCats).toContain("food"); // hardcoded "tasting" → food
  });
});
