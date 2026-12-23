import { supabase } from "./supabase.js";
import { ruleTableReads } from "./rule-engine.js";

/**
 * One row in `category_keywords` after the SELECT projection used for runtime
 * category matching — the table schema minus admin-only fields.
 */
export interface CategoryKeyword {
  keyword: string;
  category: string;
  /** null = applies to all sources; otherwise restrict to this source name */
  source: string | null;
  match_scope: "title" | "description" | "both";
  priority: number;
}

// 1000 matches the default `db-max-rows`, so a table that fits one page still
// costs one round-trip; the cap allows 50k rules.
const PAGE_SIZE = 1000;
const MAX_PAGES = 50;

/**
 * The table holds every source's keywords and is read whole, so it has one
 * cache entry, and a failed read is one digest line for the run.
 */
const EVERY_SOURCE = "all sources";

/**
 * Every active rule, paging until exhausted. A failed page fails the whole
 * read: a partial list would drop an arbitrary share of the anchors unseen.
 *
 * Paging is NOT an optimization — it is required for correctness. PostgREST
 * clamps every response at `db-max-rows` (1000), so the previous single
 * un-ranged query silently dropped 445 of 1,445 active rules, and since every
 * row shares `priority: 5` the surviving set was arbitrary run to run.
 *
 * Exhaustion is driven by the exact `count`, not page fullness: a full-but-
 * clamped page is indistinguishable from a short final page, which is exactly
 * how the original bug hid. Same reasoning as `fetchAllPages` in
 * packages/supabase-client/src/events.ts.
 */
const keywordReads = ruleTableReads<CategoryKeyword>("category", "category_keywords", async () => {
  const rows: CategoryKeyword[] = [];
  for (let page = 0; page < MAX_PAGES; page++) {
    // Advance by rows ACTUALLY collected: under a server-side clamp a
    // PAGE_SIZE stride would skip the rows in between.
    const offset = rows.length;
    const { data, error, count } = await supabase
      .from("category_keywords")
      .select("keyword, category, source, match_scope, priority", { count: "exact" })
      .eq("is_active", true)
      .order("priority", { ascending: false })
      // Nearly every rule has the same priority, and rows that tie have no
      // stable order between pages (#466).
      .order("id")
      .range(offset, offset + PAGE_SIZE - 1);
    if (error) return { data: null, error };

    const batch = (data ?? []) as CategoryKeyword[];
    rows.push(...batch);

    if (batch.length === 0) break;
    if (count != null && rows.length >= count) break;
    if (count == null && batch.length < PAGE_SIZE) break;
  }
  return { data: rows, error: null };
});

/**
 * Every active keyword rule, read once per run and shared; rejects when the
 * read fails (#253). See `ruleTableReads`. Callers that write new keywords call
 * clearCategoryKeywordCache() so the next load picks them up.
 */
export function loadCategoryKeywords(): Promise<CategoryKeyword[]> {
  return keywordReads.load(EVERY_SOURCE);
}

export function clearCategoryKeywordCache(): void {
  keywordReads.clear();
}

/**
 * Stamp `last_used_at` on the anchors that just fired in Step 0.
 *
 * The column existed from the start and `/admin/category-keywords` renders a
 * "last used …" line from it, but nothing ever wrote it — all 1,506 production
 * rows were null. That matters beyond the missing label: "never fired across N
 * scrapes" is the only sound basis for retiring an anchor. A title-match
 * snapshot cannot tell a dead one-off from a series with a single edition
 * currently listed, and 73.2% of anchors match exactly one event today.
 *
 * Matched on `keyword` alone so all of an anchor's category rows are stamped
 * together (1,506 rows over 1,291 distinct anchors). Best-effort by
 * construction: the events are already categorised correctly, so losing a
 * timestamp must never fail the scrape.
 */
export async function touchCategoryKeywords(fired: Set<string>): Promise<void> {
  if (fired.size === 0) return;
  try {
    // One request per batch, not per event: Step 0 fires on many of the
    // hundreds of events a slow-group scrape upserts.
    const { error } = await supabase
      .from("category_keywords")
      .update({ last_used_at: new Date().toISOString() })
      .in("keyword", [...fired]);
    if (error) {
      console.warn(`[category-keywords] last_used_at write failed: ${error.message}`);
    }
  } catch (err) {
    console.warn(`[category-keywords] last_used_at write failed: ${String(err)}`);
  }
}
