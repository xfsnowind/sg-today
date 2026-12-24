/**
 * The occurrence backstop: one session from DeepSeek for a recurring event whose
 * schedule text gave none. It runs INSIDE `upsertEvents`, because the scraper
 * reads `_pendingOccurrences` only after `upsertEvents` returns.
 */
import { readErrorMessage } from "@sg-today/supabase-client";
import { formatSgtIso, type ScraperEvent } from "@sg-today/types";
import { callDeepSeekWithFailure } from "../deepseek/deepseek.js";
import { getCachedDeepSeekDate, putCachedDeepSeekDate } from "../deepseek/deepseek-cache.js";
import { answerToCache } from "../deepseek/deepseek-answer-policy.js";
import { fromISO, SGT } from "../dates/sgt-time.js";
import { dedupedDeepSeekCall } from "../run/scrape-session-dedup.js";
import { supabase } from "../store/supabase.js";
import { recordDateNeedsReview } from "../autofix/autofix-buffer.js";
import { recordStructureWarning } from "../health/structure-warnings.js";

/** An ISO instant → its SGT clock time, or null. */
function sgtClockTime(iso: string | null): string | null {
  if (!iso) return null;
  const dt = fromISO(iso);
  return dt.isValid ? dt.setZone(SGT).toFormat("HH:mm") : null;
}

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
 *   - DeepSeek returns null (SKIP_DEEPSEEK / no API key): no-op
 *   - DeepSeek confidence < 80: no-op (occurrence backstop is stricter
 *     than date autofix's RESOLVE=70 — a wrong single occurrence is
 *     more visible to users than a wrong start_time on the parent row)
 *   - DeepSeek answer has no `start_date`: no-op
 *
 * Dedup key namespaced as `occurrence:${source}` because both helpers can run
 * for the same `(source, raw_date_text)` pair yet need separate calls:
 * `applyDateAutoFix` goes through `processAutoFix` (saves date_format_rules)
 * while this calls `callDeepSeekWithFailure` directly (no rule save).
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

  // 🚨 Cross-run answer cache. This path used to call DeepSeek DIRECTLY with no
  // cache at all — `dedupedDeepSeekCall` is in-process only ("Dedup is
  // intentionally NOT persistent across cron ticks"), so it collapses repeats
  // within one run and nothing across days.
  //
  // The expensive band is 70–79: too low for the gate below to apply, and
  // previously never stored, so every scrape re-asked and re-paid forever.
  // Measured 2026-09-04: one gbtb event ("Various Timings" across a 39-day
  // span) burned 11,243 tokens, scored in that band, was discarded, and left
  // no cache row. That is precisely the failure CLAUDE.md names — caching only
  // the answers you ACCEPT is the bug that re-billed 89% of suspicious events
  // every run. So the write below is unconditional on confidence.
  //
  // The key is namespaced `occurrence:${source}` (same prefix the in-process
  // dedup uses) so a rejected occurrence answer can never be served to the
  // date path, which applies at a LOWER threshold (70) and would accept it.
  const cacheKey = `occurrence:${source}`;
  const cached = await getCachedDeepSeekDate(cacheKey, event.raw_date_text).catch((err) => {
    // Best-effort: a Supabase blip must not stop the backstop, only cost a call.
    console.warn(
      `[occurrence-autofix] cache read failed for ${source} (continuing):`,
      err instanceof Error ? err.message : String(err),
    );
    return null;
  });

  // `callDeepSeekWithFailure` rather than `callDeepSeek`: the REASON there is no
  // answer decides whether it can be remembered. Without it, the 800-token
  // ceiling added on 2026-09-04 turned this event's answer into a bare `null`,
  // the write below (then `if (!cached && result)`) stored nothing, and the same
  // 1,293 tokens were queued to be spent again every run — the ceiling fix and
  // the caching fix, shipped the same day, cancelling each other out.
  const fresh = cached
    ? null
    : await dedupedDeepSeekCall(cacheKey, event.raw_date_text, () =>
        // kind: "occurrence" — this reuses the date endpoint, but the digest must
        // attribute the cost to the occurrence backstop, not to date extraction.
        callDeepSeekWithFailure(source, event.raw_date_text!, {
          title: event.title,
          kind: "occurrence",
        }),
      );

  const result = cached
    ? {
        extracted: {
          start_date: cached.occurrenceDates?.[0] ?? null,
          // Back to a clock time. `deepseek_date_cache.start_time` is
          // `timestamptz`, so what comes back is an instant with an offset
          // ("2026-10-22T02:00:00+00:00"), while an occurrence row wants
          // "10:00". Replaying the raw column value put a full timestamp into
          // `_pendingOccurrences[].start_time` — see the round-trip cases in
          // occurrence-backstop-truncation.test.ts.
          start_time: sgtClockTime(cached.startTime),
          end_time: sgtClockTime(cached.endTime),
        },
        confidence: cached.confidence,
      }
    : (fresh?.response ?? null);

  // Store BEFORE the gate, so a rejected answer is paid for exactly once.
  // `floor: 0` keeps 386a8a8f's deliberate choice to cache the 70-79 band here:
  // this path applies at 80, so that band is spend that buys nothing and would
  // otherwise recur daily.
  if (!cached) {
    const answer = fresh?.response?.extracted;
    const day = answer?.start_date;
    const row = answerToCache({
      response: fresh?.response ?? null,
      failure: fresh?.failure,
      floor: 0,
      // Stored as INSTANTS, because the column is `timestamptz`. Storing the
      // bare "10:00" the model returns is accepted by Postgres (it means today
      // at 10:00) and is silently the wrong row — the defect had simply never
      // fired, since no `occurrence:*` row had ever been written. A time
      // without a day is no instant.
      startTime: day && answer?.start_time ? formatSgtIso(day, answer.start_time) : null,
      endTime: day && answer?.end_time ? formatSgtIso(day, answer.end_time) : null,
      ...(fresh?.response
        ? {
            occurrenceDates: fresh.response.extracted.start_date
              ? [fresh.response.extracted.start_date]
              : null,
          }
        : {}),
    });
    if (row) {
      await putCachedDeepSeekDate(cacheKey, event.raw_date_text, row).catch((err) => {
        console.warn(
          `[occurrence-autofix] cache write failed for ${source} (continuing):`,
          err instanceof Error ? err.message : String(err),
        );
      });
    }
  }

  // 🚨 Report a discarded answer. `outcomeFor` in deepseek.ts labels a call
  // `resolved` at confidence >= 70, justified by its comment on the grounds
  // that a stricter call site's "accept/reject decision is already visible in
  // the auto-resolved / needs-review sections". That was true of
  // `applyDateAutoFix`, which records both — but this function recorded
  // NEITHER, so an answer in the 70–79 band printed `resolved` in the digest
  // while being silently thrown away. That is how the gbtb "Various Timings"
  // call (11,243 tokens, 36% of the day's spend) read as a success having
  // persisted nothing.
  //
  // Deliberately an ADD rather than changing `outcomeFor`: that floor is
  // intentional, covered by tests, and correct on its own terms. What was
  // missing is this path feeding the buffer the date path already feeds, which
  // is what makes the existing "Needs review" line honest.
  //
  // Only on a FRESH call: a cached rejection must not resurface every day, as
  // the decision was reported on the run that actually paid for it.
  if (!cached && result && result.confidence < 80) {
    recordDateNeedsReview({
      title: event.title,
      source,
      rawText: event.raw_date_text,
      confidence: result.confidence,
    });
  }

  if (!result || result.confidence < 80 || !result.extracted.start_date) return;

  event._pendingOccurrences = [
    {
      date: result.extracted.start_date,
      start_time: result.extracted.start_time ?? null,
      end_time: result.extracted.end_time ?? null,
    },
  ];
}
