/**
 * In-memory counter for DeepSeek API calls during a single scraper run.
 *
 * Audit pipeline reads this at end-of-run and persists to
 * `tmp/deepseek-stats.json`, which the report generator picks up to render
 * a "DeepSeek Calls" section.
 *
 * Counters are no-ops when SKIP_DEEPSEEK is set — the call sites in
 * `lib/deepseek.ts` and `lib/category-fix.ts` short-circuit before
 * invoking these functions.
 */
import { writeFileSync } from "node:fs";

/** Which pipeline made the call. `category` is per-BATCH (≤20 events), the
 * other three are per-event. */
export type DeepSeekCallKind = "date" | "price" | "category" | "occurrence";

/** How the call turned out, from the caller's point of view:
 *   - resolved       → answer was confident enough to apply
 *   - low-confidence → model answered but below the apply threshold
 *   - failed         → no usable answer (HTTP error, timeout, bad shape) */
export type DeepSeekCallOutcome = "resolved" | "low-confidence" | "failed";

/** Token cost of one call, normalised from the provider's
 * `usage.{prompt,completion,total}_tokens`. Absent when the response
 * carried no usage block. */
export interface DeepSeekTokenUsage {
  prompt: number;
  completion: number;
  total: number;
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
   * Tokens summed over EVERY HTTP attempt this logical call made, not just the
   * one that returned a usable body. A transient 5xx / 429 can still carry a
   * `usage` block (the provider generated and billed tokens before failing),
   * and that spend used to be dropped on the retry.
   */
  usage?: DeepSeekTokenUsage;
  /**
   * HTTP requests this logical call cost — 1 when it succeeded first try, up to
   * `1 + DEEPSEEK_MAX_RETRIES` when it was retried. The provider bills per
   * request, so this is what reconciles the digest against the DeepSeek
   * console: the 2026-08-10 fast+slow digests reported 17 logical calls against
   * 33 billed requests, and only this field can explain the gap.
   *
   * Optional so older `tmp/deepseek-stats.json` snapshots stay readable;
   * readers should treat `undefined` as 1.
   */
  attempts?: number;
  /**
   * True when EVERY attempt aborted on the per-attempt timeout, so no response
   * body — and therefore no `usage` block — ever arrived. The requests were
   * still billed. Without this flag such a call is indistinguishable from a
   * cheap single-attempt call that merely omitted `usage`, which is exactly how
   * 15-21 wasted requests per run stayed invisible.
   */
  timed_out?: boolean;
}

/** Token aggregate for one (source, kind) pair. */
export interface DeepSeekTokenBucket extends DeepSeekTokenUsage {
  /** Calls that reported usage — NOT total calls (a usage-less call is
   * logged in `calls` but contributes nothing here). */
  calls: number;
}

export interface DeepSeekStats {
  date_calls_by_source: Record<string, number>;
  /** Cache hits saved an HTTP call (deepseek_date_cache). Same shape as
   * date_calls_by_source — one row per source with the count of inline
   * lookups that returned a cached answer. NOT included in
   * total_api_calls (no HTTP traffic). */
  date_cache_hits_by_source: Record<string, number>;
  category_batches: number;
  category_events: number;
  /** Cache hits saved a DeepSeek category call (deepseek_category_cache).
   * One entry per source so the digest can show which sources benefit
   * most. NOT included in total_api_calls (no HTTP traffic). */
  category_cache_hits_by_source: Record<string, number>;
  /** Issue #6 — price calls per source (one call per event) */
  price_calls_by_source: Record<string, number>;
  total_api_calls: number;
  /**
   * Per-call log, in call order — the digest's "Calls by event" list, so an
   * operator can see WHICH events burned DeepSeek calls (including the ones
   * that produced no fix and therefore never appear in the auto-resolved /
   * price-fixed sections).
   *
   * Optional so the pre-existing `DeepSeekStats` literals in tests and in
   * `scripts/generate-audit-report.ts`'s local interface stay valid; readers
   * must treat `undefined` as "no call log recorded".
   */
  calls?: DeepSeekCallRecord[];
  /** Token cost keyed `source -> kind -> bucket`. Category batches land under
   * the synthetic source `category-batch` (there is no single source for a
   * mixed batch). */
  token_usage_by_source?: Record<string, Partial<Record<DeepSeekCallKind, DeepSeekTokenBucket>>>;
  /** Sum over every call that reported usage. */
  total_tokens?: DeepSeekTokenUsage;
  /**
   * HTTP requests actually issued, summed over every logical call's `attempts`.
   * `total_api_calls` counts LOGICAL calls and keeps its existing meaning (the
   * audit report reads it); this is what the provider bills. When the two
   * diverge, the difference is retries.
   */
  total_http_requests?: number;
  /**
   * Logical calls that burned every attempt on a timeout and returned nothing.
   * Their requests were billed but produced no answer, so this is pure waste —
   * the single most actionable number in the DeepSeek section.
   */
  timed_out_calls?: number;
  /** HTTP requests spent on those fully-timed-out calls. */
  timed_out_http_requests?: number;
}

/** Synthetic source bucket for category batches, which mix events from
 * several sources in one API call. */
export const CATEGORY_BATCH_SOURCE = "category-batch";

let dateCallsBySource: Record<string, number> = {};
let dateCacheHitsBySource: Record<string, number> = {};
let categoryBatches = 0;
let categoryEvents = 0;
let categoryCacheHitsBySource: Record<string, number> = {};
let priceCallsBySource: Record<string, number> = {};
let calls: DeepSeekCallRecord[] = [];
let tokenUsageBySource: Record<string, Partial<Record<DeepSeekCallKind, DeepSeekTokenBucket>>> = {};
let totalTokens: DeepSeekTokenUsage = { prompt: 0, completion: 0, total: 0 };
let totalHttpRequests = 0;
let timedOutCalls = 0;
let timedOutHttpRequests = 0;

/**
 * Log one DeepSeek HTTP call with the event that triggered it and its token
 * cost, and fold the usage into the per-(source, kind) aggregates.
 *
 * Called from the same places as `recordDateCall` / `recordPriceCall` /
 * `recordCategoryCall` — but AFTER the request returns, since the outcome and
 * the token usage are only known then. The plain counters stay separate so
 * `total_api_calls` (and the audit-report consumer that reads it) keep their
 * existing semantics.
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

  totalTokens = {
    prompt: totalTokens.prompt + usage.prompt,
    completion: totalTokens.completion + usage.completion,
    total: totalTokens.total + usage.total,
  };
}

export function recordDateCall(source: string): void {
  dateCallsBySource[source] = (dateCallsBySource[source] ?? 0) + 1;
}

export function recordDateCacheHit(source: string): void {
  dateCacheHitsBySource[source] = (dateCacheHitsBySource[source] ?? 0) + 1;
}

export function recordCategoryCall(batchSize: number): void {
  categoryBatches += 1;
  categoryEvents += batchSize;
}

export function recordCategoryCacheHit(source: string): void {
  categoryCacheHitsBySource[source] = (categoryCacheHitsBySource[source] ?? 0) + 1;
}

export function recordPriceCall(source: string): void {
  priceCallsBySource[source] = (priceCallsBySource[source] ?? 0) + 1;
}

export function getStats(): DeepSeekStats {
  const dateTotal = Object.values(dateCallsBySource).reduce((a, b) => a + b, 0);
  const priceTotal = Object.values(priceCallsBySource).reduce((a, b) => a + b, 0);
  return {
    date_calls_by_source: { ...dateCallsBySource },
    date_cache_hits_by_source: { ...dateCacheHitsBySource },
    category_batches: categoryBatches,
    category_events: categoryEvents,
    category_cache_hits_by_source: { ...categoryCacheHitsBySource },
    price_calls_by_source: { ...priceCallsBySource },
    total_api_calls: dateTotal + categoryBatches + priceTotal,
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
  };
}

export function resetStats(): void {
  dateCallsBySource = {};
  dateCacheHitsBySource = {};
  categoryBatches = 0;
  categoryEvents = 0;
  categoryCacheHitsBySource = {};
  priceCallsBySource = {};
  calls = [];
  tokenUsageBySource = {};
  totalTokens = { prompt: 0, completion: 0, total: 0 };
  totalHttpRequests = 0;
  timedOutCalls = 0;
  timedOutHttpRequests = 0;
}

export function dumpStats(path: string): void {
  writeFileSync(path, JSON.stringify(getStats(), null, 2));
}
