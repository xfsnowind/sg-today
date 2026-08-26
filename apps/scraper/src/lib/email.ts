// Email digest service using Resend API
// Install: pnpm --filter @sg-today/scraper add resend

import type { DeepSeekStats } from "./deepseek-stats.js";

// Read at send time (not module load) with NO hardcoded fallback (round-8
// R8-1): a personal-address default silently shipped digests — event data +
// DeepSeek usage stats — to one inbox on any fork/misconfig. sendScrapeDigest
// now skips-and-warns when ADMIN_EMAIL is unset, matching the fail-closed
// policy the public web email routes use.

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
   * DeepSeek API call counts for this run, used to monitor RPM utilisation
   * and spot stuck-loop regressions (e.g. issue #4/#6 going off the rails
   * and burning hundreds of calls). Section is omitted from the email when
   * absent or when total_api_calls is 0 (typical SKIP_DEEPSEEK runs).
   */
  deepseek?: DeepSeekStats;
  /**
   * Scraper health (M7/L7). `failedSources` threw during the run;
   * `zeroFoundSources` completed but returned 0 events (a likely silent
   * selector break — the hardest failure to notice, since 0-found looks like
   * "success"); `occurrenceFallbackHits` counts non-atomic occurrence writes
   * (prod DB missing the replace_event_occurrences RPC). Any non-empty value
   * forces the digest to send and renders a "Scraper Health" section.
   *
   * `zeroStreaks` maps source -> consecutive days it has reported 0 events,
   * and it is the field that makes this section actionable rather than
   * decorative. Without it, day 1 and day 60 of an outage render as the exact
   * same line, so the warning reads as steady-state background noise and gets
   * ignored — which is precisely how sportshub (60d), esplanade (56d),
   * heritage-museum/-fest (41d) and mandai (39d) all bled out unnoticed while
   * every run reported `status: "success"`. Streaks come from `scraper_runs`
   * history (the digest itself is stateless per-run).
   *
   * `expectedEmptySources` are sources KNOWN to legitimately return 0 (see
   * `KNOWN_EMPTY_SOURCES`) — reported separately so they stop diluting real
   * breaks, but never dropped: a warning that is silently filtered is a
   * warning that cannot be acted on.
   *
   * `fetchFailures` surfaces non-OK HTTP responses per source. A 403 and a
   * genuine "no events today" both produce 0 events, so without this they are
   * indistinguishable in the digest — the exact ambiguity that hid
   * heritage.sg's CloudFront geo-block behind a `catch { return null }`.
   */
  health?: {
    failedSources: string[];
    zeroFoundSources: string[];
    occurrenceFallbackHits: number;
    zeroStreaks?: Record<string, number>;
    expectedEmptySources?: string[];
    fetchFailures?: Array<{
      source: string;
      url?: string;
      status?: number;
      error?: string;
      count?: number;
    }>;
    /**
     * Parsers whose expected HTML STRUCTURE was missing. A third category: the
     * fetch succeeded and the source still produced events, so this is neither
     * a fetch failure nor a dry day — one extractor just stopped contributing.
     * Without this line a site redesign silently degrades data quality, which is
     * how the June 2026 AEM rebuild hid for 60 days.
     */
    structureWarnings?: Array<{
      source: string;
      selector: string;
      detail: string;
      url?: string;
      sample?: string;
      count?: number;
    }>;
  };
}

function renderAll<T>(items: T[], render: (x: T) => string): string {
  return items.map(render).join("\n");
}

function renderDateSection(date: ScrapeDigest["date"]): string {
  const lines: string[] = [
    "──── Date / Time ────",
    `Auto-resolved: ${date.autoResolved.length}`,
    `Needs review:  ${date.needsReview.length}`,
    `Rules saved:   ${date.rulesSaved}`,
  ];

  if (date.activeRuleCount !== undefined) {
    lines.push(
      `Active rules in DB: ${date.activeRuleCount} across ${date.activeSourceCount ?? 0} sources`,
    );
  }

  if (date.autoResolved.length > 0) {
    lines.push("", "Auto-Resolved:");
    lines.push(
      renderAll(
        date.autoResolved,
        (e) =>
          `- "${e.title}" (${e.source}) -> ${e.time} ${e.ruleSaved ? "[rule saved]" : "[one-off]"}`,
      ),
    );
  }

  if (date.needsReview.length > 0) {
    lines.push("", "Needs Manual Review:");
    lines.push(
      renderAll(
        date.needsReview,
        (e) =>
          `- "${e.title}" (${e.source}) confidence ${e.confidence}, raw="${e.rawText.slice(0, 60)}"`,
      ),
    );
    // Fallback to the production URL — the scraper runs in GitHub Actions
    // where NEXT_PUBLIC_SITE_URL is typically not set, and localhost links
    // in admin emails are useless. NEXT_PUBLIC_SITE_URL still wins when set
    // (e.g. local dev preview / staging).
    const reviewUrl = `${process.env.NEXT_PUBLIC_SITE_URL ?? "https://sgtoday.sg"}/admin/review`;
    lines.push("", `Review at: ${reviewUrl}`);
  }

  return lines.join("\n");
}

function renderCategorySection(category: ScrapeDigest["category"]): string {
  const lines: string[] = [
    "──── Category ────",
    `Events reclassified: ${category.fixed.length}`,
    `Rules saved:         ${category.rulesSaved}`,
  ];

  if (category.fixed.length > 0) {
    lines.push("");
    lines.push(
      renderAll(
        category.fixed,
        (e) =>
          `- "${e.title}" (${e.source}) [${e.oldCategory.join(", ")}] -> [${e.newCategory.join(", ")}]`,
      ),
    );
  }

  return lines.join("\n");
}

function renderPriceSection(price: ScrapeDigest["price"]): string {
  const lines: string[] = [
    "──── Price ────",
    `Events corrected: ${price.fixed.length}`,
    `Rules saved:      ${price.rulesSaved}`,
  ];

  if (price.fixed.length > 0) {
    lines.push("");
    lines.push(
      renderAll(price.fixed, (e) => {
        const oldStr = e.oldPrice.isFree
          ? "free"
          : `$${e.oldPrice.min ?? "?"}-$${e.oldPrice.max ?? "?"}`;
        const newStr = `${e.newPrice.currency} ${e.newPrice.min}-${e.newPrice.max}`;
        return `- "${e.title}" (${e.source}) ${oldStr} -> ${newStr}`;
      }),
    );
  }

  return lines.join("\n");
}

/** Thousands separators so a 5-6 digit token count stays readable. */
function fmtNum(n: number): string {
  return n.toLocaleString("en-US");
}

/**
 * Per-event call log — WHICH events burned DeepSeek calls, with the token cost
 * of each. Complements the auto-resolved / price-fixed / reclassified sections
 * above: those only list events that came out CHANGED, so a call that answered
 * with low confidence (or failed) was previously invisible even though it cost
 * tokens.
 *
 * Rendered in full, no truncation — same policy as the other digest sections
 * (an operator diagnosing a runaway loop needs every row).
 */
function renderCallLog(calls: NonNullable<DeepSeekStats["calls"]>): string[] {
  if (calls.length === 0) return [];

  // Pad every leading column so the outcome / token columns line up in a
  // monospace mail client. Widths come from the data but are capped — one
  // pathologically long title must not push the tokens off a narrow screen.
  // Titles longer than the cap are ellipsised rather than allowed to widen
  // the whole table.
  const TITLE_CAP = 44;
  const clip = (t: string) => (t.length > TITLE_CAP ? `${t.slice(0, TITLE_CAP - 1)}…` : t);

  const sourceWidth = Math.min(Math.max(...calls.map((c) => c.source.length)), 16);
  const kindWidth = Math.max(...calls.map((c) => c.kind.length));
  // +2 for the surrounding quotes.
  const titleWidth = Math.max(...calls.map((c) => clip(c.title).length)) + 2;
  const outcomeWidth = Math.max(...calls.map((c) => c.outcome.length));

  const lines = ["", `Calls by event (${calls.length}):`];
  for (const c of calls) {
    const source = c.source.padEnd(sourceWidth);
    const title = `"${clip(c.title)}"`.padEnd(titleWidth);
    const kind = c.kind.padEnd(kindWidth);
    const outcome = c.outcome.padEnd(outcomeWidth);
    // `?` (not 0) when the provider omitted usage — an unknown cost must not
    // read as a free call.
    const tok = c.usage ? `${fmtNum(c.usage.total)} tok` : "? tok";
    // Retries are billed per request, so a multi-attempt call cost more than
    // its token column suggests. Only shown when >1 so clean rows stay quiet.
    const attempts = (c.attempts ?? 1) > 1 ? `  ×${c.attempts}` : "";
    // A fully-timed-out call spent every attempt and got nothing back. Say so
    // explicitly — "? tok" alone reads like a cheap call that skipped usage.
    const timedOut = c.timed_out ? " (timeout, no response)" : "";
    lines.push(`- ${source}  ${title}  ${kind}  → ${outcome}  ${tok}${attempts}${timedOut}`);
  }
  return lines;
}

/**
 * The events inside each batched call, expanded below the per-call table.
 *
 * A category call is billed per BATCH (≤20 events, mixed sources), so its row in
 * "Calls by event" can only say `"3 events"`. That leaves the members unnamed
 * anywhere in the digest, and naming them is what distinguishes a genuine
 * mis-categorisation worth paying for from the same event being re-sent every
 * run because its answer never got cached.
 *
 * The `source_id` is load-bearing, not decoration: eventbrite republishes
 * recurring promo listings under a fresh id daily, so a repeated title is
 * normally a new event whose cache write succeeded — indistinguishable from the
 * repeat-billing bug on titles alone.
 *
 * Kept as its own section rather than folded into the call table: that table is
 * one aligned line per call by design, and 20 titles per row would wreck it.
 * Rendered in full, no truncation — same policy as the other digest sections.
 */
function renderBatchDetail(calls: NonNullable<DeepSeekStats["calls"]>): string[] {
  const batched = calls.filter((c) => (c.batch_titles?.length ?? 0) > 0);
  // Nothing to expand: date/price runs and legacy stats snapshots carry no
  // batch_titles, and an empty header would just be noise.
  if (batched.length === 0) return [];

  const lines = ["", `Events in category batches (${batched.length}):`];
  batched.forEach((c, i) => {
    const titles = c.batch_titles ?? [];
    const sources = c.batch_sources ?? [];
    // The outcome is repeated here because a FAILED batch still cost tokens and
    // its events got no correction — the case most worth spotting, and scrolling
    // back up to the table to recover it defeats the point.
    lines.push(
      `  batch ${i + 1} — ${titles.length} event${titles.length === 1 ? "" : "s"}, ${c.outcome}:`,
    );
    const sourceIds = c.batch_source_ids ?? [];
    const width = Math.min(Math.max(...sources.map((s) => s.length), 0), 16);
    titles.forEach((t, j) => {
      const src = sources[j] ? `${sources[j].padEnd(width)}  ` : "";
      // Trails the title (ids are long and would break title alignment) and is
      // appended per-event, so an absent id leaves a gap on its own line only.
      const id = sourceIds[j] ? `  [${sourceIds[j]}]` : "";
      lines.push(`    - ${src}${t}${id}`);
    });
  });
  return lines;
}

/**
 * What phase-2 rule learning actually bought.
 *
 * The companion to the `learn` rows in "Tokens by source": those say what it
 * COST, this says what came of it. Both are needed — the 2026-08-14 fast digest
 * reported two learn calls as `date → resolved` for 15,402 tokens, naming neither
 * a persisted rule nor a rejection, so an operator could not tell a working
 * self-healing loop from one paying full price for nothing every run.
 *
 * The saved/attempted headline leads because it is the one number that
 * distinguishes those two states. Rejection reasons are listed individually
 * rather than tallied: `failed-validation` on one-off prose is the expected
 * steady state, while `unsafe-body` means generated JS tried to escape its
 * sandbox, and a combined "N rejected" would hide the second among the first.
 */
function renderLearnOutcomes(outcomes: NonNullable<DeepSeekStats["learn_outcomes"]>): string[] {
  if (outcomes.length === 0) return [];

  const saved = outcomes.filter((o) => o.saved);
  const lines = ["", `Rule learning: ${saved.length} of ${outcomes.length} saved`];

  for (const o of outcomes) {
    const verdict = o.saved ? `saved "${o.pattern_name ?? "?"}"` : `rejected (${o.reason})`;
    lines.push(`- ${o.source}  "${o.title}"  → ${verdict}`);
  }
  return lines;
}

/**
 * Token cost per (source × kind), largest first, plus a grand total. Lets the
 * operator see which source is actually driving the DeepSeek bill — call count
 * alone understates a source whose prompts embed long raw text.
 */
function renderTokenUsage(stats: DeepSeekStats): string[] {
  const bySource = stats.token_usage_by_source ?? {};
  const rows = Object.entries(bySource).flatMap(([source, byKind]) =>
    Object.entries(byKind).map(([kind, b]) => ({ source, kind, ...b! })),
  );
  if (rows.length === 0) return [];

  rows.sort((a, b) => b.total - a.total);

  const sourceWidth = Math.min(Math.max(...rows.map((r) => r.source.length)), 16);
  const kindWidth = Math.max(...rows.map((r) => r.kind.length));

  const callsWidth = Math.max(...rows.map((r) => String(r.calls).length));
  const totalWidth = Math.max(...rows.map((r) => fmtNum(r.total).length));

  const lines = ["", "Tokens by source:"];
  for (const r of rows) {
    const calls = `${String(r.calls).padStart(callsWidth)} call${r.calls === 1 ? " " : "s"}`;
    lines.push(
      `- ${r.source.padEnd(sourceWidth)}  ${r.kind.padEnd(kindWidth)}  ${calls}  ` +
        `${fmtNum(r.total).padStart(totalWidth)} (in ${fmtNum(r.prompt)} / out ${fmtNum(r.completion)})`,
    );
  }

  const t = stats.total_tokens;
  if (t) {
    lines.push(
      `  TOTAL  ${fmtNum(t.total)} (in ${fmtNum(t.prompt)} / out ${fmtNum(t.completion)})`,
    );
  }
  return lines;
}

function renderDeepSeekSection(stats: DeepSeekStats): string {
  const lines = ["──── DeepSeek API ────", `Total API calls: ${stats.total_api_calls}`];

  // `total_api_calls` counts LOGICAL calls; the provider bills per HTTP
  // request. Surface the billed count whenever retries made them diverge —
  // reconciling the digest against the DeepSeek console used to require
  // reading the raw Actions log (2026-08-10: 17 logical vs 33 billed).
  const httpRequests = stats.total_http_requests ?? 0;
  if (httpRequests > stats.total_api_calls) {
    const extra = httpRequests - stats.total_api_calls;
    lines.push(`HTTP requests billed: ${httpRequests} (${extra} from retries)`);
  }

  // Calls that burned every attempt on a timeout produced nothing at all, so
  // these requests are pure waste — the most actionable number here.
  const timedOut = stats.timed_out_calls ?? 0;
  if (timedOut > 0) {
    const reqs = stats.timed_out_http_requests ?? 0;
    lines.push(
      `Fully timed out: ${timedOut} call${timedOut === 1 ? "" : "s"} ` +
        `(${reqs} request${reqs === 1 ? "" : "s"} billed, no answer)`,
    );
  }

  // Only when usage was actually reported — a provider that omits `usage`
  // (or a legacy stats snapshot) must not render a misleading "0 tokens".
  if (stats.total_tokens && stats.total_tokens.total > 0) {
    const t = stats.total_tokens;
    lines.push(
      `Total tokens: ${fmtNum(t.total)} (in ${fmtNum(t.prompt)} / out ${fmtNum(t.completion)})`,
    );
  }

  lines.push(...renderCallLog(stats.calls ?? []));
  lines.push(...renderTokenUsage(stats));

  // Cross-cron answer cache (deepseek_date_cache). Hits are calls
  // we DIDN'T have to make — surfacing them lets the operator see
  // whether the cache is paying off vs the prior "no-decay" behaviour.
  const cacheEntries = Object.entries(stats.date_cache_hits_by_source ?? {}).sort(
    (a, b) => b[1] - a[1],
  );
  if (cacheEntries.length > 0) {
    const cacheTotal = cacheEntries.reduce((sum, [, n]) => sum + n, 0);
    const breakdown = cacheEntries.map(([s, n]) => `${s}: ${n}`).join(" · ");
    lines.push("", `Date cache hits (saved): ${cacheTotal} — ${breakdown}`);
  }

  // NOTE: this counter includes phase-2 rule-learning calls, which share the date
  // endpoint and are billed the same way — `total_api_calls` reads it, so
  // excluding them would under-report spend. The per-call log separates them by
  // `kind` ("date" vs "learn"), and the label says so here because two learn
  // calls silently doubling this number is what made the 2026-08-14 digest read
  // as 4 date extractions when only 2 happened.
  const dateEntries = Object.entries(stats.date_calls_by_source).sort((a, b) => b[1] - a[1]);
  if (dateEntries.length > 0) {
    const dateTotal = dateEntries.reduce((sum, [, n]) => sum + n, 0);
    const learnCount = (stats.calls ?? []).filter((c) => c.kind === "learn").length;
    const note = learnCount > 0 ? `, incl. ${learnCount} rule-learning` : "";
    lines.push("", `Date (${dateTotal} calls${note}) by source:`);
    for (const [source, count] of dateEntries) lines.push(`- ${source}: ${count}`);
  }

  lines.push(...renderLearnOutcomes(stats.learn_outcomes ?? []));

  // Cross-cron answer cache (deepseek_category_cache). Hits are
  // suspicious events whose categories were previously LLM-corrected
  // and applied directly from the cache, so they didn't enter the
  // batch this scrape. Surfaces parallel to the date cache line so
  // the operator can confirm the cache is paying off.
  const categoryCacheEntries = Object.entries(stats.category_cache_hits_by_source ?? {}).sort(
    (a, b) => b[1] - a[1],
  );
  if (categoryCacheEntries.length > 0) {
    const cacheTotal = categoryCacheEntries.reduce((sum, [, n]) => sum + n, 0);
    const breakdown = categoryCacheEntries.map(([s, n]) => `${s}: ${n}`).join(" · ");
    lines.push("", `Category cache hits (saved): ${cacheTotal} — ${breakdown}`);
    // Of those, how many came from a sibling event's answer via the
    // normalised-title fallback rather than the event's own cache row. Broken
    // out so reuse-by-similarity is visible: if title normalisation regressed,
    // this number would quietly drop to zero while the total still looked fine.
    const titleEntries = Object.entries(stats.category_cache_title_hits_by_source ?? {}).sort(
      (a, b) => b[1] - a[1],
    );
    if (titleEntries.length > 0) {
      const titleTotal = titleEntries.reduce((sum, [, n]) => sum + n, 0);
      lines.push(
        `  of which via normalised title: ${titleTotal} — ${titleEntries
          .map(([s, n]) => `${s}: ${n}`)
          .join(" · ")}`,
      );
    }
  }

  if (stats.category_batches > 0) {
    const avg = (stats.category_events / stats.category_batches).toFixed(1);
    lines.push(
      "",
      "Category:",
      `- Batches: ${stats.category_batches}`,
      `- Events:  ${stats.category_events} (avg ${avg}/batch)`,
    );
  }

  const priceEntries = Object.entries(stats.price_calls_by_source).sort((a, b) => b[1] - a[1]);
  if (priceEntries.length > 0) {
    const priceTotal = priceEntries.reduce((sum, [, n]) => sum + n, 0);
    lines.push("", `Price (${priceTotal} calls) by source:`);
    for (const [source, count] of priceEntries) lines.push(`- ${source}: ${count}`);
  }

  // Last in the section: it is the longest and least-scanned block (up to 20
  // titles per batch), so the aggregate counters above stay visible without
  // scrolling past it.
  lines.push(...renderBatchDetail(stats.calls ?? []));

  return lines.join("\n");
}

function renderFailuresSection(failures: ScrapeDigest["ruleSaveFailures"]): string | null {
  if (failures.length === 0) return null;
  const lines = [`──── ⚠️ Rule Save Failures (${failures.length}) ────`];
  for (const f of failures) {
    lines.push(`- ${f.source} / ${f.patternName} / ${f.field}`);
    lines.push(`  Error: ${f.errorMessage}`);
    if (f.errorDetails) lines.push(`  Details: ${f.errorDetails}`);
  }
  return lines.join("\n");
}

/**
 * Consecutive zero-event days past which a source is treated as a confirmed
 * outage rather than a possible blip: the subject line escalates and the
 * section says so explicitly.
 *
 * 3 days, because a single run can legitimately return 0 (a listing genuinely
 * empty that morning, a transient upstream 5xx), but three in a row is a
 * pattern. Kept low deliberately — the failure this guards against is an
 * outage running for WEEKS, so erring toward alerting early costs an operator
 * one glance and erring late cost us 60 days of sportshub.
 */
export const ZERO_STREAK_ALERT_DAYS = 3;

/** Render `source (Nd)` when a streak is known, else the bare source name. */
function withStreak(source: string, streaks: Record<string, number> | undefined): string {
  const days = streaks?.[source];
  return typeof days === "number" && days > 0 ? `${source} (${days}d)` : source;
}

/**
 * True when any zero-found source has been dry for at least
 * `ZERO_STREAK_ALERT_DAYS`. Drives the subject-line escalation — a warning the
 * operator cannot see without opening the mail is a warning that gets ignored.
 */
export function hasEscalatedHealth(health: ScrapeDigest["health"]): boolean {
  if (!health) return false;
  if (health.failedSources.length > 0) return true;
  // A 404 is upstream data rot needing no action from us; only a refusal or a
  // network failure warrants an ACTION REQUIRED subject.
  if (health.fetchFailures?.some((f) => f.status !== 404)) return true;
  // A structural break degrades data quality silently while everything else
  // still looks green — the failure mode most in need of a visible subject.
  if (health.structureWarnings?.length) return true;
  const streaks = health.zeroStreaks ?? {};
  return health.zeroFoundSources.some((s) => (streaks[s] ?? 0) >= ZERO_STREAK_ALERT_DAYS);
}

function renderHealthSection(health: NonNullable<ScrapeDigest["health"]>): string | null {
  const {
    failedSources,
    zeroFoundSources,
    occurrenceFallbackHits,
    zeroStreaks,
    expectedEmptySources = [],
    fetchFailures = [],
    structureWarnings = [],
  } = health;
  if (
    failedSources.length === 0 &&
    zeroFoundSources.length === 0 &&
    occurrenceFallbackHits === 0 &&
    expectedEmptySources.length === 0 &&
    fetchFailures.length === 0 &&
    structureWarnings.length === 0
  ) {
    return null;
  }
  const lines = ["⚠️  Scraper Health ⚠️", "════════════════════"];
  if (failedSources.length > 0) {
    lines.push(`FAILED (threw): ${failedSources.join(", ")}`);
  }
  if (zeroFoundSources.length > 0) {
    // Sort longest-outage-first: the 60-day break matters more than today's.
    const sorted = [...zeroFoundSources].sort(
      (a, b) => (zeroStreaks?.[b] ?? 0) - (zeroStreaks?.[a] ?? 0),
    );
    lines.push(
      `ZERO events found (possible silent selector break): ${sorted
        .map((s) => withStreak(s, zeroStreaks))
        .join(", ")}`,
    );
    const confirmed = sorted.filter((s) => (zeroStreaks?.[s] ?? 0) >= ZERO_STREAK_ALERT_DAYS);
    if (confirmed.length > 0) {
      lines.push(
        `  ⛔ ACTION REQUIRED — dry for ${ZERO_STREAK_ALERT_DAYS}+ consecutive days: ${confirmed
          .map((s) => withStreak(s, zeroStreaks))
          .join(", ")}`,
      );
    }
  }
  if (structureWarnings.length > 0) {
    // Deliberately ABOVE the fetch/zero lines: those two mean "no data arrived",
    // which is loud. This one means "data arrived and is quietly worse than it
    // was", which is the failure an operator is least likely to catch — the page
    // is 200, the source still reports events, every CI run is green.
    lines.push("Parser structure changed (page loaded fine, but an extractor stopped matching):");
    for (const w of structureWarnings) {
      const times = w.count != null && w.count > 1 ? ` ×${w.count}` : "";
      lines.push(`  - ${w.source}: ${w.detail}${times}`);
      lines.push(`      expected: ${w.selector}`);
      // The sample is what makes the fix possible without re-fetching the page.
      if (w.sample) lines.push(`      saw: ${w.sample}`);
      if (w.url) lines.push(`      at: ${w.url}`);
    }
    lines.push(
      "  → Re-read a live page and UPDATE the selectors; do not loosen them. " +
        "A selector that matches the wrong panel is worse than one that reports honestly.",
    );
  }
  if (fetchFailures.length > 0) {
    // A 404 is upstream data rot (a listing/sitemap pointing at a withdrawn
    // page) and needs no action from us; a 403/429/5xx or a network error means
    // we were refused or could not connect, which does. Splitting them keeps
    // the actionable line short — esplanade's stale sitemap entries would
    // otherwise sit next to heritage's geo-block and read the same.
    const blocked = fetchFailures.filter((f) => f.status !== 404);
    const notFound = fetchFailures.filter((f) => f.status === 404);
    const render = (f: (typeof fetchFailures)[number]) => {
      const what = f.status != null ? `HTTP ${f.status}` : (f.error ?? "unknown error");
      const times = f.count != null && f.count > 1 ? ` ×${f.count}` : "";
      return `  - ${f.source}: ${what}${times}${f.url ? ` (${f.url})` : ""}`;
    };
    if (blocked.length > 0) {
      lines.push(`Fetch failures (upstream rejected the request, NOT an empty listing):`);
      for (const f of blocked) lines.push(render(f));
    }
    if (notFound.length > 0) {
      lines.push(
        `Dead upstream links (404 — listing points at a withdrawn page, no action needed):`,
      );
      for (const f of notFound) lines.push(render(f));
    }
  }
  if (expectedEmptySources.length > 0) {
    // Reported, never hidden — see the `expectedEmptySources` doc comment.
    lines.push(`Expected empty (known, not a break): ${expectedEmptySources.join(", ")}`);
  }
  if (occurrenceFallbackHits > 0) {
    lines.push(
      `Occurrence RPC fallback hits: ${occurrenceFallbackHits} — prod DB may be missing the replace_event_occurrences migration (non-atomic writes).`,
    );
  }
  return lines.join("\n");
}

export async function sendScrapeDigest(digest: ScrapeDigest, runLabel?: string): Promise<void> {
  const apiKey = process.env.RESEND_API_KEY;
  if (!apiKey) {
    console.warn("[email] RESEND_API_KEY not set, skipping email");
    return;
  }
  const ADMIN_EMAIL = process.env.ADMIN_EMAIL;
  if (!ADMIN_EMAIL) {
    console.warn("[email] ADMIN_EMAIL not set, skipping digest (no hardcoded fallback)");
    return;
  }

  const { totalProcessed, date, category, price, ruleSaveFailures, deepseek, health } = digest;

  const deepseekTotal = deepseek?.total_api_calls ?? 0;
  const dateCacheTotal = deepseek
    ? Object.values(deepseek.date_cache_hits_by_source ?? {}).reduce((a, b) => a + b, 0)
    : 0;
  const categoryCacheTotal = deepseek
    ? Object.values(deepseek.category_cache_hits_by_source ?? {}).reduce((a, b) => a + b, 0)
    : 0;

  // Skip when nothing happened anywhere — avoids sending empty emails on
  // healthy runs that found no failures and triggered no autofixes. Non-zero
  // DeepSeek usage (real calls OR cache hits that saved real calls) also
  // counts as content so the operator can verify the cache is paying off
  // and spot a runaway loop that spent calls without producing fixes.
  const healthSection = health ? renderHealthSection(health) : null;

  const hasContent =
    date.autoResolved.length > 0 ||
    date.needsReview.length > 0 ||
    category.fixed.length > 0 ||
    price.fixed.length > 0 ||
    ruleSaveFailures.length > 0 ||
    deepseekTotal > 0 ||
    dateCacheTotal > 0 ||
    categoryCacheTotal > 0 ||
    healthSection !== null;
  if (!hasContent) return;

  const deepseekSubject = deepseekTotal > 0 ? `, ${deepseekTotal} DeepSeek calls` : "";
  // PR 6c — when an orchestrator passes a runLabel ("Fast scrape" / "Slow
  // scrape") the subject uses it directly so the inbox shows which group
  // fired. The unlabelled fallback ("Scrape") is kept for tests and for
  // any future caller that doesn't have group context.
  const subjectLabel = runLabel ?? "Scrape";
  // Escalate in the SUBJECT when a source is confirmed dry (or outright
  // failed/rejected). The health section has been in the body all along and
  // was still ignored for weeks, because an inbox line that never changes
  // stops being read — the alert has to be visible without opening the mail.
  const alertPrefix = hasEscalatedHealth(health) ? "⛔ ACTION REQUIRED — " : "";
  const subject = `[SG Today] ${alertPrefix}${subjectLabel}: ${totalProcessed} events, ${date.autoResolved.length} auto-fixed, ${date.needsReview.length} need review${deepseekSubject}`;

  const sections: string[] = [
    "SG Today Scraper Report",
    "========================",
    `Total processed: ${totalProcessed}`,
  ];

  // Health first — a failed / silently-empty source is the most urgent thing
  // for an operator to see, above the autofix accounting.
  if (healthSection) {
    sections.push("", healthSection);
  }

  sections.push(
    "",
    renderDateSection(date),
    "",
    renderCategorySection(category),
    "",
    renderPriceSection(price),
  );

  // Render the DeepSeek section whenever the run did anything DeepSeek-
  // related — real HTTP calls OR cache hits that saved a real call. Mirror
  // the hasContent gate above so a cache-only run (which is the steady
  // state once the caches warm up) still surfaces the per-source
  // "Date cache hits (saved): N" / "Category cache hits (saved): N" lines
  // operators rely on to verify the cache is paying off.
  //
  // No separate learn-call disjunct is needed: every phase-2 call goes through
  // `recordDateCall` before the `learnRule` branch, so `learn_outcomes` non-empty
  // always implies `total_api_calls > 0` and this guard already covers it. (A
  // learn-only run also could not reach here — `hasContent` above returns first.)
  if (deepseek && (deepseekTotal > 0 || dateCacheTotal > 0 || categoryCacheTotal > 0)) {
    sections.push("", renderDeepSeekSection(deepseek));
  }

  const failuresSection = renderFailuresSection(ruleSaveFailures);
  if (failuresSection) {
    sections.push("", failuresSection);
  }

  const body = sections.join("\n");

  try {
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        // L15: default remains the Resend sandbox sender for zero-config local
        // runs, but a verified domain sender can be set via RESEND_FROM so
        // production digests don't hit the sandbox's quota / spam filtering.
        from: process.env.RESEND_FROM ?? "SG Today <onboarding@resend.dev>",
        to: ADMIN_EMAIL,
        subject,
        text: body,
      }),
      // L3: sendScrapeDigest is the last step of each orchestrator group; undici
      // fetch has no default timeout, so a hung Resend connection would stall
      // the whole group (and, in runOnce, skip the dedup step) until the CI
      // wall-clock kills it. Bound it — the existing catch handles the reject.
      signal: AbortSignal.timeout(10_000),
    });

    if (res.ok) {
      console.log(`[email] Digest sent to ${ADMIN_EMAIL}`);
    } else {
      console.error(`[email] Send failed: HTTP ${res.status}`);
    }
  } catch (err) {
    console.error(`[email] Error: ${err}`);
  }
}
