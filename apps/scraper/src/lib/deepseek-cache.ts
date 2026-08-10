/**
 * Cross-cron memoization layer for DeepSeek date extraction.
 *
 * Backed by the `deepseek_date_cache` Supabase table. Each entry
 * keys (source, sha256(source ‖ NUL ‖ raw_text)) → cached
 * (start_time, end_time, confidence, is_recurring, occurrence_dates).
 *
 * Used by:
 *   - lib/auto-fix.ts:processAutoFix (covers gbtb/nparks/sportshub/onepa/sistic
 *     via applyDateAutoFix)
 *   - sources/eventbrite.ts (per-event description fetch)
 *   - sources/sistic.ts:fetchDetailTime
 *   - sources/onepa.ts (multi-day fallback)
 *
 * TTL: rows older than CACHE_TTL_DAYS read as miss so the next scrape
 * refreshes them. Physical purge is a separate cleanup job.
 *
 * Errors: get/put both throw on Supabase error so callers decide whether to
 * swallow (scraper sites fall back to a fresh DeepSeek call) or surface
 * (auto-fix.ts surfaces via the digest's rule-save-failures section).
 */
import { createHash } from "node:crypto";
import { supabase } from "./supabase.js";

export const CACHE_TTL_DAYS = 30;

/** Truncate raw_text_sample so admin queries stay readable. Eventbrite prompts
 * reach ~800 chars after description slicing; 500 is enough to ID the row by
 * its prefix. */
const RAW_SAMPLE_MAX_CHARS = 500;

export interface CachedDeepSeekDate {
  startTime: string | null;
  endTime: string | null;
  confidence: number;
  isRecurring: boolean;
  occurrenceDates: string[] | null;
}

/** Stable hash for (source, raw_text). NUL separator prevents
 * source-name boundary collisions (a source name containing the
 * raw_text prefix could otherwise map two distinct keys to one). */
export function hashRawText(source: string, rawText: string): string {
  return createHash("sha256").update(`${source}\x00${rawText}`).digest("hex");
}

/**
 * Returns null on miss or when the row is older than CACHE_TTL_DAYS. Bumps
 * `last_hit_at` / `hit_count` fire-and-forget — cache reads must never block the
 * scrape even if telemetry fails.
 */
export async function getCachedDeepSeekDate(
  source: string,
  rawText: string,
): Promise<CachedDeepSeekDate | null> {
  const hash = hashRawText(source, rawText);

  const { data, error } = await supabase
    .from("deepseek_date_cache")
    .select("start_time, end_time, confidence, is_recurring, occurrence_dates, created_at")
    .eq("source", source)
    .eq("raw_text_hash", hash)
    .maybeSingle();

  if (error) throw new Error(`deepseek_date_cache select failed: ${error.message}`);
  if (!data) return null;

  const createdAt = new Date(data.created_at as string).getTime();
  const ageMs = Date.now() - createdAt;
  const ttlMs = CACHE_TTL_DAYS * 86_400_000;
  if (ageMs > ttlMs) return null;

  // Telemetry — fire-and-forget. A separate UPDATE (not UPSERT) so a hot row
  // with concurrent readers doesn't deadlock on contention. `.then(noop, noop)`
  // is what actually fires the request: supabase-js's PostgrestBuilder is a lazy
  // thenable, so `void <builder>` would never call `.then` and never hit the
  // network.
  supabase
    .from("deepseek_date_cache")
    .update({
      last_hit_at: new Date().toISOString(),
      hit_count: ((data as unknown as { hit_count?: number }).hit_count ?? 0) + 1,
    })
    .eq("source", source)
    .eq("raw_text_hash", hash)
    .then(
      () => {},
      () => {},
    );

  return {
    startTime: (data.start_time as string | null) ?? null,
    endTime: (data.end_time as string | null) ?? null,
    confidence: data.confidence as number,
    isRecurring: (data.is_recurring as boolean) ?? false,
    occurrenceDates: (data.occurrence_dates as string[] | null) ?? null,
  };
}

export interface PutCachedDeepSeekDateInput {
  startTime: string | null;
  endTime: string | null;
  confidence: number;
  isRecurring?: boolean;
  occurrenceDates?: string[] | null;
}

/**
 * Write or refresh a cached answer. First insert sets created_at + last_hit_at to
 * now and hit_count = 1; later UPSERTs overwrite the answer fields and refresh
 * last_hit_at but keep hit_count history — the cache key didn't change (same
 * raw_text, same caller traffic), so the hot-row signal shouldn't reset.
 *
 * Caller must gate on confidence >= ACTIVATE_THRESHOLD; not re-checked here.
 */
export async function putCachedDeepSeekDate(
  source: string,
  rawText: string,
  answer: PutCachedDeepSeekDateInput,
): Promise<void> {
  const hash = hashRawText(source, rawText);
  const sample = rawText.slice(0, RAW_SAMPLE_MAX_CHARS);

  const { error } = await supabase.from("deepseek_date_cache").upsert(
    {
      source,
      raw_text_hash: hash,
      raw_text_sample: sample,
      start_time: answer.startTime,
      end_time: answer.endTime,
      confidence: answer.confidence,
      is_recurring: answer.isRecurring ?? false,
      occurrence_dates: answer.occurrenceDates ?? null,
      // Explicit so a re-answer restarts the TTL clock: the column default only
      // applies on INSERT, so an upsert that conflicts kept the original
      // (possibly expired) value forever — and reads expire on `created_at`.
      created_at: new Date().toISOString(),
      last_hit_at: new Date().toISOString(),
    },
    { onConflict: "source,raw_text_hash" },
  );

  if (error) throw new Error(`deepseek_date_cache upsert failed: ${error.message}`);
}
