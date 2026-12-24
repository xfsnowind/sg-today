/**
 * Cross-cron memoization layer for DeepSeek category reclassification.
 *
 * Backed by `deepseek_category_cache`, keyed `(source, source_id)` — the answer
 * depends on the EVENT, not the batch composition, so event identity is the
 * natural key (unlike the date cache's raw_text_hash).
 * `lib/category/route-suspicious.ts` consults it before enqueueing a suspicious
 * event: on hit it applies the cached categories and skips the DeepSeek batch.
 *
 * TTL: 365 days, enforced at read (stale rows read as miss). A long TTL is safe
 * here but not for the date cache because an event's GENRE does not change, so a
 * short clock protects no correctness and just discards paid-for answers — at
 * the previous 30 days, 74.5% of production rows were expired. Correctness is
 * guarded independently of the TTL: admin edits win via
 * `review_status='confirmed'` (`takesCachedAnswer`), re-corrections overwrite
 * `categories`, and `invalidateCachedDeepSeekCategory` evicts explicitly. Kept
 * finite so a bad unnoticed classification still ages out.
 *
 * Errors: get/put both throw on Supabase error. The callers report it with
 * `recordAnswerCacheFailure` and go on (the upsert path asks DeepSeek instead).
 */
import { inChunks, readErrorMessage } from "@sg-today/supabase-client";
import { supabase } from "../store/supabase.js";
import { categoryTitleKey } from "../category/category-title-key.js";
import { ID_CHUNK } from "../store/ended-rows.js";

export const CATEGORY_CACHE_TTL_DAYS = 365;

/** True when a PostgREST error is "the title_key column isn't deployed yet". */
function isMissingTitleKeyColumn(message: string | undefined): boolean {
  return !!message && /title_key/.test(message) && /does not exist|column/i.test(message);
}

export interface CachedCategoryAnswer {
  categories: string[];
  /**
   * True when the answer came from the normalised-title FALLBACK rather than
   * this event's own `(source, source_id)` row. Surfaced so the caller can
   * report the two separately — a title-key hit is a real saving but it is a
   * sibling's answer, and conflating it with an exact hit would hide how much
   * of the cache is actually reuse-by-similarity.
   */
  viaTitleKey: boolean;
}

/**
 * Returns null on miss or when the row is older than the TTL. Bumps
 * `last_hit_at` / `hit_count` fire-and-forget — cache reads must never block the
 * upsert even if telemetry fails.
 */
export async function getCachedDeepSeekCategory(
  source: string,
  sourceId: string,
  title?: string | null,
): Promise<CachedCategoryAnswer | null> {
  const { data, error, status } = await supabase
    .from("deepseek_category_cache")
    .select("categories, created_at, hit_count")
    .eq("source", source)
    .eq("source_id", sourceId)
    .maybeSingle();

  if (error) {
    throw new Error(`deepseek_category_cache select failed: ${readErrorMessage(error, status)}`);
  }

  const ttlMs = CATEGORY_CACHE_TTL_DAYS * 86_400_000;

  // Exact key missed (or expired) — try the normalised-title fallback. This is
  // what rescues sources that mint a new id for the same listing every day.
  if (!data || Date.now() - new Date(data.created_at).getTime() > ttlMs) {
    return getByTitleKey(source, title, ttlMs);
  }

  const createdAt = new Date(data.created_at).getTime();
  const ageMs = Date.now() - createdAt;
  if (ageMs > ttlMs) return null;

  // Telemetry — fire-and-forget. A separate UPDATE (not UPSERT) so a hot row
  // with concurrent readers doesn't deadlock. `.then(noop, noop)` is what
  // actually fires it: PostgrestBuilder is a lazy thenable, so `void <builder>`
  // would never hit the network.
  supabase
    .from("deepseek_category_cache")
    .update({
      last_hit_at: new Date().toISOString(),
      hit_count: (data.hit_count ?? 0) + 1,
    })
    .eq("source", source)
    .eq("source_id", sourceId)
    .then(
      () => {},
      () => {},
    );

  return {
    categories: data.categories ?? [],
    viaTitleKey: false,
  };
}

/**
 * The stored answers of many events of one source, by `source_id`, without the
 * title fallback. For a scan: one request per 50 events instead of one each.
 */
export async function getCachedCategoriesBySourceId(
  source: string,
  sourceIds: string[],
): Promise<Map<string, string[]>> {
  const cutoff = new Date(Date.now() - CATEGORY_CACHE_TTL_DAYS * 86_400_000).toISOString();
  const chunks = await inChunks(sourceIds, ID_CHUNK, async (chunk) => {
    const { data, error, status } = await supabase
      .from("deepseek_category_cache")
      .select("source_id, categories")
      .eq("source", source)
      .in("source_id", chunk)
      .gte("created_at", cutoff);
    if (error) {
      throw new Error(`deepseek_category_cache select failed: ${readErrorMessage(error, status)}`);
    }
    return data;
  });
  const answers = new Map<string, string[]>();
  for (const row of chunks.flat()) {
    if (row.categories?.length) answers.set(row.source_id, row.categories);
  }
  return answers;
}

/**
 * Fallback lookup on `(source, title_key)`, newest row first.
 *
 * Returns null whenever the title carries no reusable signal, so a bare date
 * or a 2-letter name can never collide a whole source onto one shared row —
 * those events keep the previous exact-key-only behaviour and pay for their
 * own answer.
 *
 * Telemetry is deliberately NOT bumped here: `hit_count` / `last_hit_at`
 * describe the row's own event, and inflating them from sibling reads would
 * corrupt the "coldest entries" admin sort this table is indexed for.
 */
async function getByTitleKey(
  source: string,
  title: string | null | undefined,
  ttlMs: number,
): Promise<CachedCategoryAnswer | null> {
  const titleKey = categoryTitleKey(title);
  if (!titleKey) return null;

  const { data, error, status } = await supabase
    .from("deepseek_category_cache")
    .select("source_id, categories, created_at")
    .eq("source", source)
    .eq("title_key", titleKey)
    .order("created_at", { ascending: false })
    .limit(1);

  if (error) {
    // Deliberately NOT swallowed into a cache miss: a silent miss is
    // indistinguishable from a cold cache, so an unapplied migration would
    // never be noticed. The caller logs it and puts it in the digest rather than
    // the feature dying quietly.
    throw new Error(
      `deepseek_category_cache title_key select failed: ${readErrorMessage(error, status)}` +
        (isMissingTitleKeyColumn(error.message)
          ? " — apply 20260824000000_add_category_cache_title_key.sql"
          : ""),
    );
  }
  const row = data?.[0];
  if (!row) return null;
  if (Date.now() - new Date(row.created_at).getTime() > ttlMs) return null;

  const categories = row.categories ?? [];
  if (categories.length === 0) return null;
  if (await keyLostLetters(source, row.source_id, titleKey)) return null;
  return { categories, viaTitleKey: true };
}

const OTHER_SCRIPT = /[^a-z0-9 ]/;

/**
 * Until #785 a key kept Latin letters only: the answer about "Deepa Oli 2026
 * தீப ஒளி 2026" is stored under "deepa oli", where every other "Deepa Oli" finds
 * it. The title of the row's own event tells. When that event is gone the row
 * still answers, because eventbrite's rows outlive their events.
 *
 * Remove this when the last such row is past the TTL, a year after the first run
 * with #785.
 */
async function keyLostLetters(
  source: string,
  sourceId: string,
  titleKey: string,
): Promise<boolean> {
  // A key with another script in it is from after #785 and lost nothing.
  if (OTHER_SCRIPT.test(titleKey)) return false;
  const { data, error, status } = await supabase
    .from("events")
    .select("title")
    .eq("source", source)
    .eq("source_id", sourceId)
    .maybeSingle();
  if (error) throw new Error(`events title select failed: ${readErrorMessage(error, status)}`);
  return OTHER_SCRIPT.test(categoryTitleKey(data?.title) ?? "");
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
  title?: string | null,
): Promise<void> {
  const base = {
    source,
    source_id: sourceId,
    categories,
    created_at: new Date().toISOString(),
    last_hit_at: new Date().toISOString(),
  };

  const { error, status } = await supabase.from("deepseek_category_cache").upsert(
    {
      ...base,
      // Null when the title carries no reusable signal — see getByTitleKey.
      title_key: categoryTitleKey(title),
    },
    { onConflict: "source,source_id" },
  );

  if (!error) return;

  // MIGRATION ESCAPE HATCH. PostgREST fails the WHOLE request when a query
  // names a column the deployed schema lacks, and this was hit for real on
  // 2026-08-24 (the column existed in the migration but not yet in prod).
  // Retry without title_key rather than losing the answer: forfeiting the
  // reusable key is a missed optimisation, but dropping the row means paying
  // DeepSeek again for something already bought.
  if (isMissingTitleKeyColumn(error.message)) {
    console.warn(
      "[category-cache] title_key column missing — falling back to exact-key-only write. " +
        "Apply 20260824000000_add_category_cache_title_key.sql to enable title reuse.",
    );
    const { error: retryErr, status: retryStatus } = await supabase
      .from("deepseek_category_cache")
      .upsert(base, { onConflict: "source,source_id" });
    if (retryErr) {
      throw new Error(
        `deepseek_category_cache upsert failed: ${readErrorMessage(retryErr, retryStatus)}`,
      );
    }
    return;
  }

  throw new Error(`deepseek_category_cache upsert failed: ${readErrorMessage(error, status)}`);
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
