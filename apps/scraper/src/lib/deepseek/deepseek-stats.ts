/**
 * In-memory counter for DeepSeek API calls during a single scraper run. The
 * audit pipeline persists it to `tmp/deepseek-stats.json` at end-of-run for the
 * report's "DeepSeek Calls" section.
 *
 * No-ops under SKIP_DEEPSEEK — the call sites in `lib/deepseek/deepseek.ts`,
 * `lib/category/category-fix.ts` and `lib/onsale/onsale-extract.ts` short-circuit before
 * reaching these functions.
 */
import { writeFileSync } from "node:fs";

import { sumReasoning } from "./reasoning-usage.js";

/**
 * Which pipeline made the call. `category` is per-BATCH (≤20 events), the others
 * are per-event.
 *
 * `learn` is phase-2 rule generation. It shares the date ENDPOINT but is a
 * different job with a different price: the 2026-08-14 fast run spent 15,402 of
 * sistic's 17,442 tokens on two learn calls, and because they were filed as
 * `date` the digest reported "Date (7 calls)" for what was really 2 extractions
 * plus 2 rule generations, blaming extraction for 88% of the source's bill.
 */
export type DeepSeekCallKind = "date" | "price" | "category" | "occurrence" | "learn" | "onsale";

/** resolved → confident enough to apply; low-confidence → answered but below
 *  the apply threshold; truncated → the `max_tokens` ceiling cut the answer
 *  off mid-generation (deterministic for this prompt — see
 *  `DeepSeekFailureKind`); failed → no usable answer for a TRANSPORT reason
 *  (HTTP error, timeout, network) or a body that isn't our schema.
 *
 *  `truncated` was split out of `failed` on 2026-09-05: two rows that day read
 *  `failed` at exactly the 800-token ceiling, which reads as "the provider let
 *  us down" when in fact we stopped paying mid-answer. */
export type DeepSeekCallOutcome = "resolved" | "low-confidence" | "truncated" | "failed";

/** Token cost of one call, normalised from the provider's
 * `usage.{prompt,completion,total}_tokens`. Absent when no usage block. */
export interface DeepSeekTokenUsage {
  prompt: number;
  completion: number;
  total: number;
  /**
   * Reasoning (chain-of-thought) tokens, a SUBSET of `completion`, read from
   * `usage.completion_tokens_details.reasoning_tokens`.
   *
   * Undefined when the provider sent no details block — deliberately distinct
   * from 0, which is a measurement meaning "it really did not think" (what a
   * `thinking: {type: "disabled"}` call reports).
   *
   * Recorded because it is the bill. A 10-event anchor batch on 2026-09-06
   * spent 8,887 completion tokens, 8,587 of them reasoning (96.6%) — so
   * `completion` alone cannot tell "wrote more" from "thought more", and only
   * the latter responds to disabling thinking. Its absence is why the category
   * bill doubling between 2026-08-31 and 2026-09-06 had to be reconstructed by
   * arithmetic instead of read off the digest.
   */
  reasoning?: number;
}

/** One row in the digest's "Calls by event" list. */
export interface DeepSeekCallRecord {
  source: string;
  kind: DeepSeekCallKind;
  /** Event title when the call site knows it; otherwise a raw-text excerpt
   * (for category batches, an "N events" label). */
  title: string;
  outcome: DeepSeekCallOutcome;
  /**
   * Tokens summed over EVERY HTTP attempt, not just the one that returned a
   * usable body — a transient 5xx / 429 can carry its own `usage` block (tokens
   * generated and billed before failing) and that spend used to be dropped.
   */
  usage?: DeepSeekTokenUsage;
  /**
   * HTTP requests this logical call cost (1 on first-try success, up to
   * `1 + DEEPSEEK_MAX_RETRIES` with retries). The provider bills per request, so
   * this is what reconciles the digest against the DeepSeek console: the
   * 2026-08-10 fast+slow digests reported 17 logical calls against 33 billed
   * requests, and only this field explains the gap.
   *
   * Optional so older `tmp/deepseek-stats.json` snapshots stay readable; treat
   * `undefined` as 1.
   */
  attempts?: number;
  /**
   * True when EVERY attempt aborted on the per-attempt timeout, so no response
   * body — hence no `usage` — ever arrived, though the requests were still
   * billed. Without this flag such a call is indistinguishable from a cheap
   * single-attempt call that merely omitted `usage`, which is how 15-21 wasted
   * requests per run stayed invisible.
   */
  timed_out?: boolean;
  /**
   * Titles of the events a BATCH call covered, in prompt order. Only category
   * calls set this — they are billed per batch, so `title` above is just an
   * "N events" label and the members were otherwise unnamed anywhere in the
   * digest. Without them an operator cannot tell a genuine mis-categorisation
   * from the same event being re-sent every run because its answer never got
   * cached (the class of bug that hid 247 of 278 uncached suspicious events).
   *
   * Optional so date/price calls and older `tmp/deepseek-stats.json` snapshots
   * stay valid.
   */
  batch_titles?: string[];
  /** Per-event source, index-aligned with `batch_titles`. A batch deliberately
   * mixes sources (hence the synthetic `category-batch` source on the row), so
   * without this the titles don't say which scraper to go fix. */
  batch_sources?: string[];
  /**
   * Per-event `source_id`, index-aligned with `batch_titles`. It is the
   * `deepseek_category_cache` key, so it is the only field that separates "this
   * event was re-sent because its answer never got cached" from "eventbrite
   * republished the same title under a fresh id". Entries may be individually
   * absent — a missing id must leave a gap, never shift its neighbours.
   */
  batch_source_ids?: (string | undefined)[];
  /**
   * True when a truncated first generation was re-asked at the raised ceiling
   * (see `DATE_MAX_TOKENS_ESCALATED`). Reported because it is the only thing
   * that explains a date row costing 3,200 tokens instead of ~600, and because
   * a run full of escalations means the base ceiling is set wrong.
   */
  escalated?: boolean;
  /**
   * Category batches only: whether this batch carried the anchor task.
   *
   * Until 2026-11-14 `partitionAnchorBatches` split anchor-needing events into
   * their own call because the anchor task cost more, and the digest printed
   * both lanes identically, so the gap was invisible. Batches are one queue now
   * (`chunkCategoryBatches`); the flag still says whether a row paid for anchors.
   *
   * The gap was ~4x while thinking mode was on (measured 2026-09-05: ~1,220
   * output tokens/event against ~292 plain). Since 2026-09-06 the batch sends
   * `thinking: {type: "disabled"}` and the gap is ~1.6x (31 vs 19), so this
   * flag now separates two similarly-priced lanes rather than a 4x one — still
   * worth printing, because a lane still explains a row's size.
   */
  anchor_lane?: boolean;
  /**
   * Set when a truncated anchor batch was re-asked without the anchor task.
   * Explains a doubled token count and tells the reader the classifications
   * survived but the `category_keywords` anchors were given up.
   */
  retried_without_anchor?: boolean;
}

/**
 * Why a learned rule did not get persisted.
 *
 * Kept distinct rather than collapsed into one "rejected" count because the
 * reasons call for opposite reactions. `failed-validation` / `no-rule` on sistic
 * prose is the EXPECTED steady state (CLAUDE.md: that prose is "largely one-off"),
 * whereas `unsafe-body` / `unsafe-regex` means the model emitted JS or a regex
 * that tried to escape its sandbox — rare, and worth looking at. A single counter
 * would hide the second among the first.
 */
export type LearnRejectReason =
  | "no-rule"
  | "unsafe-body"
  | "unsafe-regex"
  | "failed-validation"
  | "error";

/**
 * The verdict on one phase-2 rule-learning attempt.
 *
 * Separate from `DeepSeekCallRecord` because the two answer different questions
 * and are known at different times: the call record says what the request COST
 * (tokens, attempts) and is written inside `callDeepSeek`, while this says what
 * was BOUGHT and is only known after `learnRuleFromInlineCall` has run the
 * candidate past all three safety gates. Reporting cost alone is what let 15k
 * tokens a run read as success.
 */
export interface LearnOutcome {
  source: string;
  /** Event label, matching the `title` on the corresponding `learn` call row. */
  title: string;
  saved: boolean;
  /** Set when `saved` — the name the rule landed under in `date_format_rules`. */
  pattern_name?: string;
  /** Set when not `saved`. */
  reason?: LearnRejectReason;
}

/** Token aggregate for one (source, kind) pair. */
export interface DeepSeekTokenBucket extends DeepSeekTokenUsage {
  /** Calls that reported usage — NOT total calls (a usage-less call is
   * logged in `calls` but contributes nothing here). */
  calls: number;
}

export interface DeepSeekStats {
  date_calls_by_source: Record<string, number>;
  /**
   * Occurrence-backstop calls per source. Split out of
   * `date_calls_by_source` on 2026-09-05, where the digest's "calls by source"
   * table claimed gbtb had spent a DATE call when the cost belonged to the
   * occurrence backstop — `recordDateCall` is invoked unconditionally inside
   * `callDeepSeekWithFailure`, so every kind landed in the date bucket.
   * `token_usage_by_source` already split correctly, which is what exposed it.
   */
  occurrence_calls_by_source: Record<string, number>;
  /** Phase-2 rule-learning calls per source. Same misfiling, recorded once
   * before for this kind: on 2026-08-14 two learn calls filed as `date` blamed
   * extraction for 88% of sistic's bill. */
  learn_calls_by_source: Record<string, number>;
  /** Per-source count of deepseek_date_cache hits. NOT in total_api_calls (no
   * HTTP traffic). */
  date_cache_hits_by_source: Record<string, number>;
  category_batches: number;
  category_events: number;
  /** Per-source count of deepseek_category_cache hits. NOT in total_api_calls
   * (no HTTP traffic). */
  category_cache_hits_by_source: Record<string, number>;
  /**
   * Subset of `category_cache_hits_by_source` served by the normalised-title
   * FALLBACK (a sibling event's answer). Reported separately so reuse-by-
   * similarity is visible rather than blended into exact per-event hits.
   */
  category_cache_title_hits_by_source: Record<string, number>;
  /** Issue #6 — price calls per source (one call per event) */
  price_calls_by_source: Record<string, number>;
  /** #61 — thekallang ticket-release extraction calls per source. Counted in
   * `total_api_calls`: that total is computed here from the per-kind counters,
   * NOT from `recordCallDetail`, so a kind that only logs a call detail would
   * appear in the token table while the headline count under-reported spend. */
  onsale_calls_by_source: Record<string, number>;
  /** Per-source count of deepseek_onsale_cache hits. NOT in total_api_calls
   * (no HTTP traffic) — the mirror of the note above: counting these would
   * report spend that never happened. */
  onsale_cache_hits_by_source: Record<string, number>;
  total_api_calls: number;
  /**
   * Per-call log in call order — the digest's "Calls by event" list, the only
   * place calls that produced no fix (and so never appear in the auto-resolved /
   * price-fixed sections) are visible.
   *
   * Optional so pre-existing `DeepSeekStats` literals in tests and in
   * `scripts/generate-audit-report.ts` stay valid; `undefined` means "no call
   * log recorded".
   */
  calls?: DeepSeekCallRecord[];
  /** Token cost keyed `source -> kind -> bucket`. Category batches land under
   * the synthetic source `category-batch` (there is no single source for a
   * mixed batch). */
  token_usage_by_source?: Record<string, Partial<Record<DeepSeekCallKind, DeepSeekTokenBucket>>>;
  /** Sum over every call that reported usage. */
  total_tokens?: DeepSeekTokenUsage;
  /**
   * HTTP requests actually issued (sum of every call's `attempts`) — what the
   * provider bills. `total_api_calls` keeps its existing LOGICAL-call meaning
   * (the audit report reads it).
   *
   * When the two diverge the difference is retries **or ceiling escalations**,
   * and the digest attributes it by counting `escalated` rows — a call that
   * escalated issued exactly one extra generation. Reading the gap as "retries"
   * is what made the 2026-09-06 digest report `2 from retries` for two rows
   * that had in fact hit `DATE_MAX_TOKENS` and been answered at the raised
   * ceiling: the same number, the opposite remediation.
   */
  total_http_requests?: number;
  /**
   * Logical calls that burned every attempt on a timeout and returned nothing —
   * billed requests, no answer, so pure waste. The most actionable number in the
   * DeepSeek section.
   */
  timed_out_calls?: number;
  /** HTTP requests spent on those fully-timed-out calls. */
  timed_out_http_requests?: number;
  /**
   * One entry per phase-2 rule-learning attempt that actually spent a call.
   *
   * Optional so older `tmp/deepseek-stats.json` snapshots stay valid; `undefined`
   * and `[]` both mean "no learning to report" and render nothing.
   */
  learn_outcomes?: LearnOutcome[];
}

/** Synthetic source bucket for category batches, which mix events from
 * several sources in one API call. */
export const CATEGORY_BATCH_SOURCE = "category-batch";

let dateCallsBySource: Record<string, number> = {};
let occurrenceCallsBySource: Record<string, number> = {};
let learnCallsBySource: Record<string, number> = {};
let dateCacheHitsBySource: Record<string, number> = {};
let categoryBatches = 0;
let categoryEvents = 0;
let categoryCacheHitsBySource: Record<string, number> = {};
/** Subset of the above served by the normalised-title fallback. */
let categoryCacheTitleHitsBySource: Record<string, number> = {};
let priceCallsBySource: Record<string, number> = {};
let onsaleCallsBySource: Record<string, number> = {};
let onsaleCacheHitsBySource: Record<string, number> = {};
let calls: DeepSeekCallRecord[] = [];
let tokenUsageBySource: Record<string, Partial<Record<DeepSeekCallKind, DeepSeekTokenBucket>>> = {};
let totalTokens: DeepSeekTokenUsage = { prompt: 0, completion: 0, total: 0 };
let totalHttpRequests = 0;
let timedOutCalls = 0;
let timedOutHttpRequests = 0;
let learnOutcomes: LearnOutcome[] = [];

/**
 * Log one DeepSeek call with its triggering event and token cost, folding usage
 * into the per-(source, kind) aggregates.
 *
 * Called from the same sites as `recordDateCall` / `recordPriceCall` /
 * `recordCategoryCall` but AFTER the request returns, since outcome and usage are
 * only known then. Those plain counters stay separate so `total_api_calls` (and
 * the audit-report consumer reading it) keep their existing semantics.
 */
export function recordCallDetail(record: DeepSeekCallRecord): void {
  calls.push({ ...record, ...(record.usage ? { usage: { ...record.usage } } : {}) });

  // Billed-request accounting. Runs BEFORE the usage early-return below: a
  // fully-timed-out call has no usage block but is exactly the case we need
  // counted, since its requests were billed for nothing.
  const attempts = record.attempts ?? 1;
  totalHttpRequests += attempts;
  if (record.timed_out) {
    timedOutCalls += 1;
    timedOutHttpRequests += attempts;
  }

  const { usage } = record;
  if (!usage) return;

  const byKind = (tokenUsageBySource[record.source] ??= {});
  const bucket = (byKind[record.kind] ??= { calls: 0, prompt: 0, completion: 0, total: 0 });
  bucket.calls += 1;
  bucket.prompt += usage.prompt;
  bucket.completion += usage.completion;
  bucket.total += usage.total;
  // `reasoning` must be folded in HERE, not just carried on the call row. The
  // first cut of this field populated the row and left the aggregation alone,
  // so `category-fix.ts` and CLAUDE.md both told a reader to "check reasoning
  // in the digest" against a number the digest never had.
  Object.assign(bucket, sumReasoning(bucket.reasoning, usage.reasoning));

  totalTokens = {
    prompt: totalTokens.prompt + usage.prompt,
    completion: totalTokens.completion + usage.completion,
    total: totalTokens.total + usage.total,
    ...sumReasoning(totalTokens.reasoning, usage.reasoning),
  };
}

/**
 * Record what became of one phase-2 rule-learning attempt.
 *
 * Only called once a call has actually been spent — a candidate rejected by the
 * cheap `is_reusable` / confidence pre-gate never reaches DeepSeek, so it has no
 * cost to report and logging it would bury the paid rows among free skips.
 */
export function recordLearnOutcome(outcome: LearnOutcome): void {
  learnOutcomes.push({ ...outcome });
}

/**
 * Count one per-event call against its source.
 *
 * `kind` decides the bucket. It defaults to `"date"` so the many existing call
 * sites and test mocks that pass one argument keep their meaning; the name is
 * historical (this counted only date calls until 2026-09-05).
 */
export function recordDateCall(source: string, kind: DeepSeekCallKind = "date"): void {
  const bucket =
    kind === "occurrence"
      ? occurrenceCallsBySource
      : kind === "learn"
        ? learnCallsBySource
        : dateCallsBySource;
  bucket[source] = (bucket[source] ?? 0) + 1;
}

export function recordDateCacheHit(source: string): void {
  dateCacheHitsBySource[source] = (dateCacheHitsBySource[source] ?? 0) + 1;
}

export function recordCategoryCall(batchSize: number): void {
  categoryBatches += 1;
  categoryEvents += batchSize;
}

/**
 * Record a category-cache hit.
 *
 * `viaTitleKey` marks a hit served by the normalised-title FALLBACK — a
 * sibling event's answer rather than this event's own row. Counted in ADDITION
 * to the main total (so the headline number stays comparable to historical
 * digests) but tracked separately, because folding the two together would hide
 * how much of the cache is reuse-by-similarity, and would hide it silently if
 * title normalisation ever regressed.
 */
export function recordCategoryCacheHit(source: string, viaTitleKey = false): void {
  categoryCacheHitsBySource[source] = (categoryCacheHitsBySource[source] ?? 0) + 1;
  if (viaTitleKey) {
    categoryCacheTitleHitsBySource[source] = (categoryCacheTitleHitsBySource[source] ?? 0) + 1;
  }
}

export function recordPriceCall(source: string): void {
  priceCallsBySource[source] = (priceCallsBySource[source] ?? 0) + 1;
}

/** Record one on-sale extraction call that actually hit the DeepSeek API. */
export function recordOnSaleCall(source: string): void {
  onsaleCallsBySource[source] = (onsaleCallsBySource[source] ?? 0) + 1;
}

/** Record an on-sale answer served from `deepseek_onsale_cache` — zero cost. */
export function recordOnSaleCacheHit(source: string): void {
  onsaleCacheHitsBySource[source] = (onsaleCacheHitsBySource[source] ?? 0) + 1;
}

export function getStats(): DeepSeekStats {
  const sum = (m: Record<string, number>) => Object.values(m).reduce((a, b) => a + b, 0);
  // Every per-event bucket, so splitting `date` into date/occurrence/learn does
  // NOT change the headline the audit report reads. `onsale` (#61) joins the
  // same sum for the same reason: this total is computed HERE from the per-kind
  // counters, not from `recordCallDetail`, so a kind that only logged a call
  // detail would show in the token table while the headline under-reported.
  const perEventTotal =
    sum(dateCallsBySource) +
    sum(occurrenceCallsBySource) +
    sum(learnCallsBySource) +
    sum(priceCallsBySource) +
    sum(onsaleCallsBySource);
  return {
    date_calls_by_source: { ...dateCallsBySource },
    occurrence_calls_by_source: { ...occurrenceCallsBySource },
    learn_calls_by_source: { ...learnCallsBySource },
    date_cache_hits_by_source: { ...dateCacheHitsBySource },
    category_batches: categoryBatches,
    category_events: categoryEvents,
    category_cache_hits_by_source: { ...categoryCacheHitsBySource },
    category_cache_title_hits_by_source: { ...categoryCacheTitleHitsBySource },
    price_calls_by_source: { ...priceCallsBySource },
    onsale_calls_by_source: { ...onsaleCallsBySource },
    onsale_cache_hits_by_source: { ...onsaleCacheHitsBySource },
    total_api_calls: perEventTotal + categoryBatches,
    // Deep copies — a caller mutating the snapshot (or JSON-serialising it for
    // the audit sidecar) must not be able to reach back into live state.
    calls: calls.map((c) => ({ ...c, ...(c.usage ? { usage: { ...c.usage } } : {}) })),
    token_usage_by_source: Object.fromEntries(
      Object.entries(tokenUsageBySource).map(([source, byKind]) => [
        source,
        Object.fromEntries(Object.entries(byKind).map(([kind, b]) => [kind, { ...b! }])),
      ]),
    ),
    total_tokens: { ...totalTokens },
    total_http_requests: totalHttpRequests,
    timed_out_calls: timedOutCalls,
    timed_out_http_requests: timedOutHttpRequests,
    learn_outcomes: learnOutcomes.map((o) => ({ ...o })),
  };
}

export function resetStats(): void {
  dateCallsBySource = {};
  occurrenceCallsBySource = {};
  learnCallsBySource = {};
  dateCacheHitsBySource = {};
  categoryBatches = 0;
  categoryEvents = 0;
  categoryCacheHitsBySource = {};
  categoryCacheTitleHitsBySource = {};
  priceCallsBySource = {};
  onsaleCallsBySource = {};
  onsaleCacheHitsBySource = {};
  calls = [];
  tokenUsageBySource = {};
  totalTokens = { prompt: 0, completion: 0, total: 0 };
  totalHttpRequests = 0;
  timedOutCalls = 0;
  timedOutHttpRequests = 0;
  learnOutcomes = [];
}

export function dumpStats(path: string): void {
  writeFileSync(path, JSON.stringify(getStats(), null, 2));
}
