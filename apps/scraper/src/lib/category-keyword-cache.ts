import { supabase } from "./supabase.js";

/**
 * One row in `category_keywords` after the SELECT projection used for
 * runtime category matching. Mirrors the table schema minus admin-only
 * fields (id, source_event_count, last_used_at, created_at,
 * auto_generated, is_active — the SELECT already filters is_active=true).
 */
export interface CategoryKeyword {
  keyword: string;
  category: string;
  /** null = applies to all sources; otherwise restrict to this source name */
  source: string | null;
  match_scope: "title" | "description" | "both";
  priority: number;
}

/**
 * Process-lifetime cache. The scraper runs short-lived (one cron tick =
 * one process), so a load-once-and-cache pattern is enough. After
 * runCategoryFix writes new keywords, callers must call
 * clearCategoryKeywordCache() so the next loadCategoryKeywords() picks
 * up the new rules within the same process.
 */
let cache: CategoryKeyword[] | null = null;

// Page size / safety cap for the walk below. 1000 matches the default
// `db-max-rows` so a table that fits one page still costs one round-trip; the
// cap allows 50k rules, far above any plausible table.
const PAGE_SIZE = 1000;
const MAX_PAGES = 50;

/**
 * Load every active rule, paging until exhausted.
 *
 * Paging is NOT an optimization here — it is required for correctness.
 * PostgREST clamps every response at the project's `db-max-rows` (1000), so the
 * previous single un-ranged query silently returned only the first 1000 rows.
 * Production on 2026-08-10: 1,445 active rules, 1,000 loaded, 445 (30.8%) never
 * applied — concentrated in the highest-volume sources (onepa 166, luma 75,
 * sistic 52, eventbrite 51, nlb 46). 31 events whose normalized title exactly
 * matched a stored keyword were still being sent to DeepSeek every scrape.
 *
 * Worse, `buildKeywordRules` writes `priority: 5` for every row, so the
 * `ORDER BY priority DESC` could not decide which rows survived the clamp —
 * the dropped set was arbitrary and could vary run to run.
 *
 * Exhaustion is driven by the exact `count`, not page fullness: a full-but-
 * clamped page is indistinguishable from a short final page, which is exactly
 * how the original bug hid. Same reasoning as `fetchAllPages` in
 * packages/supabase-client/src/events.ts.
 */
export async function loadCategoryKeywords(): Promise<CategoryKeyword[]> {
  if (cache !== null) return cache;

  const rows: CategoryKeyword[] = [];
  for (let page = 0; page < MAX_PAGES; page++) {
    // Offset advances by rows ACTUALLY collected: when the server clamps a page
    // below PAGE_SIZE, a PAGE_SIZE stride would skip the rows in between.
    const offset = rows.length;
    const { data, count } = await supabase
      .from("category_keywords")
      .select("keyword, category, source, match_scope, priority", { count: "exact" })
      .eq("is_active", true)
      .order("priority", { ascending: false })
      .range(offset, offset + PAGE_SIZE - 1);

    const batch = (data ?? []) as CategoryKeyword[];
    rows.push(...batch);

    if (batch.length === 0) break;
    if (count != null && rows.length >= count) break;
    if (count == null && batch.length < PAGE_SIZE) break;
  }

  cache = rows;
  return cache;
}

export function clearCategoryKeywordCache(): void {
  cache = null;
}
