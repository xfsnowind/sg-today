/**
 * Cross-cron memoization layer for DeepSeek category reclassification.
 *
 * Backed by `deepseek_category_cache`, keyed `(source, source_id)` →
 * `categories[]` plus telemetry. `lib/upsert.ts` consults it before enqueueing
 * a suspicious event into the category-fix buffer: on hit it applies the cached
 * categories and skips the buffer (no DeepSeek call this scrape); on miss it
 * enqueues as usual and `processBatch` writes the cache after a successful
 * correction.
 *
 * Why keyed on (source, source_id) rather than (source, raw_text_hash) like the
 * date cache: `callDeepSeekCategory`'s input is structured (title + description
 * + current categories) and the answer depends on the EVENT, not the batch
 * composition — so event identity is the natural key.
 *
 * TTL: 365 days, enforced at read (stale rows read as miss so the next scrape
 * refreshes). Physical purge is a separate cleanup concern.
 *
 * MODIFY (2026-08-10): was 30 days, copied from the date cache. Production had
 * 857/1,150 rows (74.5%) expired, median age 58 days, 763 of them fast-group
 * (onepa/eventbrite/sistic/luma) — so a fast run re-paid for batches it had
 * already answered: 7 batches / 140 events flushed while only 26 fast events
 * were genuinely suspicious. Unlike a date, an event's GENRE does not change,
 * so the 30-day clock protected no correctness and just discarded paid answers.
 * Admin edits stay safe via `review_status='confirmed'` (checked in upsert.ts),
 * re-corrections overwrite `categories`, and `invalidateCachedDeepSeekCategory`
 * handles explicit eviction — none of which depend on the TTL. Kept finite so a
 * bad unnoticed classification still ages out.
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
  // with concurrent readers doesn't deadlock on contention. `.then(noop, noop)`
  // is what actually fires the request: supabase-js's PostgrestBuilder is a lazy
  // thenable, so `void <builder>` would never call `.then` and never hit the
  // network.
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
 * Write or refresh a cached answer. First insert sets created_at + last_hit_at
 * to now and hit_count = 1; later UPSERTs overwrite `categories` (DeepSeek may
 * have learned better) and refresh last_hit_at while keeping hit_count history.
 *
 * `created_at` is written explicitly so a re-correction RESTARTS the TTL. The
 * column defaults to now() on insert only, so relying on the default meant a row
 * expired 365d after its FIRST write no matter how often it was re-answered —
 * the same slow bleed the TTL bump fixes, just deferred.
 *
 * Caller decides whether the answer is worth caching — every successful
 * `processBatch` correction qualifies, since batches are pre-filtered by
 * `isSuspiciousCategory` and the answer is validated against `VALID_CATEGORIES`.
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
 * Drop a cached entry. Reserved for admin invalidation flows; not called on the
 * normal scrape path, where `review_status='confirmed'` is the runtime guard
 * that stops stale cache from clobbering admin edits.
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
