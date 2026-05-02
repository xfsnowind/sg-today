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

export async function loadCategoryKeywords(): Promise<CategoryKeyword[]> {
  if (cache !== null) return cache;

  const { data } = await supabase
    .from("category_keywords")
    .select("keyword, category, source, match_scope, priority")
    .eq("is_active", true)
    .order("priority", { ascending: false });

  cache = (data ?? []) as CategoryKeyword[];
  return cache;
}

export function clearCategoryKeywordCache(): void {
  cache = null;
}
