import { callDeepSeek, type DeepSeekCallContext } from "./deepseek.js";
import {
  getCachedDeepSeekDate,
  putCachedDeepSeekDate,
  type CachedDeepSeekDate,
} from "./deepseek-cache.js";
import { recordDateCacheHit } from "./deepseek-stats.js";
import { saveRule } from "./rule-engine.js";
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
    };
  }

  // PHASE 1 — extraction only (no rule generation). This is the call that
  // decides whether the event gets a date at all, so it must stay cheap and
  // fast. Bundling rule generation here used to make it time out at 30s and
  // lose the date too; see the header of tests/lib/auto-fix-two-phase.test.ts
  // for the measured before/after.
  const response = await callDeepSeek(source, rawText, ctx);

  if (!response) {
    return {
      resolved: false,
      ruleSaved: false,
      ruleSavedActive: false,
      ruleSaveError: null,
      startTime: null,
      endTime: null,
      deepseekResponse: null,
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
    const wantRule = is_reusable && confidence >= CONFIDENCE_THRESHOLD_ACTIVATE;
    const rule = wantRule
      ? ((await callDeepSeek(source, rawText, { ...ctx, learnRule: true }))?.rule ?? null)
      : null;

    // I8: replay the candidate against ≥2 historical raw_date_text samples
    // for the same source BEFORE persisting. Catches the P0c failure mode
    // where DeepSeek confidently learns a rule that mis-derives time
    // (returns "00:00") even though it extracts the date correctly.
    let ruleSaved = false;
    let ruleSavedActive = false;
    let ruleSaveError: string | null = null;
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
      } else if (!isRegexPatternSafe(rule.regex_pattern)) {
        // Gate the regex on WRITE too, not just at execute time (H3): a
        // ReDoS-prone pattern that slips past a future read-side change would
        // otherwise persist and hang `regex.test()` on the scraper main thread.
        ruleSaveError = "rule rejected by isRegexPatternSafe (ReDoS-prone regex_pattern)";
      } else {
        const passesValidation = await validateRuleBeforePersist(source, rule);
        if (!passesValidation) {
          ruleSaveError = "rule rejected by validateRuleBeforePersist (I8)";
          // Rule write skipped; event itself is still resolved using the
          // DeepSeek extracted timestamp. Next scrape gets another chance.
        } else {
          try {
            await saveRule(source, rule, { is_active: shouldBeActive });
            ruleSaved = true;
            ruleSavedActive = shouldBeActive;
          } catch (err) {
            ruleSaveError = err instanceof Error ? err.message : String(err);
            console.error(`[autofix] saveRule failed for ${source}:`, ruleSaveError);
          }
        }
      }
    }

    // Cache the answer so the next cron tick with identical raw_text
    // can skip DeepSeek entirely. Gate on ACTIVATE threshold (≥80) so
    // 70-79 borderline answers don't poison the cache. Cache write
    // errors are non-fatal — log and continue.
    if (confidence >= CONFIDENCE_THRESHOLD_ACTIVATE) {
      try {
        await putCachedDeepSeekDate(source, rawText, {
          startTime,
          endTime,
          confidence,
        });
      } catch (err) {
        console.warn(
          `[autofix] deepseek_date_cache write failed for ${source}:`,
          err instanceof Error ? err.message : String(err),
        );
      }
    }

    return {
      resolved: true,
      ruleSaved,
      ruleSavedActive,
      ruleSaveError,
      startTime,
      endTime,
      deepseekResponse: response,
    };
  }

  return {
    resolved: false,
    ruleSaved: false,
    ruleSavedActive: false,
    ruleSaveError: null,
    startTime: null,
    endTime: null,
    deepseekResponse: response,
  };
}
