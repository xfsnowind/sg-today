/**
 * Backfill event categories against the current classifier.
 *
 * Why this exists: `categorizeEvent` runs only inside `upsertEvents`, so a newly
 * added category reaches existing rows only when a source happens to re-upsert
 * them — and never for an event the source has already dropped from its listing.
 * Adding `tech` left 0 of 1,497 live events tagged.
 *
 * ADD-ONLY. Existing categories are never removed, so DeepSeek corrections and
 * admin edits survive; `review_status='confirmed'` rows are skipped outright.
 *
 * DRY-RUN BY DEFAULT — writes require `--apply`.
 *
 *   pnpm --filter @sg-today/scraper backfill:category -- --only tech
 *   pnpm --filter @sg-today/scraper backfill:category -- --only tech --apply
 *
 * Flags:
 *   --only <a,b>   restrict to rows gaining these categories (default: all)
 *   --apply        actually write (default: dry-run)
 *   --limit <n>    cap the number of rows UPDATED, for a cautious first pass
 *   --past         include events that have already ended (default: upcoming only)
 */
import { supabase } from "../src/lib/supabase.js";
import { loadCategoryKeywords } from "../src/lib/category-keyword-cache.js";
import {
  computeCategoryDelta,
  filterDeltasByCategory,
  type BackfillRow,
  type CategoryDelta,
} from "../src/lib/backfill-category.js";

const argv = process.argv;
const flag = (name: string): string | null => {
  const i = argv.indexOf(name);
  return i >= 0 ? (argv[i + 1] ?? null) : null;
};
const APPLY = argv.includes("--apply");
const PAST = argv.includes("--past");
const ONLY = (flag("--only") ?? "")
  .split(",")
  .map((s) => s.trim())
  .filter(Boolean);
const LIMIT = Number(flag("--limit") ?? Number.NaN);

// PostgREST clamps every response at db-max-rows (1000), and exhaustion is
// driven by the exact count — a full-but-clamped page is indistinguishable from
// a short final page, the same trap documented for fetchAllPages and
// loadCategoryKeywords.
const PAGE = 1000;

async function fetchAllRows(): Promise<BackfillRow[]> {
  const rows: BackfillRow[] = [];
  let from = 0;
  for (;;) {
    let q = supabase
      .from("events")
      .select("id,title,description,source,category,is_free,price_min,price_max,review_status", {
        count: "exact",
      })
      .eq("status", "active");
    if (!PAST) q = q.gte("end_time", new Date().toISOString());
    const { data, error, count } = await q.order("id").range(from, from + PAGE - 1);
    if (error) throw new Error(`fetch failed: ${error.message}`);
    rows.push(...((data ?? []) as BackfillRow[]));
    if (!data?.length || rows.length >= (count ?? 0)) break;
    from = rows.length;
  }
  return rows;
}

const rows = await fetchAllRows();
const dbKeywords = await loadCategoryKeywords();
console.log(
  `[backfill] scanned ${rows.length} ${PAST ? "active" : "active upcoming"} events, ${dbKeywords.length} DB keyword rules`,
);

let deltas = rows.flatMap((r) => {
  const d = computeCategoryDelta(r, dbKeywords);
  return d ? [d] : [];
});
if (ONLY.length > 0) deltas = filterDeltasByCategory(deltas, ONLY);

if (deltas.length === 0) {
  console.log("[backfill] nothing to change.");
  process.exit(0);
}

const byAdded = new Map<string, number>();
const bySource = new Map<string, number>();
for (const d of deltas) {
  for (const c of d.added) byAdded.set(c, (byAdded.get(c) ?? 0) + 1);
  bySource.set(d.source, (bySource.get(d.source) ?? 0) + 1);
}

const capped: CategoryDelta[] = Number.isFinite(LIMIT) ? deltas.slice(0, LIMIT) : deltas;

console.log(
  `\n[backfill] ${deltas.length} rows would change${ONLY.length ? ` (--only ${ONLY.join(",")})` : ""}`,
);
console.log(
  "  categories added:",
  [...byAdded.entries()]
    .sort((a, b) => b[1] - a[1])
    .map(([c, n]) => `${c}=${n}`)
    .join(" · "),
);
console.log(
  "  by source:",
  [...bySource.entries()]
    .sort((a, b) => b[1] - a[1])
    .map(([s, n]) => `${s}=${n}`)
    .join(" · "),
);
if (capped.length < deltas.length)
  console.log(`  --limit ${LIMIT}: applying only the first ${capped.length}`);

console.log("");
for (const d of capped) {
  console.log(
    `  ${APPLY ? "UPDATE" : "[dry-run]"} [${d.source}] ${d.title.slice(0, 58)}` +
      `  [${d.before.join(",")}] → [${d.after.join(",")}]`,
  );
}

if (!APPLY) {
  console.log(`\n[backfill] DRY RUN — no writes. Re-run with --apply to commit.`);
  process.exit(0);
}

let ok = 0;
const failures: string[] = [];
for (const d of capped) {
  const { error } = await supabase.from("events").update({ category: d.after }).eq("id", d.id);
  if (error) failures.push(`${d.id} (${d.title.slice(0, 40)}): ${error.message}`);
  else ok++;
}

console.log(`\n[backfill] applied ${ok}/${capped.length}`);
if (failures.length > 0) {
  console.log(`[backfill] ${failures.length} failed:`);
  for (const f of failures) console.log(`  ${f}`);
  process.exit(1);
}
