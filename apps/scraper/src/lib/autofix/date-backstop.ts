/**
 * The date backstop: when the date chain read no usable date, ask DeepSeek
 * during the scrape and fix the event in memory, before `upsertEvents`. Its
 * siblings are `price/price-backstop.ts` and `occurrences/occurrence-backstop.ts`.
 *
 * All three go through the scrape-session dedup map, so parallel events with
 * identical raw text share one DeepSeek HTTP call.
 */
import type { ScraperEvent } from "@sg-today/types";
import { processAutoFix } from "./auto-fix.js";
import { dedupedDeepSeekCall } from "../run/scrape-session-dedup.js";
import { recordDateAutoResolved, recordDateNeedsReview } from "./autofix-buffer.js";

/**
 * Apply DeepSeek autofix to an event whose date pipeline returned null /
 * incomplete results. Mutates the event in place:
 *
 *   - confident answer (`resolved=true`, `startTime` set):
 *       writes start_time / end_time + sets review_status = "auto_resolved"
 *   - DeepSeek replied but with low confidence (`deepseekResponse !== null`,
 *     `resolved=false`): sets review_status = "needs_review"
 *   - DeepSeek short-circuited (SKIP_DEEPSEEK or no API key →
 *     `deepseekResponse === null`): no-op
 *   - no `raw_date_text` to send: no-op
 *
 * Dedup key `(source, raw_date_text)`: two such events share one call AND the
 * same result, so both get identical start_time / end_time. Intentional — the
 * answer describes the *date format*, not the specific event.
 */
export async function applyDateAutoFix(event: ScraperEvent, source: string): Promise<void> {
  if (!event.raw_date_text) return;

  // An event that already carries a multi-day schedule has its dates resolved —
  // by a machine-readable source, not by prose — so there is nothing to ask and
  // nothing to review.
  //
  // WHY THIS GUARD EXISTS (2026-08-26). Four sportshub rows sat in
  // /admin/review permanently: the AEM card ships a `dates[]` array, so
  // cardToEvent had already built the exact per-day `_pendingOccurrences`, but
  // `raw_date_text` is the prose "Multiple dates". DeepSeek answered that
  // correctly and with high confidence — "this names no single day", i.e. no
  // `start_date` — which `processAutoFix` reports as `resolved: false`, and the
  // branch below turned into `needs_review`. So every run paid for a call to be
  // told what the card already said, then queued a COMPLETE event for a human.
  // Clearing the queue could not help; the next scrape re-flagged it.
  //
  // Threshold is > 1, not >= 1: a single occurrence is not a schedule, it is the
  // ordinary one-day case where DeepSeek can still contribute a real clock time.
  // Events with NO occurrences keep the backstop unchanged.
  if ((event._pendingOccurrences?.length ?? 0) > 1) return;

  // Only the originator actually ran processAutoFix (siblings got the cached
  // promise), so `ruleSaved` must be true only there — otherwise `rulesSaved`
  // counts events instead of unique DB writes. Its title also labels the call in
  // the digest's per-event log.
  let isOriginator = false;
  const result = await dedupedDeepSeekCall(source, event.raw_date_text, () => {
    isOriginator = true;
    return processAutoFix(source, event.raw_date_text!, { title: event.title });
  });

  if (result.resolved && result.startTime) {
    event.start_time = result.startTime;
    if (result.endTime) {
      event.end_time = result.endTime;
    }
    event.review_status = "auto_resolved";
    recordDateAutoResolved({
      title: event.title,
      source,
      time: result.startTime,
      ruleSaved: isOriginator && result.ruleSaved,
      ruleSaveError: isOriginator ? (result.ruleSaveError ?? undefined) : undefined,
    });
    return;
  }

  // resolved=false → confidence below threshold, or no start_date extracted.
  //
  // Gated on `answered`, NOT on `deepseekResponse !== null`. The two agreed
  // only while a negative answer could never be served from cache: the cached
  // branch of `processAutoFix` has no response object to replay and returns
  // null for it, so once "this prose names no single day" became cacheable,
  // the old test would have read a cache hit as "no call happened" and stopped
  // queueing the event — silently shrinking /admin/review's digest count while
  // the row stayed in the table. See date-backstop-cached-negative.test.ts.
  if (result.answered) {
    event.review_status = "needs_review";
    recordDateNeedsReview({
      title: event.title,
      source,
      rawText: event.raw_date_text,
      // Same number whether or not this run paid for it.
      confidence: result.confidence ?? 0,
    });
  }
  // answered === false → SKIP_DEEPSEEK, no API key, or a prompt that truncated
  // at both ceilings: no verdict exists, so leave the event untouched and record
  // nothing rather than inventing one.
}
