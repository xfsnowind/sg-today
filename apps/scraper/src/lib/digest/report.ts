/**
 * The daily digest as data: what a run hands over (`ScrapeDigest`), and the
 * report both parts of the email are rendered from (`DigestReport`).
 *
 * Every list of the email, its order and what is urgent are decided here or in
 * `health-summary.ts`, once. Two renderers that each derive "how many events"
 * is how a summary starts disagreeing with the body it summarises, and the
 * summary is the half that gets believed.
 */
import type {
  DeepSeekCallKind,
  DeepSeekCallRecord,
  DeepSeekStats,
  DeepSeekTokenBucket,
  DeepSeekTokenUsage,
  LearnOutcome,
} from "../deepseek/deepseek-stats.js";
import { classifyHealth, type HealthReport, type ScrapeHealth } from "./health-summary.js";
import type { UpcomingReleases } from "./upcoming-releases.js";

// ── What a run hands over ─────────────────────────────────────────────────

export interface AutoResolvedItem {
  title: string;
  source: string;
  time: string;
  ruleSaved: boolean;
  ruleSaveError?: string;
}

export interface NeedsReviewItem {
  title: string;
  source: string;
  rawText: string;
  confidence: number;
}

export interface CategoryFixItem {
  title: string;
  source: string;
  oldCategory: string[];
  newCategory: string[];
  ruleSaved?: boolean;
  ruleSaveError?: string;
}

export interface PriceFixItem {
  title: string;
  source: string;
  oldPrice: { min: number | null; max: number | null; isFree: boolean };
  newPrice: { min: number; max: number; currency: string };
  ruleSaved?: boolean;
  ruleSaveError?: string;
}

export interface RuleSaveFailure {
  source: string;
  patternName: string;
  field: "date" | "category" | "price";
  errorMessage: string;
  errorDetails?: string;
}

export interface ScrapeDigest {
  totalProcessed: number;
  date: {
    autoResolved: AutoResolvedItem[];
    needsReview: NeedsReviewItem[];
    rulesSaved: number;
    /** Total active rows in date_format_rules at end of run (issue #8 metric). */
    activeRuleCount?: number;
    /** Distinct sources covering those active rules. */
    activeSourceCount?: number;
    /** Set instead of the two counts when date_format_rules could not be read (#275). */
    activeRuleReadError?: string;
  };
  category: {
    fixed: CategoryFixItem[];
    rulesSaved: number;
  };
  price: {
    fixed: PriceFixItem[];
    rulesSaved: number;
  };
  ruleSaveFailures: RuleSaveFailure[];
  /**
   * Ticket releases opening within the next 7 days (#61).
   *
   * Absent or empty renders NOTHING — most days nothing releases inside a
   * week, and a section that always appeared would read as background noise
   * and stop being read (CLAUDE.md rule 3). It also deliberately is no reason
   * to send: an upcoming release is context on a run the operator is already
   * reading, not a reason to wake them on an otherwise silent run. A failed read
   * is one (#825).
   */
  upcomingReleases?: UpcomingReleases;
  /**
   * DeepSeek API call counts for this run, used to monitor RPM utilisation
   * and spot stuck-loop regressions (e.g. issue #4/#6 going off the rails
   * and burning hundreds of calls). Section is omitted from the email when
   * absent or when the run made no call and hit no cache (typical
   * SKIP_DEEPSEEK runs).
   */
  deepseek?: DeepSeekStats;
  /** Any signal in it forces the digest to send and renders a "Scraper Health" section. */
  health?: ScrapeHealth;
}

// ── The report ────────────────────────────────────────────────────────────

export interface DigestReport {
  /** What ran, as the subject names it. */
  runLabel: string;
  totalProcessed: number;
  health: HealthReport | null;
  releases: UpcomingReleases;
  date: {
    autoResolved: AutoResolvedItem[];
    needsReview: NeedsReviewItem[];
    rulesSaved: number;
    /** Null when the run did not count them. */
    activeRules: { count: number; sources: number } | { readError: string } | null;
    /** Where the needs-review events are handled. */
    reviewUrl: string;
  };
  category: ScrapeDigest["category"];
  price: ScrapeDigest["price"];
  /** Null when the run made no call and hit no cache. */
  deepseek: DeepSeekReport | null;
  ruleSaveFailures: RuleSaveFailure[];
}

/** Everything the digest says about DeepSeek. Every list with a count is sorted, largest first. */
export interface DeepSeekReport {
  /** LOGICAL calls; the provider bills per HTTP request, see `billed`. */
  totalCalls: number;
  /** Set when more requests were billed than calls made, with why. */
  billed: { requests: number; escalations: number; retries: number } | null;
  /** Calls that burned every attempt on a timeout: billed, no answer. */
  timedOut: { calls: number; requests: number } | null;
  /** Null when no usage was recorded. */
  tokens: DeepSeekTokenUsage | null;
  calls: DigestCall[];
  /** See `unaccountedPaidCalls`. */
  unaccounted: DeepSeekCallRecord[];
  tokenRows: Array<{ source: string; kind: string } & DeepSeekTokenBucket>;
  /** Answers served from a cache, so not paid for. */
  cacheHits: CacheHitRow[];
  cacheHitsSaved: number;
  /** The category hits that came from a sibling event with the same normalised title. */
  titleHits: SourceCount[];
  callCounts: CallCountRow[];
  categoryBatches: { batches: number; events: number } | null;
  learned: { saved: number; outcomes: LearnOutcome[] };
  /** The events inside each batched call, which is billed as one. */
  batches: CategoryBatch[];
}

export interface DigestCall extends DeepSeekCallRecord {
  /** Paid for nothing: the answer failed or was cut off. */
  wasted: boolean;
  /**
   * Why it took more than one request. An escalation is the base ceiling
   * binding and the answer arriving at the raised one
   * (`DATE_MAX_TOKENS_ESCALATED`), so look at the ceiling; a retry is
   * transport, so look at the network. Both rendered as `×2` until 2026-09-06,
   * when two escalated rows read as flakiness and the real signal was "800 is
   * too low".
   */
  rerun: "escalated" | "retried" | null;
  /**
   * What else explains the row's cost, in both parts of the email: which lane a
   * category batch used and whether it gave up its anchors (two category rows
   * can differ 5x in cost for that reason), and that every attempt timed out,
   * since "? tok" alone reads like a cheap call that skipped usage.
   */
  notes: string[];
}

export interface SourceCount {
  source: string;
  count: number;
}

export interface CacheHitRow extends SourceCount {
  cache: "date" | "category" | "onsale";
  /** How many came through the normalised title, or null: only the category cache has that fallback. */
  viaTitle: number | null;
}

export interface CallCountRow extends SourceCount {
  kind: DeepSeekCallKind;
}

export interface CategoryBatch {
  call: DigestCall;
  /** `source` and `sourceId` are "" when the call did not record them. */
  events: Array<{ source: string; title: string; sourceId: string }>;
}

/**
 * Build the report of one run, or null when there is nothing to report.
 *
 * Null skips the email on a healthy run that found no failure and fixed
 * nothing. DeepSeek usage counts as something to report, real calls or cache
 * hits that saved them: the operator verifies that the cache pays off and spots
 * a loop that spent calls without producing fixes.
 *
 * `siteUrl` defaults to production: the scraper runs in GitHub Actions, where
 * NEXT_PUBLIC_SITE_URL is typically not set, and a localhost link in an admin
 * email is useless.
 */
export function buildDigestReport(
  digest: ScrapeDigest,
  { runLabel = "Scrape", siteUrl = "https://sgtoday.sg" }: { runLabel?: string; siteUrl?: string },
): DigestReport | null {
  const { date, category, price, ruleSaveFailures, upcomingReleases: releases = [] } = digest;
  const health = digest.health ? classifyHealth(digest.health) : null;
  const deepseek = buildDeepSeekReport(digest);
  if (
    date.autoResolved.length === 0 &&
    date.needsReview.length === 0 &&
    category.fixed.length === 0 &&
    price.fixed.length === 0 &&
    ruleSaveFailures.length === 0 &&
    date.activeRuleReadError === undefined &&
    !("readError" in releases) &&
    deepseek === null &&
    health === null
  ) {
    return null;
  }
  return {
    runLabel,
    totalProcessed: digest.totalProcessed,
    health,
    releases,
    date: {
      autoResolved: date.autoResolved,
      needsReview: date.needsReview,
      rulesSaved: date.rulesSaved,
      activeRules: activeRulesOf(date),
      reviewUrl: `${siteUrl}/admin/review`,
    },
    category,
    price,
    deepseek,
    ruleSaveFailures,
  };
}

function activeRulesOf(date: ScrapeDigest["date"]): DigestReport["date"]["activeRules"] {
  if (date.activeRuleReadError !== undefined) return { readError: date.activeRuleReadError };
  if (date.activeRuleCount === undefined) return null;
  return { count: date.activeRuleCount, sources: date.activeSourceCount ?? 0 };
}

// ── DeepSeek ──────────────────────────────────────────────────────────────

const countsOf = (bySource: Record<string, number> | undefined): SourceCount[] =>
  Object.entries(bySource ?? {}).map(([source, count]) => ({ source, count }));

const largestFirst = (a: SourceCount, b: SourceCount) => b.count - a.count;

export const totalOf = (rows: SourceCount[]) => rows.reduce((sum, r) => sum + r.count, 0);

function buildDeepSeekReport(digest: ScrapeDigest): DeepSeekReport | null {
  const stats = digest.deepseek;
  if (!stats) return null;
  const titleHits = stats.category_cache_title_hits_by_source ?? {};
  const cacheHits: CacheHitRow[] = [
    ...countsOf(stats.date_cache_hits_by_source).map((r) => ({
      ...r,
      cache: "date" as const,
      viaTitle: null,
    })),
    ...countsOf(stats.category_cache_hits_by_source).map((r) => ({
      ...r,
      cache: "category" as const,
      viaTitle: titleHits[r.source] ?? 0,
    })),
    ...countsOf(stats.onsale_cache_hits_by_source).map((r) => ({
      ...r,
      cache: "onsale" as const,
      viaTitle: null,
    })),
  ].sort(largestFirst);
  const cacheHitsSaved = totalOf(cacheHits);
  if (stats.total_api_calls === 0 && cacheHitsSaved === 0) return null;

  const calls = (stats.calls ?? []).map(digestCall);
  const outcomes = stats.learn_outcomes ?? [];
  return {
    totalCalls: stats.total_api_calls,
    billed: billedOf(stats),
    timedOut: stats.timed_out_calls
      ? { calls: stats.timed_out_calls, requests: stats.timed_out_http_requests ?? 0 }
      : null,
    tokens: stats.total_tokens ?? null,
    calls,
    unaccounted: unaccountedPaidCalls(digest),
    tokenRows: Object.entries(stats.token_usage_by_source ?? {})
      .flatMap(([source, byKind]) =>
        Object.entries(byKind).map(([kind, bucket]) => ({ source, kind, ...bucket })),
      )
      .sort((a, b) => b.total - a.total),
    cacheHits,
    cacheHitsSaved,
    titleHits: countsOf(titleHits).sort(largestFirst),
    callCounts: callCountsOf(stats),
    categoryBatches: stats.category_batches
      ? { batches: stats.category_batches, events: stats.category_events }
      : null,
    learned: { saved: outcomes.filter((o) => o.saved).length, outcomes },
    batches: calls.flatMap((call): CategoryBatch[] => {
      const { batch_titles: titles = [], batch_sources: sources, batch_source_ids: ids } = call;
      if (titles.length === 0) return [];
      const events = titles.map((title, i) => ({
        source: sources?.[i] ?? "",
        title,
        sourceId: ids?.[i] ?? "",
      }));
      return [{ call, events }];
    }),
  };
}

function digestCall(call: DeepSeekCallRecord): DigestCall {
  return {
    ...call,
    wasted: /fail|reject|error|unresolved|truncated/i.test(call.outcome),
    rerun: (call.attempts ?? 1) > 1 ? (call.escalated ? "escalated" : "retried") : null,
    notes: [
      ...(call.anchor_lane ? ["[anchor]"] : []),
      ...(call.retried_without_anchor ? ["(re-asked without anchors)"] : []),
      ...(call.timed_out ? ["(timeout, no response)"] : []),
    ],
  };
}

/**
 * `total_api_calls` counts LOGICAL calls; the provider bills per HTTP request.
 * Reconciling the digest against the DeepSeek console used to require reading
 * the raw Actions log (2026-08-10: 17 logical vs 33 billed).
 *
 * The extra requests have two causes with opposite fixes. Every escalated call
 * issued exactly one extra generation (`callDeepSeekWithFailure` re-asks ONCE),
 * so escalations are countable and the remainder is retries. On 2026-09-06 the
 * line read "2 from retries" when BOTH extra requests were escalations: the
 * signal that `DATE_MAX_TOKENS` was set too low, reported as network flakiness.
 */
function billedOf(stats: DeepSeekStats): DeepSeekReport["billed"] {
  const requests = stats.total_http_requests ?? 0;
  const extra = requests - stats.total_api_calls;
  if (extra <= 0) return null;
  const escalations = (stats.calls ?? []).filter((c) => c.escalated).length;
  return { requests, escalations, retries: Math.max(0, extra - escalations) };
}

/**
 * Calls per source for every kind that bills per event, each in its own
 * bucket, and the category batches.
 *
 * The date bucket used to absorb occurrence and rule-learning calls too:
 * 2026-08-14 read as 4 date extractions when only 2 happened, and on 2026-09-05
 * gbtb's occurrence call was labelled `date`, the two category batches (80% of
 * the day's tokens) were absent, and the rows summed to 5 under a printed
 * "Total API calls: 7". `email-call-count-table.test.ts` pins that the rows
 * reconcile to that total.
 */
function callCountsOf(stats: DeepSeekStats): CallCountRow[] {
  const ofKind = (
    kind: CallCountRow["kind"],
    bySource: Record<string, number> | undefined,
  ): CallCountRow[] => countsOf(bySource).map((r) => ({ ...r, kind }));
  return [
    ...ofKind("date", stats.date_calls_by_source),
    ...ofKind("occurrence", stats.occurrence_calls_by_source),
    ...ofKind("learn", stats.learn_calls_by_source),
    ...ofKind("price", stats.price_calls_by_source),
    ...ofKind("onsale", stats.onsale_calls_by_source),
    // Billed per BATCH across mixed sources, hence the synthetic source name —
    // the same one `token_usage_by_source` uses.
    ...(stats.category_batches
      ? ofKind("category", { "category-batch": stats.category_batches })
      : []),
  ].sort(largestFirst);
}

/**
 * Kinds whose spend cannot be reconciled against a per-event row, and why.
 *
 * `category` is billed per BATCH and confirming an existing category is a
 * legitimate no-change outcome, so a batch with no corrections is the expected
 * steady state, not a defect. `occurrence` succeeds by writing
 * `_pendingOccurrences` and `onsale` by writing the release time, and the digest
 * has no row for either.
 *
 * Named in the rendered line rather than silently skipped — a check that
 * quietly excludes three of six kinds reads as "everything is accounted for".
 */
export const UNRECONCILED_KINDS: readonly DeepSeekCallKind[] = ["category", "occurrence", "onsale"];

/**
 * Paid calls that claimed success and produced nothing the digest shows.
 *
 * The digest is assembled from what each code path volunteers: the date
 * section comes from `autofix-buffer`, whose `recordDateAutoResolved` had ONE
 * caller while four paths resolve dates. Nothing compared the calls we paid for
 * against the outcomes we print, so a path that forgot to report was invisible
 * and the way we found out was a token bill weeks later. Three instances so
 * far: the eventbrite date calls (2026-09-05, two `resolved` rows in no
 * section), the occurrence answers discarded below the gate (fixed in
 * bede869b), and the sistic `learn` calls that printed `resolved` having
 * persisted nothing (2026-08-14, 15,402 tokens).
 *
 * Only `resolved` calls are chased: a `failed` / `truncated` /
 * `low-confidence` row already states its own outcome, so there is nothing
 * missing to find.
 *
 * Matching is by title, which is what the call log and the item lists have in
 * common. A title collision can only ever HIDE a discrepancy, never invent
 * one, so the check stays conservative.
 */
export function unaccountedPaidCalls(digest: ScrapeDigest): DeepSeekCallRecord[] {
  const reported = new Set(
    [
      ...(digest.date?.autoResolved ?? []),
      ...(digest.date?.needsReview ?? []),
      ...(digest.price?.fixed ?? []),
      ...(digest.category?.fixed ?? []),
      ...(digest.deepseek?.learn_outcomes ?? []),
    ].map((item) => item.title),
  );
  return (digest.deepseek?.calls ?? []).filter(
    (c) =>
      c.outcome === "resolved" && !UNRECONCILED_KINDS.includes(c.kind) && !reported.has(c.title),
  );
}
