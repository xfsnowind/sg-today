/**
 * Cross-cron memoization layer for DeepSeek category reclassification.
 *
 * Backed by `deepseek_category_cache`. Each entry keys
 * `(source, source_id)` → `categories[]` plus telemetry. Used by
 * `lib/upsert.ts` BEFORE enqueueing a suspicious event into the
 * category-fix buffer:
 *
 *   1. Compute the new category[] via `categorizeEvent`.
 *   2. If `isSuspiciousCategory` says yes AND the row is not
 *      `review_status='confirmed'`, look up the cache.
 *   3. On hit, apply the cached categories to the row and skip the
 *      buffer entirely (no DeepSeek call this scrape).
 *   4. On miss, enqueue as before; `processBatch` writes the cache
 *      after a successful DeepSeek correction.
 *
 * Why per-(source, source_id) and not per-(source, raw_text_hash)
 * like the date cache: the input to `callDeepSeekCategory` is
 * structured (title + description + current categories), not a
 * single string. Different batches of the same event often produce
 * the same answer because the answer depends on the EVENT, not the
 * batch composition. The natural cache key is the event identity.
 *
 * TTL: 30 days, enforced at read. Stale rows are treated as miss
 * so the next scrape refreshes. Physical purge is a separate
 * cleanup concern.
 *
 * Errors: get/put both throw on Supabase error so callers can
 * decide whether to swallow (the upsert path swallows + falls
 * through to enqueueSuspicious) or surface.
 */
import { supabase } from "./supabase.js";

export const CATEGORY_CACHE_TTL_DAYS = 30;

export interface CachedCategoryAnswer {
  categories: string[];
}

/**
 * Look up a cached DeepSeek category answer for (source, source_id).
 * Returns null on miss or when the row is older than the TTL.
 *
 * Bumps `last_hit_at` and `hit_count` on a successful read — fire-
 * and-forget; cache reads must never block the upsert even if
 * telemetry fails.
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

  // TTL gate.
  const createdAt = new Date(data.created_at as string).getTime();
  const ageMs = Date.now() - createdAt;
  const ttlMs = CATEGORY_CACHE_TTL_DAYS * 86_400_000;
  if (ageMs > ttlMs) return null;

  // Telemetry — fire-and-forget. Use a separate UPDATE so a hot row
  // with concurrent readers doesn't deadlock on UPSERT contention.
  // `.then(noop, noop)` is required to actually trigger the HTTP
  // request: supabase-js's PostgrestBuilder is a lazy thenable, so
  // `void <builder>` would discard it without ever calling `.then`,
  // and the network call would never fire.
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
 * Write or refresh a cached DeepSeek category answer. UPSERT
 * semantics: first insert sets created_at + last_hit_at to now and
 * hit_count = 1; subsequent UPSERTs overwrite the categories field
 * (DeepSeek may have learned a better answer) and refresh
 * last_hit_at, but keep hit_count's history.
 *
 * Caller is responsible for calling this only when the answer is
 * worth caching — currently every successful `processBatch`
 * correction qualifies because batches are filtered by
 * `isSuspiciousCategory` and DeepSeek has already returned a valid
 * `category[]` (validated against `VALID_CATEGORIES`).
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
      last_hit_at: new Date().toISOString(),
    },
    { onConflict: "source,source_id" },
  );

  if (error) throw new Error(`deepseek_category_cache upsert failed: ${error.message}`);
}

/**
 * Drop a cached entry. Reserved for admin invalidation flows
 * (e.g., wiping a stale entry after a manual category edit). Not
 * called during the normal scrape path — `review_status='confirmed'`
 * is the runtime guard that prevents stale cache from clobbering
 * admin edits.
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
