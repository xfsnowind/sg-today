/**
 * Seeding `tech` rules into `category_keywords`.
 *
 * Why rules and not just a one-off backfill: `categorizeEvent` Step 0
 * short-circuits — when any DB rule matches, the hardcoded keyword block is
 * skipped entirely. 1,612 learned rules already existed (all workshops / arts /
 * sports / family / music / food), so 47 of 82 real tech events could never
 * reach the new hardcoded `tech` keywords. Writing `tech` rules makes Step 0
 * itself produce the category, which fixes existing AND future events.
 *
 * THE TRAP this test exists for: seeding `tech` alone flips those events from
 * `dbMatched=false` to `dbMatched=true`, which skips the hardcoded block they
 * were relying on — measured on prod, 29 events would have LOST `workshops` /
 * `arts` / `family`. So each seeded `tech` rule must be paired with repair rules
 * carrying the categories the hardcoded path used to supply.
 */
import { describe, it, expect, vi } from "vitest";

// seed-tech-keywords imports the two pure anchor helpers from category-fix.ts,
// whose module top level initialises Supabase and throws without credentials.
// Stub the client rather than the helpers, so the real anchor logic is exercised.
vi.mock("../../src/lib/store/supabase.js", () => ({ supabase: {} }));

import { categorizeEvent } from "../../src/lib/category/categorize.js";
import { buildTechSeedRules, buildRepairRules } from "../../src/lib/seed-tech-keywords.js";

interface Row {
  title: string;
  description: string | null;
  source: string;
  is_free: boolean;
}

const row = (title: string, source = "meetup", description: string | null = null): Row => ({
  title,
  description,
  source,
  is_free: false,
});

function classify(r: Row, rules: ReturnType<typeof buildTechSeedRules>) {
  return categorizeEvent({
    title: r.title,
    description: r.description,
    isFree: r.is_free,
    source: r.source,
    learnedRules: rules,
  }).categories;
}

describe("buildTechSeedRules", () => {
  const rules = buildTechSeedRules();

  it("emits only tech rules, source-agnostic, at the standard priority", () => {
    expect(rules.length).toBeGreaterThan(0);
    for (const r of rules) {
      expect(r.category).toBe("tech");
      // source:null so one rule covers every scraper — the hardcoded keywords
      // were never per-source either.
      expect(r.source).toBeNull();
      expect(r.priority).toBe(5);
      expect(r.is_active).toBe(true);
    }
  });

  // Mirrors the hardcoded two-tier split: generic tokens would match noise in
  // descriptions ("dress code", incidental prose), so they are title-scoped.
  it("scopes generic tokens to the title and distinctive phrases to both", () => {
    const byKeyword = new Map(rules.map((r) => [r.keyword, r]));
    expect(byKeyword.get("ai")?.match_scope).toBe("title");
    expect(byKeyword.get("tech")?.match_scope).toBe("title");
    expect(byKeyword.get("coding")?.match_scope).toBe("title");
    expect(byKeyword.get("artificial intelligence")?.match_scope).toBe("both");
    expect(byKeyword.get("hackathon")?.match_scope).toBe("both");
  });

  it("does not seed the tokens that measured as false positives", () => {
    const keywords = new Set(rules.map((r) => r.keyword));
    // Art installations / nature attractions / business networking.
    expect(keywords.has("digital")).toBe(false);
    expect(keywords.has("cloud")).toBe(false);
    expect(keywords.has("startup")).toBe(false);
    expect(keywords.has("code")).toBe(false);
  });

  it("makes Step 0 produce tech for an event a learned rule already claimed", () => {
    // Simulate the real situation: a learned workshops rule matches this title,
    // so without a tech rule the hardcoded block never runs.
    const learned = [
      {
        keyword: "aws community day",
        category: "workshops",
        source: null,
        match_scope: "both" as const,
        priority: 5,
      },
    ];
    const ev = row("AWS Community Day Singapore 2026");
    expect(classify(ev, learned as never)).not.toContain("tech");
    expect(classify(ev, [...(learned as never), ...rules])).toContain("tech");
  });
});

describe("buildRepairRules — the no-category-loss invariant", () => {
  const techRules = buildTechSeedRules();

  it("re-supplies a category the hardcoded path provided before Step 0 took over", () => {
    const ev = row("Robotics & Coding Starter Session", "nlb");

    // Hardcoded (no DB rules): robotics/coding give tech AND workshops.
    const hardcoded = categorizeEvent({
      title: ev.title,
      isFree: false,
      source: ev.source,
    }).categories;
    expect(hardcoded).toContain("workshops");

    // Seeding tech alone flips dbMatched → true and drops workshops.
    const techOnly = classify(ev, techRules);
    expect(techOnly).toContain("tech");
    expect(techOnly).not.toContain("workshops");

    // Repair rules restore it.
    const repair = buildRepairRules([
      { title: ev.title, source: ev.source, categories: ["workshops"] },
    ]);
    const repaired = classify(ev, [...techRules, ...repair]);
    expect(repaired).toContain("tech");
    expect(repaired).toContain("workshops");
  });

  it("anchors repair rules to the source, since a title anchor is source-specific", () => {
    const repair = buildRepairRules([
      { title: "Python User Group Singapore Meet-up", source: "nlb", categories: ["arts"] },
    ]);
    expect(repair[0].source).toBe("nlb");
    expect(repair[0].category).toBe("arts");
  });

  it("skips 'free' — it is a price flag, not a learnable category", () => {
    const repair = buildRepairRules([
      { title: "Some Tech Talk", source: "nlb", categories: ["workshops", "free"] },
    ]);
    expect(repair.map((r) => r.category)).toEqual(["workshops"]);
  });

  it("withholds a rule whose anchor carries no category signal", () => {
    // isUsableCategoryKeyword vetoes bare years / short ASCII, because a Step 0
    // hit REPLACES the hardcoded answer — a junk anchor is actively harmful.
    const repair = buildRepairRules([
      { title: "2026", source: "onepa", categories: ["workshops"] },
    ]);
    expect(repair).toEqual([]);
  });

  it("dedupes identical (keyword, category, source) triples", () => {
    const repair = buildRepairRules([
      {
        title: "Make Inclusive Tech Sunday @ Punggol Library",
        source: "nlb",
        categories: ["workshops"],
      },
      {
        title: "Make Inclusive Tech Sunday @ Punggol Library",
        source: "nlb",
        categories: ["workshops"],
      },
    ]);
    expect(repair).toHaveLength(1);
  });
});
