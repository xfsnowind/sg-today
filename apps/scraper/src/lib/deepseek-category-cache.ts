/**
 * Cross-cron memoization layer for DeepSeek category reclassification.
 *
 * Backed by `deepseek_category_cache`, keyed `(source, source_id)` — the answer
 * depends on the EVENT, not the batch composition, so event identity is the
 * natural key (unlike the date cache's raw_text_hash). `lib/upsert.ts` consults
 * it before enqueueing a suspicious event: on hit it applies the cached
 * categories and skips the DeepSeek batch.
 *
 * TTL: 365 days, enforced at read (stale rows read as miss). A long TTL is safe
 * here but not for the date cache because an event's GENRE does not change, so a
 * short clock protects no correctness and just discards paid-for answers — at
 * the previous 30 days, 74.5% of production rows were expired. Correctness is
 * guarded independently of the TTL: admin edits win via
 * `review_status='confirmed'` (checked in upsert.ts), re-corrections overwrite
 * `categories`, and `invalidateCachedDeepSeekCategory` evicts explicitly. Kept
 * finite so a bad unnoticed classification still ages out.
 *
 * Errors: get/put both throw on Supabase error so callers decide whether to
 * swallow (the upsert path swallows and falls through to enqueueSuspicious).
 */
import { supabase } from "./supabase.js";

export const CATEGORY_CACHE_TTL_DAYS = 365;

export interface CachedCategoryAnswer {
  categories: string[];
}

/**
 * Returns null on miss or when the row is older than the TTL. Bumps
 * `last_hit_at` / `hit_count` fire-and-forget — cache reads must never block the
 * upsert even if telemetry fails.
 */
export async function getCachedDeepSeekCategory(
  source: string,
  sourceId: string,
): Promise<CachedCategoryAnswer | null> {
  const { data, error } = await supabase
    .from("deepseek_category_cache")
    .select("categories, created_at, hit_count")
    .eq("source", source)
    .eq("source_id", sourceId)
    .maybeSingle();

  if (error) throw new Error(`deepseek_category_cache select failed: ${error.message}`);
  if (!data) return null;

  const createdAt = new Date(data.created_at as string).getTime();
  const ageMs = Date.now() - createdAt;
  const ttlMs = CATEGORY_CACHE_TTL_DAYS * 86_400_000;
  if (ageMs > ttlMs) return null;

  // Telemetry — fire-and-forget. A separate UPDATE (not UPSERT) so a hot row
  // with concurrent readers doesn't deadlock. `.then(noop, noop)` is what
  // actually fires it: PostgrestBuilder is a lazy thenable, so `void <builder>`
  // would never hit the network.
  supabase
    .from("deepseek_category_cache")
    .update({
      last_hit_at: new Date().toISOString(),
      hit_count: ((data as unknown as { hit_count?: number }).hit_count ?? 0) + 1,
    })
    .eq("source", source)
    .eq("source_id", sourceId)
    .then(
      () => {},
      () => {},
    );

  return {
    categories: (data.categories as string[]) ?? [],
  };
}

/**
 * Write or refresh a cached answer. Later UPSERTs overwrite `categories`
 * (DeepSeek may have learned better) while keeping hit_count history.
 *
 * `created_at` is written explicitly so a re-correction RESTARTS the TTL: the
 * column defaults to now() on insert only, so relying on the default expired a
 * row 365d after its FIRST write however often it was re-answered.
 */
export async function putCachedDeepSeekCategory(
  source: string,
  sourceId: string,
  categories: string[],
): Promise<void> {
  const { error } = await supabase.from("deepseek_category_cache").upsert(
    {
      source,
      source_id: sourceId,
      categories,
      created_at: new Date().toISOString(),
      last_hit_at: new Date().toISOString(),
    },
    { onConflict: "source,source_id" },
  );

  if (error) throw new Error(`deepseek_category_cache upsert failed: ${error.message}`);
}

/**
 * Drop a cached entry. Reserved for admin invalidation flows; on the normal
 * scrape path `review_status='confirmed'` is what stops stale cache from
 * clobbering admin edits.
 */
export async function invalidateCachedDeepSeekCategory(
  source: string,
  sourceId: string,
): Promise<void> {
  const { error } = await supabase
    .from("deepseek_category_cache")
    .delete()
    .eq("source", source)
    .eq("source_id", sourceId);
  if (error) throw new Error(`deepseek_category_cache delete failed: ${error.message}`);
}
