/**
 * Seed `tech` rules into `category_keywords`, plus the repair rules that keep
 * the change loss-free.
 *
 * WHY RULES AND NOT JUST A BACKFILL: `categorizeEvent` Step 0 short-circuits —
 * when any DB rule matches, the hardcoded keyword block is skipped entirely. The
 * table already held 1,612 learned rules (workshops / arts / sports / family /
 * music / food), so 47 of 82 real tech events could never reach the new
 * hardcoded `tech` keywords. Seeding makes Step 0 itself produce `tech`, which
 * fixes existing rows AND every future scrape.
 *
 * WHY REPAIR RULES: seeding `tech` alone flips those events from
 * `dbMatched=false` to `dbMatched=true`, skipping the hardcoded block they
 * relied on. Measured on prod, 29 events would have LOST workshops/arts/family.
 * This script computes that loss set and seeds rules restoring it, then verifies
 * the combined set drops nothing.
 *
 * DRY-RUN BY DEFAULT — writes require `--apply`.
 *
 *   pnpm --filter @sg-today/scraper seed:tech-keywords
 *   pnpm --filter @sg-today/scraper seed:tech-keywords -- --apply
 *
 * Requires migration 20260817000000_add_tech_category.sql (the CHECK constraint
 * rejects category='tech' until then, and a violation fails the whole request).
 */
import type { CategoryId } from "@sg-today/types";
import { supabase } from "../src/lib/store/supabase.js";
import { categorizeEvent } from "../src/lib/category/categorize.js";
import { loadCategoryKeywords } from "../src/lib/category/category-keyword-cache.js";
import {
  buildTechSeedRules,
  buildRepairRules,
  type RepairTarget,
  type SeedRule,
} from "../src/lib/seed-tech-keywords.js";

const APPLY = process.argv.includes("--apply");
const PAGE = 1000;

interface Row {
  id: string;
  title: string;
  description: string | null;
  source: string;
  category: string[] | null;
  is_free: boolean | null;
  price_min: number | null;
  price_max: number | null;
}

// PostgREST clamps at db-max-rows (1000); exhaustion is driven by the exact
// count, never a short-page heuristic.
async function fetchEvents(): Promise<Row[]> {
  const rows: Row[] = [];
  let from = 0;
  for (;;) {
    const { data, error, count } = await supabase
      .from("events")
      .select("id,title,description,source,category,is_free,price_min,price_max", {
        count: "exact",
      })
      .eq("status", "active")
      .gte("end_time", new Date().toISOString())
      .order("id")
      .range(from, from + PAGE - 1);
    if (error) throw new Error(`fetch failed: ${error.message}`);
    rows.push(...((data ?? []) as Row[]));
    if (!data?.length || rows.length >= (count ?? 0)) break;
    from = rows.length;
  }
  return rows;
}

type Rule = Parameters<typeof categorizeEvent>[0]["learnedRules"];

const classify = (r: Row, rules: Rule) =>
  categorizeEvent({
    title: r.title,
    description: r.description,
    isFree: r.is_free ?? false,
    source: r.source,
    priceMin: r.price_min,
    priceMax: r.price_max,
    learnedRules: rules,
  }).categories;

const events = await fetchEvents();
const existing = await loadCategoryKeywords();
console.log(`[seed] ${events.length} active upcoming events, ${existing.length} existing rules`);

const techRules = buildTechSeedRules();

// Which events would LOSE a category once tech rules make Step 0 take over?
const withTech = [...existing, ...techRules] as Rule;
const targets: RepairTarget[] = [];
for (const e of events) {
  const before = classify(e, existing as Rule);
  const after = classify(e, withTech);
  const lost = before.filter((c) => !after.includes(c) && c !== "free");
  if (lost.length > 0) targets.push({ title: e.title, source: e.source, categories: lost });
}
const repairRules = buildRepairRules(targets);

// Verify the combined set is loss-free BEFORE writing anything.
const final = [...existing, ...techRules, ...repairRules] as Rule;
let techCount = 0;
const stillLost: string[] = [];
for (const e of events) {
  const before = classify(e, existing as Rule);
  const after = classify(e, final);
  if (after.includes("tech")) techCount++;
  const lost = before.filter((c) => !after.includes(c));
  if (lost.length > 0)
    stillLost.push(`[${e.source}] ${e.title.slice(0, 50)} lost ${lost.join(",")}`);
}

const techBefore = events.filter((e) => classify(e, existing as Rule).includes("tech")).length;
console.log(`\n[seed] tech coverage: ${techBefore} → ${techCount}`);
console.log(`[seed] rules to write: ${techRules.length} tech + ${repairRules.length} repair`);
console.log(`[seed] events that would lose a category: ${stillLost.length}`);

if (stillLost.length > 0) {
  console.error("\n[seed] ABORT — the rule set is not loss-free:");
  for (const s of stillLost.slice(0, 20)) console.error(`  ${s}`);
  process.exit(1);
}

const all: SeedRule[] = [...techRules, ...repairRules];
console.log("");
for (const r of all) {
  console.log(
    `  ${APPLY ? "UPSERT" : "[dry-run]"} ${r.keyword} → ${r.category} ` +
      `(source=${r.source ?? "*"}, scope=${r.match_scope})`,
  );
}

if (!APPLY) {
  console.log(`\n[seed] DRY RUN — no writes. Re-run with --apply to commit.`);
  process.exit(0);
}

// The table's unique key is (keyword, category, source, match_scope), so an
// upsert is idempotent and re-running is safe.
const { error } = await supabase
  .from("category_keywords")
  .upsert(all as Array<SeedRule & { category: CategoryId }>, {
    onConflict: "keyword,category,source,match_scope",
  });

if (error) {
  console.error(`\n[seed] write failed: ${error.message}`);
  if (/check constraint/.test(error.message)) {
    console.error(
      "[seed] The category CHECK constraint still rejects 'tech' — apply " +
        "supabase/migrations/20260817000000_add_tech_category.sql first.",
    );
  }
  process.exit(1);
}
console.log(`\n[seed] wrote ${all.length} rules.`);
