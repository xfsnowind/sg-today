import { extractCategoryKeyword, isUsableCategoryKeyword } from "./category/category-anchor.js";

export interface SeedRule {
  keyword: string;
  category: string;
  source: string | null;
  match_scope: "title" | "description" | "both";
  priority: number;
  is_active: boolean;
  auto_generated: boolean;
  source_event_count: number;
}

/**
 * Generic tokens that must be title-scoped. In a description they match noise —
 * "dress code", "QR code", incidental prose — which is why the hardcoded table
 * splits the same way.
 */
const TITLE_ONLY = new Set([
  "tech",
  "technology",
  "coding",
  "programming",
  "developer",
  "software",
  "ai",
  "cyber",
]);

/**
 * Anchors to seed as `tech` rules.
 *
 * Restricted to anchors that actually fire on live data — a rule matching
 * nothing is dead weight in a table already holding 1,612 rows, and every rule
 * is scanned per event. Deliberately EXCLUDES `digital`, `cloud`, `startup` and
 * `code`: measured against 1,459 live events they tagged art installations
 * ("Digital Light Canvas by teamLab"), a nature attraction ("Cloud Forest
 * featuring Jurassic World"), business networking, and Chinese reading clubs.
 */
const TECH_ANCHORS = [
  "artificial intelligence",
  "generative ai",
  "genai",
  "data engineering",
  "cybersecurity",
  "devops",
  "kubernetes",
  "hackathon",
  "robotics",
  "tech talk",
  "ai agents",
  "ai literacy",
  "claude code",
  "python",
  "aws community",
  "google cloud",
  "alibaba cloud",
  "digital literacy",
  "digital skills",
  "inclusive tech",
  "open source",
  "coding",
  "programming",
  "tech",
  "technology",
  "developer",
  "software",
  "ai",
  "cyber",
];

const BASE = {
  priority: 5,
  is_active: true,
  // Not auto_generated: these are hand-seeded, not learned from a DeepSeek
  // correction, so /admin/category-keywords can tell them apart.
  auto_generated: false,
  source_event_count: 0,
} as const;

/**
 * `tech` rules for `category_keywords`, source-agnostic.
 *
 * Needed because `categorizeEvent` Step 0 short-circuits: when any DB rule
 * matches, the hardcoded block is skipped, so a newly added hardcoded category
 * can never reach an event that already matches a learned rule. Measured on
 * prod: 47 of 82 real tech events were blocked that way.
 */
export function buildTechSeedRules(): SeedRule[] {
  return TECH_ANCHORS.map((keyword) => ({
    keyword,
    category: "tech",
    source: null,
    match_scope: TITLE_ONLY.has(keyword) ? ("title" as const) : ("both" as const),
    ...BASE,
  }));
}

export interface RepairTarget {
  title: string;
  source: string;
  /** Categories the hardcoded path used to supply and Step 0 would now drop. */
  categories: string[];
}

/**
 * Rules that re-supply categories the hardcoded block provided before the new
 * `tech` rules made Step 0 take over.
 *
 * Without these, seeding `tech` is DATA LOSS: an event previously classified by
 * the hardcoded path (`dbMatched=false`) flips to `dbMatched=true`, and the
 * hardcoded block — its only source of `workshops` / `arts` / `family` — is
 * skipped. Measured on prod: 29 events would have lost a category.
 *
 * Anchored per-source because a title anchor is only meaningful for the scraper
 * whose titles it was derived from, matching how `buildKeywordRules` writes
 * learned rules. `free` is skipped (a price flag, not a category), and
 * `isUsableCategoryKeyword` still vetoes signal-free anchors — a Step 0 hit
 * REPLACES the hardcoded answer, so a junk anchor is actively harmful.
 */
export function buildRepairRules(targets: RepairTarget[]): SeedRule[] {
  const out: SeedRule[] = [];
  const seen = new Set<string>();
  for (const t of targets) {
    const keyword = extractCategoryKeyword(t.title);
    if (!isUsableCategoryKeyword(keyword)) continue;
    for (const category of t.categories) {
      if (category === "free" || category === "tech") continue;
      const key = `${keyword}|${category}|${t.source}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({ keyword, category, source: t.source, match_scope: "both", ...BASE });
    }
  }
  return out;
}
