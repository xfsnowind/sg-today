/**
 * Inline DeepSeek autofix helpers — there is no post-scrape cron; DeepSeek runs
 * during the scrape so `applyDateAutoFix` / `applyPriceAutoFix` fix the event
 * in-memory before `upsertEvents`.
 *
 * `applyOccurrenceAutoFix` has a different call site: it runs from INSIDE
 * `upsertEvents`, because the recurring-event post-loop reads
 * `_pendingOccurrences` *after* `upsertEvents` returns.
 *
 * All three go through the scrape-session dedup map so parallel events with
 * identical raw text share one DeepSeek HTTP call.
 */

import type { ScraperEvent } from "@sg-today/types";
import { processAutoFix } from "./auto-fix.js";
import { PRICE_ASK_TTL_DAYS, processPriceAutoFix } from "./price-auto-fix.js";
import { callDeepSeekWithFailure } from "./deepseek.js";
import { getCachedDeepSeekDate, putCachedDeepSeekDate } from "./deepseek-cache.js";
import { answerToCache } from "./deepseek-answer-policy.js";
import { fromISO, SGT, sgtDate } from "./sgt-time.js";
import { dedupedDeepSeekCall } from "./scrape-session-dedup.js";
import { supabase } from "./supabase.js";
import { recordDateAutoResolved, recordDateNeedsReview, recordPriceFix } from "./autofix-buffer.js";
import { recordStructureWarning } from "./structure-warnings.js";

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
  // the row stayed in the table. See inline-autofix-cached-negative.test.ts.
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

/**
 * Apply DeepSeek price autofix to an event whose hardcoded price extractor and
 * `tryPricePatterns` both missed. The caller passes the price-relevant prose
 * snippet. Mutates the event in place:
 *
 *   - confident answer (`resolved=true`, `price !== null`):
 *       writes price_min / price_max / currency / is_free
 *   - DeepSeek replied but with low confidence (`deepseekResponse !== null`,
 *     `resolved=false`): no-op (event keeps its null prices; future scrape
 *     re-attempts)
 *   - DeepSeek short-circuited (SKIP_DEEPSEEK or no API key →
 *     `deepseekResponse === null`): no-op
 *   - empty / undefined snippet: no-op
 *
 * Dedup key `(\`price:${source}\`, snippet)`. The `price:` prefix keeps this
 * namespace separate from `applyDateAutoFix`'s inside the shared
 * `scrape-session-dedup` map, so a byte-identical date string and price snippet
 * can never collide and return the wrong-typed cached promise.
 */
/**
 * Whether `events.price_asked_at` exists in the deployed schema.
 *
 * VERIFIED against production 2026-08-11: an upsert carrying an unknown column
 * does NOT degrade gracefully — PostgREST rejects the whole request ("Could not
 * find the 'price_asked_at' column of 'events' in the schema cache") and
 * `upsertEvents` throws on that error, losing the ENTIRE batch. So this code must
 * ship able to run against the pre-migration schema: set
 * `PRICE_ASKED_COLUMN=0` until `20260811000000_add_price_asked_at.sql` is
 * applied. Defaults to ON, because the steady state is "migration applied" and a
 * silent default-off would quietly restore the repeat billing.
 */
function priceAskedColumnEnabled(): boolean {
  const flag = process.env.PRICE_ASKED_COLUMN;
  return flag !== "0" && flag !== "false";
}

/** True when we already asked DeepSeek about THIS snippet recently enough. */
function alreadyAsked(event: ScraperEvent, snippet: string): boolean {
  // With the column disabled the stamp can never round-trip, so honouring one
  // would suppress on a value that will never persist.
  if (!priceAskedColumnEnabled()) return false;
  if (!event.price_asked_at) return false;
  // A different snippet is a different question — the source page was edited, so
  // the previous verdict no longer applies.
  if (event.raw_price_text && event.raw_price_text !== snippet) return false;
  const askedAt = new Date(event.price_asked_at).getTime();
  // An unparseable stamp must not suppress forever.
  if (Number.isNaN(askedAt)) return false;
  return Date.now() - askedAt <= PRICE_ASK_TTL_DAYS * 86_400_000;
}

export async function applyPriceAutoFix(
  event: ScraperEvent,
  source: string,
  snippet: string,
): Promise<void> {
  if (!snippet) return;

  // Already asked about this exact prose: skip the call entirely. Without this
  // state a confident-but-ONE-SIDED answer (min null, max 15000) left the event
  // byte-identical, so the same visitsg card was re-answered on two consecutive
  // slow runs at ~2,900 tokens each.
  if (alreadyAsked(event, snippet)) return;

  // Snapshot pre-patch values so the digest can render an "old -> new" delta.
  const oldPrice = {
    min: event.price_min ?? null,
    max: event.price_max ?? null,
    isFree: event.is_free ?? false,
  };

  let isOriginator = false;
  const result = await dedupedDeepSeekCall(`price:${source}`, snippet, () => {
    isOriginator = true;
    return processPriceAutoFix(source, snippet, { title: event.title });
  });

  // Record that we asked, whichever way the answer went — an UNUSABLE answer is
  // exactly the one that used to be re-asked forever, so suppressing only the
  // successful ones would leave the loop intact. Mutated in place like the price
  // fields, so the pending upsertEvents carries it (no extra round-trip). The
  // snippet goes with it: `raw_price_text` exists for precisely this ("prose the
  // hardcoded extractor could not parse"), and storing it lets a reader see WHAT
  // was unparseable rather than only that something was.
  //
  // A TRUNCATED answer is stamped too: the same snippet overruns the same
  // ceiling every run, so re-asking only re-buys ~4000 tokens of nothing.
  // NOT stamped for any other null (SKIP_DEEPSEEK / no API key / 403 /
  // timeout): nothing was learned, and a retry may work.
  if (result.deepseekResponse !== null || result.truncated) {
    // `raw_price_text` is a pre-existing column, so it is always safe to write.
    event.raw_price_text = snippet;
    if (priceAskedColumnEnabled()) event.price_asked_at = new Date().toISOString();
  }

  if (result.resolved && result.price) {
    event.price_min = result.price.min;
    event.price_max = result.price.max;
    event.currency = result.price.currency;
    event.is_free = result.price.isFree;
    recordPriceFix({
      title: event.title,
      source,
      oldPrice,
      newPrice: {
        min: result.price.min,
        max: result.price.max,
        currency: result.price.currency,
      },
      ruleSaved: isOriginator && result.ruleSaved,
      ruleSaveError: isOriginator ? (result.ruleSaveError ?? undefined) : undefined,
    });
  }
  // Low-confidence or short-circuit: leave the event untouched. With no
  // post-scrape cron there is nothing to "save the snippet for", so we don't
  // write raw_price_text.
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
/**
 * `(SGT date, HH:MM)` → an ISO instant for the `timestamptz` cache column.
 * Null unless both halves are present: a time with no date cannot be an
 * instant, and inventing one is how "10:00" became "today at 10:00".
 */
function sgtInstant(date?: string | null, time?: string | null): string | null {
  if (!date || !time) return null;
  return `${date}T${time}:00+08:00`;
}

/** The inverse: an ISO instant → its SGT clock time, or null. */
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
    return skipOnFailedRead(event, source, parentError.message || `HTTP ${parentStatus}`);
  }
  if (parent) {
    // The latest stored day rides along with the count. Only a day from today
    // on still renders the event (the site reads `date >= today`), so only that
    // keeps persistPendingOccurrences from demoting it (#403).
    const { data, count, error, status } = await supabase
      .from("event_occurrences")
      .select("date", { count: "exact" })
      .eq("event_id", parent.id)
      .order("date", { ascending: false })
      .limit(1);
    // A failed request can come back with no body, so its `message` is "".
    if (error) return skipOnFailedRead(event, source, error.message || `HTTP ${status}`);
    if (count && count > 0) {
      const latest: string | undefined = data?.[0]?.date;
      if (latest && latest >= sgtDate(new Date().toISOString())) {
        event._hasUpcomingStoredOccurrences = true;
      }
      return;
    }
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
    const row = answerToCache({
      response: fresh?.response ?? null,
      failure: fresh?.failure,
      floor: 0,
      // Stored as INSTANTS, because the column is `timestamptz`. Storing the
      // bare "10:00" the model returns is accepted by Postgres (it means today
      // at 10:00) and is silently the wrong row — the defect had simply never
      // fired, since no `occurrence:*` row had ever been written.
      startTime: sgtInstant(
        fresh?.response?.extracted.start_date,
        fresh?.response?.extracted.start_time,
      ),
      endTime: sgtInstant(
        fresh?.response?.extracted.start_date,
        fresh?.response?.extracted.end_time,
      ),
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
