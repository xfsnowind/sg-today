/**
 * Cross-cron memoization layer for DeepSeek date extraction.
 *
 * Backed by the `deepseek_date_cache` Supabase table. Each entry
 * keys (source, sha256(source ‖ NUL ‖ raw_text)) → cached
 * (start_time, end_time, confidence, is_recurring, occurrence_dates).
 *
 * Used by:
 *   - lib/deepseek/date-answer.ts:askDate (gbtb/nparks/sportshub/sistic via
 *     applyDateAutoFix, every source's recurring events via
 *     applyOccurrenceAutoFix)
 *   - sources/eventbrite.ts (per-event description fetch)
 *   - sources/sistic.ts:fetchDetailTime
 *
 * TTL: rows older than CACHE_TTL_DAYS read as miss so the next scrape
 * refreshes them. Physical purge is a separate cleanup job.
 *
 * Errors: get/put both throw on Supabase error. Every caller logs it, reports it with
 * `recordAnswerCacheFailure` and goes on: a failed read costs a fresh DeepSeek call, a
 * failed write costs the next run one.
 */
import { createHash } from "node:crypto";
import { readErrorMessage } from "@sg-today/supabase-client";
import { supabase } from "../store/supabase.js";

/**
 * Days a cached answer stays servable. Raised 30 → 60 on 2026-08-14.
 *
 * This cache is currently the ONLY mechanism reliably preventing repeat DeepSeek
 * spend. The 08-14 fast run served 19 date answers from it (sistic 11,
 * eventbrite 8) and made 1 real call, against 9 calls / 27,302 tokens the run
 * before. The rule layer was meant to be the durable fix, but sistic learned 0
 * rules from 15,402 tokens of phase-2 spend — its rules are unreachable by
 * construction (trained on `event_date_notes` prose, executed against
 * `raw_date_text`) — so the cache carries the savings alone. Doubling the window
 * roughly halves how often a still-valid answer is re-bought.
 *
 * Finite rather than unlimited on purpose: an event's date CAN move
 * (postponement, reschedule). A CHANGED source string re-asks immediately since
 * `raw_text` is hashed into the key, but an unchanged string whose real-world
 * answer moved would otherwise be served stale forever. Compare
 * `CATEGORY_CACHE_TTL_DAYS` (365) — longer because an event's genre doesn't
 * change while its date does.
 */
export const CACHE_TTL_DAYS = 60;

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

  const { data, error, status } = await supabase
    .from("deepseek_date_cache")
    // `hit_count` is in the list because the telemetry UPDATE below increments
    // it from this row. It was missing, so `data.hit_count` was always
    // undefined and every bump wrote 1 — measured 2026-09-05: 125 live rows,
    // all at hit_count = 1, 118 of them demonstrably re-served on a later day.
    .select(
      "start_time, end_time, confidence, is_recurring, occurrence_dates, created_at, hit_count",
    )
    .eq("source", source)
    .eq("raw_text_hash", hash)
    .maybeSingle();

  if (error) {
    throw new Error(`deepseek_date_cache select failed: ${readErrorMessage(error, status)}`);
  }
  if (!data) return null;

  const createdAt = new Date(data.created_at).getTime();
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
      hit_count: (data.hit_count ?? 0) + 1,
    })
    .eq("source", source)
    .eq("raw_text_hash", hash)
    .then(
      () => {},
      () => {},
    );

  return {
    startTime: data.start_time ?? null,
    endTime: data.end_time ?? null,
    confidence: data.confidence,
    isRecurring: data.is_recurring ?? false,
    occurrenceDates: data.occurrence_dates ?? null,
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

  const { error, status } = await supabase.from("deepseek_date_cache").upsert(
    {
      source,
      raw_text_hash: hash,
      raw_text_sample: sample,
      start_time: answer.startTime,
      end_time: answer.endTime,
      // The column is an integer, and Postgres refuses the whole row for "85.5". Down,
      // not to the nearest: every bar is a whole number, so 79.5 stays below 80.
      confidence: Math.floor(answer.confidence),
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

  if (error) {
    throw new Error(`deepseek_date_cache upsert failed: ${readErrorMessage(error, status)}`);
  }
}
