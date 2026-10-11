import { callDeepSeekWithFailure, callDeepSeek, type DeepSeekCallContext } from "./deepseek.js";
import {
  answerToCache,
  classifyCachedDate,
  TRUNCATED_CONFIDENCE,
} from "./deepseek-answer-policy.js";
import {
  getCachedDeepSeekDate,
  putCachedDeepSeekDate,
  type CachedDeepSeekDate,
} from "./deepseek-cache.js";
import {
  recordDateCacheHit,
  recordLearnOutcome,
  type LearnRejectReason,
} from "./deepseek-stats.js";
import { isCoveredByActiveRule, saveRule } from "./rule-engine.js";
import { validateRuleBeforePersist } from "./rule-validator.js";
import { isRuleBodySafe } from "./rule-safety.js";
import { isRegexPatternSafe } from "@sg-today/rule-safety";
import type { DeepSeekResponse } from "@sg-today/types";

// Issue #8 — tiered confidence thresholds.
//   * RESOLVE: minimum confidence to apply the extracted date/time to the event.
//     Below this, the event stays in needs_review and no rule is saved.
//   * ACTIVATE: minimum confidence (combined with is_reusable=true) for the
//     learned rule to be saved with is_active=true. Otherwise the rule is still
//     persisted but with is_active=false so admins can spot-check / promote it.
const CONFIDENCE_THRESHOLD_RESOLVE = 70;
const CONFIDENCE_THRESHOLD_ACTIVATE = 80;

export interface AutoFixResult {
  resolved: boolean;
  ruleSaved: boolean;
  ruleSavedActive: boolean;
  ruleSaveError: string | null;
  startTime: string | null;
  endTime: string | null;
  deepseekResponse: DeepSeekResponse | null;
  /**
   * An answer exists for this raw text — FRESH or FROM CACHE — even if it
   * carries no date.
   *
   * Split from `deepseekResponse !== null`, which callers used as a proxy for
   * it. That proxy was correct only while negative answers were never cached:
   * the cached branch has always returned `deepseekResponse: null` (there is no
   * response object to replay), so the moment a "no single date" answer became
   * cacheable, `applyDateAutoFix` would have read the cache hit as "no call
   * happened" and stopped queueing the event for review. The event would have
   * vanished from the digest's needs-review count while still sitting in
   * /admin/review — a reporting regression caused entirely by a caching fix.
   *
   * False for a truncation: we asked, twice, and got nothing to answer with.
   */
  answered: boolean;
  /** Confidence of that answer, fresh or cached; null when there is none. Lets
   * the caller report the same number whether or not a call was spent. */
  confidence: number | null;
}

export async function processAutoFix(
  source: string,
  rawText: string,
  /** Event context for the digest's per-event DeepSeek call log. Optional —
   * callers with no event in hand fall back to a raw-text excerpt label. */
  ctx?: DeepSeekCallContext,
): Promise<AutoFixResult> {
  // Cross-cron answer cache (deepseek_date_cache). When a previous scrape
  // already asked DeepSeek about this exact (source, raw_text) and got a
  // confident answer, return it without burning another HTTP call. Errors
  // here are non-fatal — fall through to a fresh DeepSeek request so a
  // transient Supabase blip doesn't break the autofix path.
  let cached: CachedDeepSeekDate | null = null;
  try {
    cached = await getCachedDeepSeekDate(source, rawText);
  } catch (err) {
    console.warn(
      `[autofix] deepseek_date_cache read failed for ${source}, falling through:`,
      err instanceof Error ? err.message : String(err),
    );
  }

  /** Persist whatever the shared policy allows. Best-effort: the date is
   * already decided, so a cache-write blip costs a future call, not this one. */
  const remember = async (row: ReturnType<typeof answerToCache>): Promise<void> => {
    if (!row) return;
    try {
      await putCachedDeepSeekDate(source, rawText, row);
    } catch (err) {
      console.warn(
        `[autofix] deepseek_date_cache write failed for ${source}:`,
        err instanceof Error ? err.message : String(err),
      );
    }
  };

  if (cached) {
    recordDateCacheHit(source);
    return {
      resolved: cached.startTime != null,
      ruleSaved: false,
      ruleSavedActive: false,
      ruleSaveError: null,
      startTime: cached.startTime,
      endTime: cached.endTime,
      deepseekResponse: null,
      // A cached row with no date IS an answer ("this prose names no single
      // day") unless it is the unanswerable marker the truncation path writes,
      // which is the only writer of TRUNCATED_CONFIDENCE.
      answered: classifyCachedDate(cached) === "answer" || cached.confidence > TRUNCATED_CONFIDENCE,
      confidence: cached.confidence,
    };
  }

  // PHASE 1 — extraction only (no rule generation). This is the call that
  // decides whether the event gets a date at all, so it must stay cheap and
  // fast. Bundling rule generation here used to make it time out at 30s and
  // lose the date too; see the header of tests/lib/auto-fix-two-phase.test.ts
  // for the measured before/after.
  const { response, failure } = await callDeepSeekWithFailure(source, rawText, ctx);

  if (!response) {
    // A prompt that truncated at BOTH the base and the escalated ceiling has
    // been shown unanswerable within any sane budget, and that verdict is
    // deterministic for this raw text — so it is cacheable, and caching it is
    // what stops the daily re-bill. Deliberately narrow: `failure` is only
    // `truncated` after the escalation in `callDeepSeekWithFailure` also
    // truncated. Every other kind (http / timeout / network / unparseable) is
    // transport or drift and must stay uncached, or one bad afternoon would
    // freeze an event's date out of the site for CACHE_TTL_DAYS.
    await remember(answerToCache({ response: null, failure }));
    return {
      resolved: false,
      ruleSaved: false,
      ruleSavedActive: false,
      ruleSaveError: null,
      startTime: null,
      endTime: null,
      deepseekResponse: null,
      answered: false,
      confidence: null,
    };
  }

  const { extracted, is_reusable, confidence } = response;

  if (confidence >= CONFIDENCE_THRESHOLD_RESOLVE && extracted.start_date) {
    const startTime = extracted.start_time
      ? `${extracted.start_date}T${extracted.start_time}:00+08:00`
      : `${extracted.start_date}T00:00:00+08:00`;

    const endTime =
      extracted.end_date && extracted.end_time
        ? `${extracted.end_date}T${extracted.end_time}:00+08:00`
        : extracted.end_date
          ? `${extracted.end_date}T00:00:00+08:00`
          : null;

    // PHASE 2 — rule learning, best-effort. Only worth a second HTTP call when
    // phase 1 judged the format REUSABLE and was confident enough for the rule
    // to be activated; a one-off format or a borderline (70-79) answer would
    // only ever produce an inactive rule, which is not worth the tokens or the
    // timeout risk.
    //
    // BEHAVIOUR CHANGE: previously every response carrying a `rule` was
    // persisted, so one-off / borderline candidates landed as is_active=false
    // for admins to promote via /admin/rules. Those are no longer learned. The
    // trade is deliberate — generating them is exactly what pushed the single
    // call past 30s and cost the DATE as well, and an inactive rule that nobody
    // promotes has no effect on extraction.
    //
    // Failure here is contained: `rule` stays null, the date from phase 1 is
    // already committed below, and the next scrape gets another chance.
    // Gate on `rule_feasible` — "could a regex + short function express this
    // format" — rather than `is_reusable` — "is this format consistent". A format
    // can be perfectly consistent and still inexpressible (date in an adjacent
    // field, year implied by context, a weekday named with no date), which answers
    // is_reusable=true and then returns no rule, or one that cannot survive
    // validateRuleBeforePersist. Both outcomes spend the call first.
    //
    // This is the ONLY gate that can decline before the money is gone: every other
    // one (isRuleBodySafe, isRegexPatternSafe, validateRuleBeforePersist) runs on a
    // response we have already paid for. It is the model's own optimistic
    // self-assessment, so it reduces waste rather than eliminating it — the three
    // post-call safety gates stay mandatory and unchanged, because a learned
    // extract_function is executed by tryRules on every subsequent scrape.
    //
    // Absent (not false) falls back to `is_reusable`: a response from an older
    // deployed prompt carries no such field, and treating absent as false would
    // silently stop ALL rule learning for as long as a stale prompt were live.
    const feasible = response.rule_feasible ?? is_reusable;
    // ...and only when no active rule already parses this text: a rule learned
    // for covered text is a clone (see `isCoveredByActiveRule`). Callers reach
    // here for reasons a date rule cannot fix — sportshub applies a pipeline
    // result only when it carries a clock time, so "13 Oct 2026" arrives covered
    // or not. A failed check falls back to learning, the previous behaviour.
    const coveredAlready =
      feasible && confidence >= CONFIDENCE_THRESHOLD_ACTIVATE
        ? await Promise.resolve()
            .then(() => isCoveredByActiveRule(source, rawText))
            .catch((err: unknown) => {
              console.warn(
                `[autofix] rule coverage check failed for ${source}, learning anyway:`,
                err instanceof Error ? err.message : String(err),
              );
              return false;
            })
        : false;
    if (coveredAlready) {
      console.log(
        `[autofix] ${source}: an active rule already parses this text — not learning a clone`,
      );
    }
    const wantRule = feasible && confidence >= CONFIDENCE_THRESHOLD_ACTIVATE && !coveredAlready;
    // Keep the RESPONSE, not just `.rule`. A null response means `callDeepSeek`
    // short-circuited before issuing any request (SKIP_DEEPSEEK=1, missing API
    // key), whereas a response object with `rule: null` means a call was spent and
    // produced nothing. Collapsing both to null via `?.rule ?? null` made those
    // indistinguishable, which would report a phantom rejection for a call that
    // never happened.
    const learnResponse = wantRule
      ? await callDeepSeek(source, rawText, { ...ctx, learnRule: true })
      : null;
    const rule = learnResponse?.rule ?? null;

    // I8: replay the candidate against ≥2 historical raw_date_text samples
    // for the same source BEFORE persisting. Catches the P0c failure mode
    // where DeepSeek confidently learns a rule that mis-derives time
    // (returns "00:00") even though it extracts the date correctly.
    let ruleSaved = false;
    let ruleSavedActive = false;
    let ruleSaveError: string | null = null;
    /**
     * Digest verdict for this phase-2 attempt, mirroring the sistic path in
     * `inline-rule-learning.ts`.
     *
     * Reported here as well as there because this is the higher-VOLUME learn call
     * site — `applyDateAutoFix` routes every source through `processAutoFix`,
     * while the inline helper covers sistic alone. Reporting only sistic left the
     * digest contradicting itself: the "incl. N rule-learning" count comes off the
     * call `kind`, which `callDeepSeek` stamps for BOTH sites, so a slow-group run
     * printed a learn count with no "Rule learning" section beneath it, and a
     * mixed run printed two numbers that disagreed.
     *
     * `reason` uses the SAME vocabulary as the inline path — two spellings for one
     * rejection would defeat grouping them in the digest.
     */
    const reportLearn = (
      saved: boolean,
      extra: { pattern_name?: string; reason?: LearnRejectReason },
    ) => {
      try {
        recordLearnOutcome({ source, title: ctx?.title ?? rawText.slice(0, 60), saved, ...extra });
      } catch (err) {
        // Swallowed so telemetry cannot disturb the date phase 1 already committed
        // — but logged, because a silent catch here means learning stops being
        // reported with no signal anywhere.
        console.warn(
          `[autofix] recordLearnOutcome failed for ${source}:`,
          err instanceof Error ? err.message : String(err),
        );
      }
    };
    // A phase-2 call was spent but produced nothing. Gated on `learnResponse`, not
    // `wantRule`: the pre-gate skip and a short-circuited call both spend nothing
    // and so have no cost to report.
    if (learnResponse && !rule) reportLearn(false, { reason: "no-rule" });
    if (rule) {
      // Phase 2 only runs when both conditions held, so an accepted rule is
      // always active — kept as a named value for the saveRule call below.
      const shouldBeActive = true;
      // SECURITY: reject bodies that reference host-escape tokens (process,
      // require, fetch, Function, …) before they ever reach the DB, since the
      // executor (rule-engine.tryRules) will run them on every scrape. The
      // vm sandbox is the runtime backstop; this stops persistence up front.
      if (!isRuleBodySafe(rule.extract_function)) {
        ruleSaveError = "rule rejected by isRuleBodySafe (unsafe extract_logic body)";
        reportLearn(false, { reason: "unsafe-body" });
      } else if (!isRegexPatternSafe(rule.regex_pattern)) {
        // Gate the regex on WRITE too, not just at execute time (H3): a
        // ReDoS-prone pattern that slips past a future read-side change would
        // otherwise persist and hang `regex.test()` on the scraper main thread.
        ruleSaveError = "rule rejected by isRegexPatternSafe (ReDoS-prone regex_pattern)";
        reportLearn(false, { reason: "unsafe-regex" });
      } else {
        const passesValidation = await validateRuleBeforePersist(source, rule);
        if (!passesValidation) {
          ruleSaveError = "rule rejected by validateRuleBeforePersist (I8)";
          reportLearn(false, { reason: "failed-validation" });
          // Rule write skipped; event itself is still resolved using the
          // DeepSeek extracted timestamp. Next scrape gets another chance.
        } else {
          try {
            await saveRule(source, rule, { is_active: shouldBeActive });
            ruleSaved = true;
            ruleSavedActive = shouldBeActive;
            reportLearn(true, { pattern_name: rule.pattern_name });
          } catch (err) {
            ruleSaveError = err instanceof Error ? err.message : String(err);
            console.error(`[autofix] saveRule failed for ${source}:`, ruleSaveError);
            reportLearn(false, { reason: "error" });
          }
        }
      }
    }

    // Cache the answer so the next cron tick with identical raw_text
    // can skip DeepSeek entirely. Gate on ACTIVATE threshold (≥80) so
    // 70-79 borderline answers don't poison the cache. Cache write
    // errors are non-fatal — log and continue.
    await remember(answerToCache({ response, startTime, endTime }));

    return {
      resolved: true,
      ruleSaved,
      ruleSavedActive,
      ruleSaveError,
      startTime,
      endTime,
      deepseekResponse: response,
      answered: true,
      confidence,
    };
  }

  // The model answered, and the answer carries no usable date — either it named
  // no day ("Multiple dates") or it was not confident enough. Cache the FORMER,
  // under the same ACTIVATE gate the dated write uses: a 95-confidence "this
  // prose names no single day" is a durable fact about the string, while a
  // borderline one would freeze a recoverable miss for 60 days.
  //
  // This is the write that was missing. `deepseek_date_cache` held 125 rows and
  // zero null-start_time rows on 2026-09-05 because every writer sat inside the
  // dated branch above.
  await remember(answerToCache({ response }));

  return {
    resolved: false,
    ruleSaved: false,
    ruleSavedActive: false,
    ruleSaveError: null,
    startTime: null,
    endTime: null,
    deepseekResponse: response,
    answered: true,
    confidence,
  };
}
