/**
 * What may be cached, and what a cached row means — the policy, with no I/O.
 *
 * Separate from `deepseek-cache.ts` for two reasons. It is pure, so it is worth
 * testing directly and worth importing from anywhere. And `deepseek-cache.ts`
 * constructs the Supabase client at module load, so a caller that only wants
 * the policy would otherwise need live credentials — which also meant every
 * suite that stubbed the cache module stubbed the POLICY along with it, and a
 * wrong write-gate would have sailed through all of them.
 *
 * The policy exists at all because four call sites (`auto-fix.ts`,
 * `sources/eventbrite.ts`, `sources/sistic.ts`, and the occurrence backstop in
 * `occurrence-backstop.ts`) each grew their own copy of the same gate
 * (`confidence >= 80 && extracted.start_date`) — so all four inherited the same
 * hole, and fixing three of them would still leak. Measured 2026-09-05: 125
 * rows in `deepseek_date_cache`, zero with a null `start_time`, in the cache's
 * entire history.
 */
import type { CachedDeepSeekDate, PutCachedDeepSeekDateInput } from "./deepseek-cache.js";

/**
 * Confidence stamped on a prompt that truncated at BOTH the base and the
 * escalated ceiling (see `DATE_MAX_TOKENS_ESCALATED`).
 *
 * 0, deliberately, rather than a nullable "unanswerable" column: every consumer
 * already gates on confidence >= 70 (resolve) or >= 80 (activate), so 0 reads
 * correctly as unusable everywhere without a single new branch. What the row
 * means is "we asked twice, at the base and escalated ceilings, and got nothing
 * to read" — a fact about this raw text, and the reason it is worth
 * remembering.
 *
 * A raised ceiling does NOT invalidate these rows automatically; they age out
 * with CACHE_TTL_DAYS (60), so a row written under a LOWER ceiling can keep
 * blocking a prompt that the new ceiling would answer. If DATE_MAX_TOKENS ever
 * moves, clear them:
 *   delete from deepseek_date_cache where confidence = 0 and start_time is null;
 *
 * Done for the 800 -> 2400 raise on 2026-09-06 by
 * `supabase/migrations/20260906000000_clear_stale_truncation_cache.sql`. Any
 * future move of either ceiling needs the same migration, or the raise buys
 * nothing for up to 60 days on exactly the rows it was meant to rescue.
 */
export const TRUNCATED_CONFIDENCE = 0;

/** What a cached row means to a call site that wants a date. */
export type CachedDateClass = "answer" | "no-date" | "miss";

/**
 * Classify a row read from the cache.
 *
 * The `no-date` case is the one that did not exist before 2026-09-05: every
 * write site nested its `putCachedDeepSeekDate` inside
 * `confidence >= 80 && extracted.start_date`, so "this prose names no single
 * day" was never stored and was therefore re-purchased on every run, forever.
 * sportshub's "The Rally On Tour" paid 1,048 tokens a day to be told the same
 * thing with confidence 95.
 *
 * Call sites must treat `no-date` as ANSWERED — skip the call, take the
 * no-usable-date branch — and never as a miss.
 */
export function classifyCachedDate(cached: CachedDeepSeekDate | null): CachedDateClass {
  if (!cached) return "miss";
  return cached.startTime == null ? "no-date" : "answer";
}

/**
 * The single policy for what may be written to the cache.
 *
 * Lives here rather than at the four call sites because four copies of one
 * gate is exactly how the `no-date` hole came to exist in all four at once —
 * and how it could be fixed in three of them and still leak.
 *
 *   - a dated answer at or above `floor`      → store it
 *   - a DATELESS answer at or above `floor`   → store it (the fix)
 *   - a doubly-truncated prompt               → store as unanswerable
 *   - anything else (transport failure, a
 *     borderline answer, no call at all)      → store NOTHING
 *
 * Transport failures are excluded on purpose: a 403 or a timeout says nothing
 * about the prompt, and remembering one would suppress the retry that would
 * have worked for up to CACHE_TTL_DAYS (60).
 *
 * `floor` defaults to the ACTIVATE threshold (80) — a shaky answer frozen for
 * two months is worse than re-asking. The occurrence backstop passes 0 because
 * it applies at 80, making the 70-79 band pure waste there.
 */
export function answerToCache(opts: {
  response: { extracted: { start_date: string | null }; confidence: number } | null;
  /** Reason there is no response. Only `"truncated"` is cacheable. */
  failure?: string;
  /** Pre-built ISO timestamps from the caller, which owns the SGT formatting. */
  startTime?: string | null;
  endTime?: string | null;
  /** Per-day dates the occurrence backstop replays on a later run. Included in
   * the written row only when the caller supplies it, so a date-path row keeps
   * its existing three-column shape. */
  occurrenceDates?: string[] | null;
  floor?: number;
}): PutCachedDeepSeekDateInput | null {
  const floor = opts.floor ?? CACHE_WRITE_CONFIDENCE_FLOOR;

  if (!opts.response) {
    if (opts.failure !== "truncated") return null;
    return { startTime: null, endTime: null, confidence: TRUNCATED_CONFIDENCE };
  }

  if (opts.response.confidence < floor) return null;

  return {
    startTime: opts.startTime ?? null,
    endTime: opts.endTime ?? null,
    confidence: opts.response.confidence,
    ...(opts.occurrenceDates !== undefined ? { occurrenceDates: opts.occurrenceDates } : {}),
  };
}

/** Default `floor` for `answerToCache` — the ACTIVATE threshold shared with
 * `auto-fix.ts`. Duplicated as a literal rather than imported to keep this
 * module free of a cycle back into the autofix layer. */
const CACHE_WRITE_CONFIDENCE_FLOOR = 80;
