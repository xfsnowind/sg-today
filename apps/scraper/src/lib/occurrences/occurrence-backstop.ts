/**
 * The occurrence backstop: one session from DeepSeek for a recurring event whose
 * schedule text gave none. It runs INSIDE `upsertEvents`, because the scraper
 * reads `_pendingOccurrences` only after `upsertEvents` returns.
 */
import { readErrorMessage } from "@sg-today/supabase-client";
import type { ScraperEvent } from "@sg-today/types";
import { askDate, OCCURRENCE_POLICY } from "../deepseek/date-answer.js";
import { supabase } from "../store/supabase.js";
import { recordDateNeedsReview } from "../autofix/autofix-buffer.js";
import { recordStructureWarning } from "../health/structure-warnings.js";

/**
 * The least confidence a session is applied with. Stricter than the 70 of the
 * date backstop: a wrong session is more visible to users than a wrong
 * start_time on the parent row.
 */
const APPLY_CONFIDENCE = 80;

/** A guard read failed: skip the backstop for this event and report the read. */
function skipOnFailedRead(event: ScraperEvent, source: string, message: string): void {
  console.warn(
    `[occurrence-autofix] stored-schedule read failed for ${source}/${event.source_id}, backstop skipped: ${message}`,
  );
  recordStructureWarning({
    source,
    selector: "occurrence backstop stored-schedule read",
    detail:
      "stored-schedule read failed — occurrence backstop skipped, so a recurring event " +
      "whose dates did not parse gets no fallback date this run",
    sample: message,
    kind: "database",
  });
}

/**
 * Single-occurrence backstop for `is_recurring=true` events whose
 * `parseOccurrenceText` materialised no occurrence rows.
 *
 * On a confident answer (`confidence >= 80` with `extracted.start_date`) sets
 * `event._pendingOccurrences` to a single-row array; the scraper's
 * post-`upsertEvents` loop then inserts it into `event_occurrences`.
 *
 *   - no `raw_date_text`: no-op
 *   - already has `_pendingOccurrences`: no-op
 *   - occurrences already stored for the event: no-op
 *   - the stored-row or occurrence-count read fails: no-op, reported as a
 *     database step in the digest
 *   - no answer (SKIP_DEEPSEEK, no API key, a failed or cut-off call): no-op
 *   - confidence < 80: no-op, reported for review by the run that asked
 *   - the answer has no `start_date`: no-op
 */
export async function applyOccurrenceAutoFix(event: ScraperEvent, source: string): Promise<void> {
  if (!event.raw_date_text) return;
  if (event._pendingOccurrences?.length) return;

  // Don't clobber occurrences from a prior scrape's successful
  // parseOccurrenceText: upsertOccurrences runs DELETE+INSERT in the scraper's
  // post-loop, so a DeepSeek call here would shrink an 8-row schedule to a 1-row
  // backstop. Look up by (source, source_id) — the event isn't upserted yet at
  // this call site, so `event.id` isn't available.
  //
  // A failed read is not "nothing stored" (#274). supabase-js resolves it as
  // `{ data: null, error }` / `{ count: null, error }`, and reading only `data`
  // and `count` paid for a call whose one row replaced the stored schedule.
  // Not knowing leaves the schedule alone, and the digest says so.
  const {
    data: parent,
    error: parentError,
    status: parentStatus,
  } = await supabase
    .from("events")
    .select("id")
    .eq("source", source)
    .eq("source_id", event.source_id)
    .maybeSingle();
  if (parentError) {
    return skipOnFailedRead(event, source, readErrorMessage(parentError, parentStatus));
  }
  if (parent) {
    const { count, error, status } = await supabase
      .from("event_occurrences")
      .select("id", { count: "exact", head: true })
      .eq("event_id", parent.id);
    // A failed HEAD request has no body, so its `message` is "".
    if (error) return skipOnFailedRead(event, source, readErrorMessage(error, status));
    if (count && count > 0) return;
  }

  const answer = await askDate(OCCURRENCE_POLICY, source, event.raw_date_text, {
    title: event.title,
  });
  if (answer.kind !== "answered") return;

  // 🚨 Report a discarded answer. `outcomeFor` in deepseek.ts labels a call
  // `resolved` at confidence >= 70, so without this line a 70–79 answer reads
  // as a success in the digest while it is thrown away. That is how the gbtb
  // "Various Timings" call (11,243 tokens, 36% of the day's spend) looked fine
  // having persisted nothing.
  //
  // Only when this run paid for it: a stored rejection must not resurface every
  // day, as the decision was reported on the run that asked.
  if (answer.response && answer.confidence < APPLY_CONFIDENCE) {
    recordDateNeedsReview({
      title: event.title,
      source,
      rawText: event.raw_date_text,
      confidence: answer.confidence,
    });
  }

  if (answer.confidence < APPLY_CONFIDENCE || !answer.dates) return;
  event._pendingOccurrences = [answer.dates];
}
