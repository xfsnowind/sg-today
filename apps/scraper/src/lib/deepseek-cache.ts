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
 * TTL: rows older than CACHE_TTL_DAYS are treated as miss so the
 * next scrape refreshes them. Physical purge is left to a separate
 * cleanup job (or manual SQL); the application layer only reads
 * within the TTL window.
 *
 * Errors: get/put both throw on Supabase error so callers can
 * decide whether to swallow (the scraper site can fall back to a
 * fresh DeepSeek call) or surface (auto-fix.ts surfaces via the
 * digest's rule-save-failures section).
 */
import { createHash } from "node:crypto";
import { supabase } from "./supabase.js";

export const CACHE_TTL_DAYS = 30;

/** Truncate raw_text_sample so admin queries stay readable. Keep it
 * tight enough to fit in a digest preview but wide enough to ID the
 * row. Eventbrite prompts go up to ~800 chars after slicing the
 * description; 500 is enough to spot the prefix. */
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
 * Look up a cached DeepSeek answer for (source, raw_text). Returns
 * null when the cache misses or the row is older than CACHE_TTL_DAYS.
 *
 * Bumps `last_hit_at` and `hit_count` on a successful read — the
 * UPDATE is fire-and-forget; cache reads must never block the scrape
 * even if telemetry update fails.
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

  // TTL gate.
  const createdAt = new Date(data.created_at as string).getTime();
  const ageMs = Date.now() - createdAt;
  const ttlMs = CACHE_TTL_DAYS * 86_400_000;
  if (ageMs > ttlMs) return null;

  // Telemetry — fire-and-forget. Use a separate UPDATE so a hot row
  // with concurrent readers doesn't deadlock on UPSERT contention.
  // `.then(noop, noop)` is required to actually trigger the HTTP
  // request: supabase-js's PostgrestBuilder is a lazy thenable, so
  // `void <builder>` would discard it without ever calling `.then`,
  // and the network call would never fire.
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
 * Write or refresh a cached DeepSeek answer. UPSERT semantics:
 * first insert sets created_at + last_hit_at to now and hit_count = 1;
 * subsequent UPSERTs overwrite the answer fields and refresh
 * last_hit_at, but keep hit_count's history (DeepSeek answer changed
 * → new generation; we do NOT reset the hot-row signal because the
 * cache key didn't change — same raw_text, same caller traffic).
 *
 * Caller must gate on confidence >= ACTIVATE_THRESHOLD before
 * calling — we trust the input is worth caching and don't re-check
 * here.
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
      last_hit_at: new Date().toISOString(),
    },
    { onConflict: "source,raw_text_hash" },
  );

  if (error) throw new Error(`deepseek_date_cache upsert failed: ${error.message}`);
}
