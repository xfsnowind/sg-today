// Email digest service using Resend API
// Install: pnpm --filter @sg-today/scraper add resend

import type { EventbriteCleanup, EventbriteCleanupFailure } from "../store/cleanup-eventbrite.js";
import type { DeepSeekCallRecord, DeepSeekStats } from "../deepseek/deepseek-stats.js";
import { MAX_LISTED_URLS } from "../health/fetch-failure-stats.js";
import { EVENTBRITE_SWEEP_BUDGET_SELECTOR } from "../health/structure-warnings.js";
import type { SignalHistory, WarningHistory } from "../health/health-history.js";
import type { RuleFailure, RuleReadFailure } from "../rules/rule-engine.js";
import { fromISO, SGT } from "../dates/sgt-time.js";
import {
  renderUpcomingReleases,
  renderUpcomingReleasesText,
  type UpcomingRelease,
} from "./upcoming-releases.js";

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
   * and stop being read (CLAUDE.md rule 3). It also deliberately does NOT
   * count toward `hasContent`: an upcoming release is context on a run the
   * operator is already reading, not a reason to wake them on an otherwise
   * silent run.
   */
  upcomingReleases?: UpcomingRelease[];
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
    /**
     * Set when the `scraper_runs` read behind `zeroStreaks` failed (#238):
     * `zeroStreaks` is then empty, so no dry source has a day count or can
     * escalate on its own. It used to read as "no source is dry". An object,
     * so an empty error message still reads as a failure.
     */
    zeroStreaksReadFailure?: { error: string; history?: SignalHistory };
    expectedEmptySources?: string[];
    fetchFailures?: Array<{
      source: string;
      url?: string;
      status?: number;
      error?: string;
      count?: number;
      /** Distinct urls, first few (see `FetchFailure.urls`); `urlCount` = all. */
      urls?: string[];
      urlCount?: number;
      /** Every url, for the run-to-run diff only (see `FetchFailure.allUrls`). */
      allUrls?: string[];
      /** See `FetchFailure.scattered`: set = too few to be a block, so it watches. */
      scattered?: { checked: number };
      /** See `FetchFailure.moved`: set = most pages of the sweep answered 404. */
      moved?: { checked: number };
      /** Days running, new since the last run, url changes (`health-history.ts`). */
      history?: SignalHistory;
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
      /** See `StructureWarning.truncation`: set = a truncated listing, not a break. */
      truncation?: "upstream" | "budget";
      /** See `StructureWarning.skippedCheck`: set = a check that did not run, not a break. */
      skippedCheck?: string;
      /**
       * See `StructureWarning.kind`: "database" = a Supabase step failed, not the
       * parser; "unwritten" = still listed entries this run did not write;
       * "listing-404" = a page of the listing itself answered 404.
       */
      kind?: "database" | "unwritten" | "listing-404";
      /** Days running and new since the last run (`health-history.ts`). */
      history?: SignalHistory;
    }>;
    /**
     * Whether the per-line history above could be read and saved, and which
     * warnings cleared since the last run. Absent = not tracked (old callers).
     */
    warningHistory?: WarningHistory;
    /**
     * Learned rules whose `extract_logic` threw this run, one per rule: date
     * rules (`date_format_rules`) and, since #130, price rules
     * (`price_patterns`). A rule that throws parses nothing, so its texts fall
     * back to the other parsers, or to a paid DeepSeek call. Date throws were
     * counted since 2026-08-10 but read by nothing until #91.
     * `history`: days running and new since the last run (`health-history.ts`).
     */
    ruleFailures?: Array<RuleFailure & { history?: SignalHistory }>;
    /**
     * Sources whose learned-rule table read failed this run: `date_format_rules`
     * (#134) or `price_patterns` (#243), by `kind`. Those dates or prices ran
     * with none of the source's learned rules. `category_keywords` (#253) is
     * read whole, so its record names "all sources". Used to read as "no
     * rules" and be cached for the run, with no line anywhere.
     */
    ruleReadFailures?: Array<RuleReadFailure & { history?: SignalHistory }>;
    /**
     * The Eventbrite ToS purge and 404 sweep (#116). A failed step is a line
     * under Needs action; the counts are one line under No action needed. The
     * counts alone do not make the section render: they are context on a run
     * the operator is reading, not a reason to send one.
     */
    eventbriteCleanup?: Omit<EventbriteCleanup, "failures"> & {
      failures: Array<EventbriteCleanupFailure & { history?: SignalHistory }>;
    };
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

  if (date.activeRuleReadError !== undefined) {
    lines.push(
      `Active rules in DB: could not be read from date_format_rules (${date.activeRuleReadError})`,
    );
  } else if (date.activeRuleCount !== undefined) {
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
    // A multi-attempt call cost more than its token column suggests, but WHY it
    // was multi-attempt decides the fix, and `attempts` alone cannot say.
    //
    // An escalation is the base ceiling binding and the answer arriving at the
    // raised one (`DATE_MAX_TOKENS_ESCALATED`) — a reader should look at the
    // ceiling. A retry is transport — a reader should look at the network. They
    // rendered identically as `×2` until 2026-09-06, and the 2026-09-06 digest
    // proved the cost of that: two escalated rows read as retries and the
    // summary line said so, pointing at flakiness when the real signal was
    // "800 is too low".
    const attempts =
      (c.attempts ?? 1) > 1 ? (c.escalated ? "  ↑escalated" : `  ×${c.attempts}`) : "";
    // A fully-timed-out call spent every attempt and got nothing back. Say so
    // explicitly — "? tok" alone reads like a cheap call that skipped usage.
    const timedOut = c.timed_out ? " (timeout, no response)" : "";
    // Which lane a category batch used, and whether it gave up its anchors.
    // Both fields existed for exactly this reason and neither was printed: the
    // digest showed two category rows a reader could not tell apart, one
    // costing 5x the other. `anchor_lane` is only meaningful on category rows,
    // so `false` prints nothing rather than a redundant "plain".
    const lane = c.anchor_lane ? "  [anchor]" : "";
    const droppedAnchors = c.retried_without_anchor ? " (re-asked without anchors)" : "";
    lines.push(
      `- ${source}  ${title}  ${kind}  → ${outcome}  ${tok}${attempts}${lane}${droppedAnchors}${timedOut}`,
    );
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
/**
 * Kinds whose spend cannot be reconciled against a per-event row, and why.
 *
 * `category` is billed per BATCH and confirming an existing category is a
 * legitimate no-change outcome, so a batch with no corrections is the expected
 * steady state, not a defect. `occurrence` succeeds by writing
 * `_pendingOccurrences`, which the digest has no row for.
 *
 * Named in the rendered line rather than silently skipped — a check that
 * quietly excludes two of five kinds reads as "everything is accounted for".
 */
const UNRECONCILED_KINDS: readonly string[] = ["category", "occurrence"];

/**
 * The reconciliation line. Prints the exclusions even when the count is zero-ish
 * so the reader knows the boundary of the check they are trusting.
 */
function renderUnaccounted(unaccounted: DeepSeekCallRecord[]): string[] {
  if (unaccounted.length === 0) return [];
  const lines = [
    "",
    `⚠️  Paid calls with no reported outcome: ${unaccounted.length}`,
    `    (excludes ${UNRECONCILED_KINDS.join(" + ")} calls, which have no per-event row)`,
  ];
  for (const c of unaccounted) {
    lines.push(`- ${c.source}  ${c.title}  ${c.kind} → ${c.outcome}`);
  }
  lines.push(
    "    Each of these was billed and claimed success while showing nothing.",
    "    Usually a resolve path that does not feed autofix-buffer.",
  );
  return lines;
}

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
  const calls = digest.deepseek?.calls ?? [];
  if (calls.length === 0) return [];

  const reported = new Set<string>();
  for (const i of digest.date?.autoResolved ?? []) reported.add(i.title);
  for (const i of digest.date?.needsReview ?? []) reported.add(i.title);
  for (const i of digest.price?.fixed ?? []) reported.add(i.title);
  for (const i of digest.category?.fixed ?? []) reported.add(i.title);
  for (const o of digest.deepseek?.learn_outcomes ?? []) reported.add(o.title);

  return calls.filter(
    (c) =>
      c.outcome === "resolved" && !UNRECONCILED_KINDS.includes(c.kind) && !reported.has(c.title),
  );
}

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

function renderDeepSeekSection(stats: DeepSeekStats, unaccounted: DeepSeekCallRecord[]): string {
  const lines = ["──── DeepSeek API ────", `Total API calls: ${stats.total_api_calls}`];

  // `total_api_calls` counts LOGICAL calls; the provider bills per HTTP
  // request. Surface the billed count whenever retries made them diverge —
  // reconciling the digest against the DeepSeek console used to require
  // reading the raw Actions log (2026-08-10: 17 logical vs 33 billed).
  const httpRequests = stats.total_http_requests ?? 0;
  if (httpRequests > stats.total_api_calls) {
    const extra = httpRequests - stats.total_api_calls;
    // Attribute the extra requests, because "retries" was simply wrong for
    // half of them and the two causes want opposite fixes. Every escalated
    // call issued exactly one extra generation (`callDeepSeekWithFailure`
    // re-asks ONCE), so escalations are countable and the remainder is retries.
    // On 2026-09-06 this line read "2 from retries" when BOTH extra requests
    // were escalations — the signal that `DATE_MAX_TOKENS` was set too low,
    // reported as network flakiness.
    const escalations = (stats.calls ?? []).filter((c) => c.escalated).length;
    const retries = Math.max(0, extra - escalations);
    const parts: string[] = [];
    if (escalations > 0) {
      parts.push(`${escalations} from ceiling escalation${escalations === 1 ? "" : "s"}`);
    }
    if (retries > 0) parts.push(`${retries} from retr${retries === 1 ? "y" : "ies"}`);
    lines.push(`HTTP requests billed: ${httpRequests} (${parts.join(", ")})`);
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
    // `reasoning` is a SUBSET of the out figure, printed inside it for that
    // reason. It is the first number to read when the bill moves: on 2026-09-06
    // the category batches spent 96.6% of their completion tokens deliberating,
    // and `out` alone cannot tell that from having written more — which sends a
    // reader to raise a ceiling when the fix is to disable thinking. Omitted
    // when the provider reported no details block, so a silent run never looks
    // like a measured zero.
    const reasoning = t.reasoning === undefined ? "" : `, ${fmtNum(t.reasoning)} reasoning`;
    lines.push(
      `Total tokens: ${fmtNum(t.total)} (in ${fmtNum(t.prompt)} / out ${fmtNum(t.completion)}${reasoning})`,
    );
  }

  lines.push(...renderCallLog(stats.calls ?? []));
  lines.push(...renderUnaccounted(unaccounted));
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

  // Per-source counts for every kind that bills per event, each in its own
  // bucket. The date bucket used to absorb occurrence and rule-learning calls
  // too, which is why the label had to disclaim itself — 2026-08-14 read as 4
  // date extractions when only 2 happened, and 2026-09-05 credited gbtb with a
  // date call it never made. The buckets are separate now, so the label can be
  // literal.
  const perKind: Array<[string, Record<string, number> | undefined]> = [
    ["Date", stats.date_calls_by_source],
    ["Occurrence", stats.occurrence_calls_by_source],
    ["Rule learning", stats.learn_calls_by_source],
    ["Price", stats.price_calls_by_source],
  ];
  for (const [label, map] of perKind) {
    const entries = Object.entries(map ?? {}).sort((a, b) => b[1] - a[1]);
    if (entries.length === 0) continue;
    const total = entries.reduce((sum, [, n]) => sum + n, 0);
    lines.push("", `${label} (${total} calls) by source:`);
    for (const [source, count] of entries) lines.push(`- ${source}: ${count}`);
  }
  // Category is billed per BATCH across mixed sources, so it has no per-source
  // row — but leaving it out of this block entirely is how 80% of the
  // 2026-09-05 spend went unlisted here.
  if (stats.category_batches > 0) {
    lines.push(
      "",
      `Category (${stats.category_batches} batch${stats.category_batches === 1 ? "" : "es"}, ${stats.category_events} events) — billed per batch, mixed sources`,
    );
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

/**
 * How long a signal has run, as a bare phrase — `NEW since the last run`,
 * `also in today's earlier run`, `6 days running` — or "" when the history is
 * unknown. Shared by the detail lines and the summary, so the two cannot
 * disagree about a streak.
 */
function durationOf(h: SignalHistory | undefined): string {
  if (!h) return "";
  const r = h.recurrence;
  // A warning back after a clear run is NOT new: onepa's token 403 read "NEW
  // since the last run" on 2026-12-13 and again on 12-16 (SGT), the 18th zero
  // since August, because "new" only looks back to the last clear day.
  if (r) {
    const total = h.days + r.earlierDays;
    const recurring =
      `RECURRING: reported on ${total} of the last ${r.windowDays} days, ` +
      `last before ${h.isNew ? "today" : "this streak"} on ${r.lastDay}`;
    return h.isNew ? recurring : `${runningPhrase(h)}; ${recurring}`;
  }
  if (h.isNew) return "NEW since the last run";
  return runningPhrase(h);
}

function runningPhrase(h: SignalHistory): string {
  if (h.days === 1) return "also in today's earlier run";
  return `${h.days}${h.atLeast ? "+" : ""} days running`;
}

/**
 * What a warning line says about its own history: NEW, or how many days it has
 * run and whether its urls changed. Without it an unchanged line and a fresh
 * break render alike, and on 2026-12-08 the owner asked why the same warnings
 * kept arriving. Empty when the history is unknown, so an old digest renders
 * as before.
 */
function historyNote(h: SignalHistory | undefined): string {
  if (!h) return "";
  let note = ` — ${durationOf(h)}`;
  if (h.isNew) return note;
  if (h.newUrlCount != null && h.goneUrlCount != null) {
    note +=
      h.newUrlCount === 0 && h.goneUrlCount === 0
        ? "; same urls as the last run"
        : `; ${h.newUrlCount} new, ${h.goneUrlCount} gone since the last run`;
  }
  return note;
}

/**
 * A 404 no one has to act on: a page the listing names that is not live. Most
 * of a sweep's pages answering 404 is another matter (`moved`, #442).
 */
function isDeadLink(f: { status?: number; moved?: { checked: number } }): boolean {
  return f.status === 404 && !f.moved;
}

/**
 * A fetch failure someone has to act on. A dead link is upstream data rot
 * needing no action from us, and a row its caller marked `scattered` is too few
 * failures among many requests to be a block; anything else warrants an ACTION
 * REQUIRED subject.
 */
function needsAction(f: {
  status?: number;
  scattered?: { checked: number };
  moved?: { checked: number };
}): boolean {
  return !isDeadLink(f) && !f.scattered;
}

/**
 * Why a `needsAction` fetch failure happened: four stories with four fixes.
 * A 403/429 means we are being turned away, a 5xx means the site itself broke,
 * no status at all means we never got an answer, and 404 on most pages means
 * their address changed. Every digest line that
 * names the cause reads this table: the summary line and the details heading
 * (#295), AT A GLANCE and a dry source's reason (#349).
 */
const FETCH_CAUSES = {
  refused: {
    line: "the site refused our requests",
    fix: "Check whether we are blocked or rate-limited; the urls are in the details.",
    heading: "Fetch failures (upstream rejected the request, NOT an empty listing):",
    glance: "blocked",
    why: "Its requests are being refused",
  },
  server: {
    line: "the site failed with a server error",
    fix: "Usually transient; check the site if it persists.",
    heading: "Fetch failures (the site failed with a server error, NOT an empty listing):",
    glance: "server errors",
    why: "Its site is failing with a server error",
  },
  unreachable: {
    line: "could not reach the site",
    fix: "Check whether the site is down or timing out.",
    heading:
      "Fetch failures (could not reach the site: a network error or timeout, NOT an empty listing):",
    glance: "unreachable",
    why: "Its site could not be reached",
  },
  moved: {
    line: "most pages answered 404",
    fix: "Open one of the urls in the details; the site has probably changed its page addresses.",
    heading: "Fetch failures (most pages answered 404: their address has probably changed):",
    glance: "pages moved",
    why: "Most of its pages answer 404",
  },
} as const;

type FetchCause = keyof typeof FETCH_CAUSES;

function fetchCause(f: { status?: number; moved?: { checked: number } }): FetchCause {
  if (f.moved) return "moved";
  if (f.status == null) return "unreachable";
  return f.status >= 500 ? "server" : "refused";
}

/**
 * The sources of `needsAction` failures, grouped by cause in table order. A
 * source failing two ways is in both groups; read the first group that holds
 * it, and a refusal wins.
 */
function sourcesByCause(
  failures: Array<{ source: string; status?: number; moved?: { checked: number } }>,
) {
  return (Object.keys(FETCH_CAUSES) as FetchCause[])
    .map((cause) => {
      const rows = failures.filter((f) => fetchCause(f) === cause);
      return [cause, [...new Set(rows.map((f) => f.source))]] as const;
    })
    .filter(([, sources]) => sources.length > 0);
}

/** A structure warning that means an extractor stopped matching the page. */
function isParserBreak(w: { truncation?: string; skippedCheck?: string; kind?: string }): boolean {
  return !w.truncation && !w.skippedCheck && !w.kind;
}

/**
 * True when any zero-found source has been dry for at least
 * `ZERO_STREAK_ALERT_DAYS`. Drives the subject-line escalation — a warning the
 * operator cannot see without opening the mail is a warning that gets ignored.
 */
export function hasEscalatedHealth(health: ScrapeDigest["health"]): boolean {
  if (!health) return false;
  if (health.failedSources.length > 0) return true;
  if (health.fetchFailures?.some(needsAction)) return true;
  // A structural break degrades data quality silently while everything else
  // still looks green — the failure mode most in need of a visible subject.
  // An UPSTREAM truncation is the exception: a ceiling the source imposes and
  // we deliberately do not go past (luma's ToS) applies every run, so letting
  // it escalate made every subject ACTION REQUIRED — the 404 lesson again. A
  // BUDGET truncation (our own cap) still escalates: that one we can fix.
  // A skipped check is not escalated either: what made the run skip it (a
  // failed or empty page, a page cap) is on a line of its own. Nor is a
  // listed row this run did not update: it watches until upstream gives dates.
  if (
    health.structureWarnings?.some(
      (w) => w.truncation !== "upstream" && !w.skippedCheck && w.kind !== "unwritten",
    )
  ) {
    return true;
  }
  // A learned rule that throws stays broken until someone fixes or deactivates
  // it, and every text it matches can cost a DeepSeek call meanwhile.
  if ((health.ruleFailures ?? []).length > 0) return true;
  // Every learned rule of the source was off for those dates or prices, not just one.
  if ((health.ruleReadFailures ?? []).length > 0) return true;
  // Without the day counts a 60-day outage cannot escalate below.
  if (health.zeroStreaksReadFailure) return true;
  // A database write the cleanup could not make: ended rows kept against the
  // ToS, or dead links left on the site.
  if ((health.eventbriteCleanup?.failures ?? []).length > 0) return true;
  const streaks = health.zeroStreaks ?? {};
  return health.zeroFoundSources.some((s) => (streaks[s] ?? 0) >= ZERO_STREAK_ALERT_DAYS);
}

/** Longest sample the summary quotes; the details keep the whole one. */
const SUMMARY_SAMPLE_MAX = 80;

/**
 * ` Saw "10 April 2027, 8pm".` for a text sample. Markup gets nothing: in a
 * one-line reason `<p class="detail-label">` is noise, and the details print it.
 */
function sawClause(sample: string | undefined): string {
  if (!sample || /[<>]/.test(sample)) return "";
  const flat = sample.replace(/\s+/g, " ").trim();
  if (!flat) return "";
  const clipped =
    flat.length > SUMMARY_SAMPLE_MAX ? `${flat.slice(0, SUMMARY_SAMPLE_MAX - 1)}…` : flat;
  return ` Saw "${clipped}".`;
}

/** ` 6 days running.` — or "" when the history is unknown. */
function durationClause(h: SignalHistory | undefined): string {
  const d = durationOf(h);
  return d ? ` ${d}.` : "";
}

/** One summary line: the problem in plain words, and the fix when there is one. */
interface HealthItem {
  line: string;
  fix?: string;
  /** Streak length, for ordering: the longest outage leads. 0 when unknown. */
  days: number;
}

const streakOf = (h: SignalHistory | undefined): number => (h ? (h.isNew ? 1 : h.days) : 0);

/** Rules listed per source in the details; the rest are counted, as urls are. */
const MAX_LISTED_RULES = 5;

function groupBySource<T extends { source: string }>(items: T[]): Map<string, T[]> {
  const bySource = new Map<string, T[]>();
  for (const f of items) bySource.set(f.source, [...(bySource.get(f.source) ?? []), f]);
  return bySource;
}

/** How a failed read of a learned-rule table reads in the digest. */
interface RuleRead {
  /** What could not be read, after "source: ". */
  rules: string;
  /** What the run did on later reads: the fix line's tail. */
  retry: string;
  /** What one failed read cost: the details heading's tail. */
  each: string;
}

/** A table read per source: one source's `item`s went without its rules. */
const perSourceRead = (item: string): RuleRead => ({
  rules: `its learned ${item} rules`,
  retry:
    `The run read the table again on later ${item}s, up to a cap, ` +
    `then parsed the rest of the source's ${item}s without the rules.`,
  each: `a ${item} parsed without them`,
});

interface RuleTable {
  table: string;
  /** What the values the rules would have read fell back to. */
  fallback: string;
  read: RuleRead;
}

/**
 * Per kind of learned rule: its table, what the run fell back to, and how a
 * failed read reads. Date and price rules also run, so they say where a rule
 * that threw is fixed and what a throw costs; category keywords only match.
 */
const RULE_KINDS: Record<RuleReadFailure["kind"], RuleTable> &
  Record<RuleFailure["kind"], RuleTable & { admin: string; lost: string }> = {
  date: {
    table: "date_format_rules",
    admin: "/admin/rules",
    fallback: "those dates fell back to the other parsers, or to DeepSeek where those fail",
    lost: "each throw parsed nothing",
    read: perSourceRead("date"),
  },
  price: {
    table: "price_patterns",
    admin: "/admin/price-patterns",
    fallback: "those prices fell back to DeepSeek, or stayed empty",
    lost: "each throw extracted no price",
    read: perSourceRead("price"),
  },
  // One table for every source, read whole: `source` is "all sources".
  category: {
    table: "category_keywords",
    fallback:
      "those events were categorised by the built-in keywords alone, or by DeepSeek where " +
      "those look wrong, over any category a learned rule gave them",
    read: {
      rules: "the learned category rules",
      retry:
        "The run read the table again for later batches, up to a cap, " +
        "then categorised the rest of its events without the rules.",
      each: "a batch of events categorised without them",
    },
  },
};

/** `4 ended rows`, `1 row`. */
const plural = (n: number, noun: string) => `${n} ${noun}${n === 1 ? "" : "s"}`;

/** Per Eventbrite cleanup step: what failed, given the failed writes, what it cost, and the fix. */
const CLEANUP_STEPS: Record<
  EventbriteCleanupFailure["step"],
  { failed: (count: number) => string; so: (count: number) => string; fix: string }
> = {
  purge: {
    failed: () => "the ToS purge could not delete ended events",
    so: () =>
      "ended Eventbrite rows stay in the database, which Eventbrite's API terms (§3.1) forbid",
    fix: "Check Supabase for the failed delete; the next run tries it again.",
  },
  "sweep-read": {
    failed: () => "the 404 sweep could not read its rows",
    so: () => "no Eventbrite page was checked for deletion this run",
    fix: "Check Supabase for the failed read.",
  },
  cancel: {
    failed: (n) =>
      `${plural(n, "row")} whose Eventbrite page now 404s could not be marked cancelled`,
    so: (n) => `${n === 1 ? "it stays" : "they stay"} on the site with a dead link`,
    fix: "Check Supabase for the failed update; the next sweep finds them again.",
  },
};

/** Each kind present, with its failures grouped by source: one digest line per source and kind. */
function ruleFailuresByKind<T extends Pick<RuleReadFailure, "kind" | "source">>(
  items: T[],
): Array<[T["kind"], Map<string, T[]>]> {
  const out: Array<[T["kind"], Map<string, T[]>]> = [];
  for (const kind of Object.keys(RULE_KINDS) as T["kind"][]) {
    const bySource = groupBySource(items.filter((r) => r.kind === kind));
    if (bySource.size > 0) out.push([kind, bySource]);
  }
  return out;
}

/**
 * The duration of one line standing for several signals: the oldest one's age,
 * plus how many are new. With only new ones, a fresh one's own history, so one
 * back after a clear run still says so.
 */
function groupDuration(histories: Array<SignalHistory | undefined>): {
  clause: string;
  days: number;
} {
  const fresh = histories.filter((h) => h?.isNew);
  const longest = histories
    .filter((h): h is SignalHistory => !!h && !h.isNew)
    .sort((a, b) => b.days - a.days)[0];
  if (longest) {
    const more = fresh.length > 0 ? `; ${fresh.length} new since the last run` : "";
    return { clause: ` ${durationOf(longest)}${more}.`, days: streakOf(longest) };
  }
  return { clause: fresh.length > 0 ? ` ${durationOf(fresh[0])}.` : "", days: 0 };
}

/**
 * Sort every signal into the tier that says what to do about it.
 *
 * `act` is exactly the set that escalates the subject (`hasEscalatedHealth`),
 * so "Needs action" in the body and ACTION REQUIRED in the inbox always agree
 * — a test pins it. `watch` is what may become a problem or undermines the
 * report itself; `fine` is reported every run and needs nobody.
 */
function classifyHealth(health: NonNullable<ScrapeDigest["health"]>): {
  act: HealthItem[];
  watch: HealthItem[];
  fine: HealthItem[];
} {
  const {
    failedSources,
    zeroFoundSources,
    occurrenceFallbackHits,
    zeroStreaks = {},
    zeroStreaksReadFailure,
    expectedEmptySources = [],
    fetchFailures = [],
    structureWarnings = [],
    warningHistory,
    ruleFailures = [],
    ruleReadFailures = [],
    eventbriteCleanup,
  } = health;
  const act: HealthItem[] = [];
  const watch: HealthItem[] = [];
  const fine: HealthItem[] = [];
  const times = (n: number | undefined) => (n != null && n > 1 ? ` ×${n}` : "");
  const blocked = fetchFailures.filter(needsAction);
  const blockedBy = sourcesByCause(blocked);
  const missingListing = new Set(
    structureWarnings.filter((w) => w.kind === "listing-404").map((w) => w.source),
  );
  const unreadable = new Set(structureWarnings.filter(isParserBreak).map((w) => w.source));

  for (const s of failedSources) {
    act.push({
      line: `${s}: the scraper threw an error, so this run added no events from it.`,
      fix: "Read the run log for the error.",
      days: 0,
    });
  }
  if (zeroStreaksReadFailure) {
    const { error, history } = zeroStreaksReadFailure;
    act.push({
      line:
        `scraper_runs: the run history could not be read${error ? ` (${error})` : ""}, so a ` +
        "0-event line cannot say how many days running, and cannot escalate however long " +
        `the source has been dry.${durationClause(history)}`,
      fix: "Check Supabase for the failed read; the next run reads it again.",
      days: streakOf(history),
    });
  }
  for (const s of zeroFoundSources) {
    const d = zeroStreaks[s] ?? 0;
    // A source whose fetches failed is dry BECAUSE they failed; its fetch line
    // names the cause and carries the fix, so this line must not send the
    // reader to a parser. The same goes for a listing that answered 404 (#504).
    const cause = blockedBy.find(([, sources]) => sources.includes(s))?.[0];
    const why = cause
      ? ` ${FETCH_CAUSES[cause].why} (see its fetch line).`
      : missingListing.has(s)
        ? // sportshub and sentosa ask a second address, and either can be the broken one.
          unreadable.has(s)
          ? " One of its listing addresses answered 404 and another could not be read (see those lines)."
          : " Its listing answered 404 (see its listing line)."
        : undefined;
    if (d >= ZERO_STREAK_ALERT_DAYS) {
      act.push({
        line:
          `${s}: 0 events for ${d} days running.` +
          (why ?? " The scraper finds nothing on its listing — the markup has probably changed."),
        fix: why ? undefined : "Re-read the live listing and update the scraper.",
        days: d,
      });
    } else if (zeroStreaksReadFailure) {
      watch.push({
        line:
          `${s}: 0 events this run; how many days running is unknown ` +
          "(the run history could not be read).",
        days: 0,
      });
    } else {
      const sofar = d > 0 ? ` (${d} day${d === 1 ? "" : "s"} so far)` : "";
      watch.push({
        line:
          `${s}: 0 events this run${sofar}` +
          (why
            ? `.${why}`
            : ` — may be a quiet day; needs action at ${ZERO_STREAK_ALERT_DAYS} days.`),
        days: d,
      });
    }
  }
  for (const f of blocked) {
    const what = f.status != null ? `HTTP ${f.status}` : (f.error ?? "unknown error");
    const { line, fix } = FETCH_CAUSES[fetchCause(f)];
    const cause = f.moved
      ? `${f.urlCount ?? f.count ?? 1} of ${f.moved.checked} pages checked answered 404`
      : `${line} (${what}${times(f.count)})`;
    act.push({
      line: `${f.source}: ${cause}, so those pages were not read.` + durationClause(f.history),
      fix,
      days: streakOf(f.history),
    });
  }
  for (const f of fetchFailures) {
    if (!f.scattered) continue;
    const what = f.status != null ? `HTTP ${f.status}` : (f.error ?? "unknown error");
    const pages = f.urlCount ?? f.count ?? 1;
    watch.push({
      line:
        `${f.source}: ${what}${times(f.count)} on ${pages} of ${f.scattered.checked} pages ` +
        `checked, too few to be a block; those pages are checked again next run.` +
        durationClause(f.history),
      days: streakOf(f.history),
    });
  }
  for (const w of structureWarnings) {
    if (w.truncation === "upstream") continue;
    if (w.skippedCheck) {
      watch.push({
        line:
          `${w.source}: ${w.detail}, so rows the listing no longer names go unreported this run.` +
          durationClause(w.history),
        days: streakOf(w.history),
      });
      continue;
    }
    if (w.kind === "unwritten") {
      watch.push({
        line: `${w.source}: ${w.detail}${w.sample ? `: ${w.sample}` : ""}.${durationClause(w.history)}`,
        days: streakOf(w.history),
      });
      continue;
    }
    if (w.truncation === "budget") {
      act.push({
        line: `${w.source}: our own fetch cap stopped the read early (${w.detail}).${durationClause(w.history)}`,
        fix: "Raise the cap or narrow the candidates.",
        days: streakOf(w.history),
      });
      continue;
    }
    if (w.kind === "database") {
      act.push({
        line:
          `${w.source}: a database step failed (${w.detail})${times(w.count)}.` +
          `${sawClause(w.sample)}${durationClause(w.history)}`,
        fix: "Check Supabase for the failed query; the next run tries it again.",
        days: streakOf(w.history),
      });
      continue;
    }
    if (w.kind === "listing-404") {
      act.push({
        line: `${w.source}: a page of the listing is missing (${w.detail}).${durationClause(w.history)}`,
        fix: "Open the url in the details and check whether the listing has moved.",
        days: streakOf(w.history),
      });
      continue;
    }
    act.push({
      line:
        `${w.source}: the page loaded, but the parser could not read it (${w.detail})${times(w.count)}.` +
        `${sawClause(w.sample)}${durationClause(w.history)}`,
      fix: "Re-read a live page and update the parser; do not loosen it.",
      days: streakOf(w.history),
    });
  }
  // One line per source: on 2026-08-10 all 244 rules threw, and a line per
  // rule would bury the tier. The rules and their errors are in the details.
  for (const [kind, bySource] of ruleFailuresByKind(ruleFailures)) {
    const { admin, fallback } = RULE_KINDS[kind];
    for (const [source, rules] of bySource) {
      const what =
        rules.length === 1
          ? `the learned ${kind} rule "${rules[0].patternName}" threw an error instead of parsing ` +
            `(${rules[0].error})${times(rules[0].count)}`
          : `${rules.length} learned ${kind} rules threw an error instead of parsing ` +
            `(×${rules.reduce((n, r) => n + r.count, 0)} in all)`;
      const { clause, days } =
        rules.length === 1
          ? { clause: durationClause(rules[0].history), days: streakOf(rules[0].history) }
          : groupDuration(rules.map((r) => r.history));
      act.push({
        line: `${source}: ${what}, so ${fallback}.${clause}`,
        fix: `Fix or deactivate ${rules.length === 1 ? "it" : "them"} in ${admin}.`,
        days,
      });
    }
  }

  for (const r of ruleReadFailures) {
    const { table, fallback, read } = RULE_KINDS[r.kind];
    act.push({
      line:
        `${r.source}: ${read.rules} could not be read from ${table} ` +
        `(${r.error})${times(r.count)}, so ${fallback}.${durationClause(r.history)}`,
      fix: `Check Supabase for the failed read. ${read.retry}`,
      days: streakOf(r.history),
    });
  }

  for (const f of eventbriteCleanup?.failures ?? []) {
    const step = CLEANUP_STEPS[f.step];
    act.push({
      line:
        `eventbrite: ${step.failed(f.count)} (${f.error}), so ${step.so(f.count)}.` +
        durationClause(f.history),
      fix: step.fix,
      days: streakOf(f.history),
    });
  }

  if (occurrenceFallbackHits > 0) {
    watch.push({
      line:
        `database: Occurrence RPC fallback hits: ${occurrenceFallbackHits} — prod DB may be ` +
        "missing the replace_event_occurrences migration (non-atomic writes).",
      days: 0,
    });
  }
  if (warningHistory?.saveError) {
    watch.push({
      line:
        `warning history: this run's warnings were not saved (${warningHistory.saveError}) — ` +
        "the next digest compares with the run before this one.",
      days: 0,
    });
  }

  // A ceiling is one fact about its source however many pages hit it: luma's
  // three category pages are "luma is capped", not three findings.
  const ceilings = groupBySource(structureWarnings.filter((w) => w.truncation === "upstream"));
  for (const [source, ws] of ceilings) {
    const { clause, days } = groupDuration(ws.map((w) => w.history));
    const n = ws.length;
    fine.push({
      line:
        `${source}: ${n === 1 ? "a listing is" : `${n} listings are`} capped by the source ` +
        `itself; we deliberately read no further.${clause}`,
      days,
    });
  }
  for (const f of fetchFailures.filter(isDeadLink)) {
    const n = f.urlCount ?? f.urls?.length ?? f.count ?? 1;
    const h = f.history;
    let dur = durationClause(h);
    if (h && !h.isNew && (h.newUrlCount ?? 0) > 0) {
      dur = ` ${durationOf(h)}; ${h.newUrlCount} new since the last run.`;
    }
    fine.push({
      line:
        `${f.source}: the listing names ${n} page${n === 1 ? " that is" : "s that are"} not live ` +
        `(HTTP 404: withdrawn, or not published yet); re-requested every run.${dur}`,
      days: streakOf(h),
    });
  }
  if (eventbriteCleanup) {
    const { deleted, checked, cancelled } = eventbriteCleanup;
    const done = [
      ...(deleted != null ? [`the ToS purge deleted ${plural(deleted, "ended row")}`] : []),
      ...(checked != null
        ? [`the 404 sweep checked ${plural(checked, "row")} and cancelled ${cancelled}`]
        : []),
    ];
    if (done.length > 0) fine.push({ line: `eventbrite: ${done.join("; ")}.`, days: 0 });
  }
  if (expectedEmptySources.length > 0) {
    // Reported, never hidden — see the `expectedEmptySources` doc comment.
    fine.push({
      line: `Expected empty (known, not a break): ${expectedEmptySources.join(", ")}`,
      days: 0,
    });
  }

  // Stable: equal streaks keep the order above (crash, dry, refused, break).
  act.sort((a, b) => b.days - a.days);
  return { act, watch, fine };
}

/**
 * The Scraper Health section: a SUMMARY first, then the evidence.
 *
 * Summary-first since 2026-12-15. The owner read the section top to bottom and
 * could not tell what was wrong: it opened on a selector name and a raw sample,
 * then three luma ceilings with their __NEXT_DATA__ paths, then seven esplanade
 * urls — one item needing a fix and three needing nothing, at the same weight.
 * Now every signal gets ONE plain-language line under the tier that says what
 * to do about it (Needs action / Watch / No action needed), and the selectors,
 * samples and urls follow under "Details". A one-line signal (a crash, a dry
 * source, an expected-empty stub, a cleared warning) has no evidence beyond its
 * line, so it is stated once, in the summary. Nothing is dropped.
 */
function renderHealthSection(health: NonNullable<ScrapeDigest["health"]>): string | null {
  const {
    failedSources,
    zeroFoundSources,
    occurrenceFallbackHits,
    expectedEmptySources = [],
    fetchFailures = [],
    structureWarnings = [],
    warningHistory,
    ruleFailures = [],
    ruleReadFailures = [],
    eventbriteCleanup,
  } = health;
  const cleared = warningHistory?.cleared ?? [];
  if (
    failedSources.length === 0 &&
    zeroFoundSources.length === 0 &&
    occurrenceFallbackHits === 0 &&
    expectedEmptySources.length === 0 &&
    fetchFailures.length === 0 &&
    structureWarnings.length === 0 &&
    ruleFailures.length === 0 &&
    ruleReadFailures.length === 0 &&
    !health.zeroStreaksReadFailure &&
    (eventbriteCleanup?.failures ?? []).length === 0 &&
    // A clean run still says what cleared, and a broken history is itself a
    // failure to report: tomorrow's marks depend on it.
    cleared.length === 0 &&
    !warningHistory?.readError &&
    !warningHistory?.saveError
  ) {
    return null;
  }
  const lines = ["⚠️  Scraper Health ⚠️", "════════════════════"];
  // Said up front because it changes how every line below reads: without it,
  // lines with no marks would look like warnings that were all new.
  if (warningHistory?.readError) {
    lines.push(
      `Warning history could not be read (${warningHistory.readError}) — ` +
        "the lines below carry no days or NEW marks.",
    );
  } else if (warningHistory?.firstRun) {
    lines.push(
      "Warning history starts with this run — days and NEW marks begin with the next digest.",
    );
  }

  const { act, watch, fine } = classifyHealth(health);
  const tier = (heading: string, items: HealthItem[]) => {
    if (items.length === 0) return;
    lines.push(`${heading} (${items.length}):`);
    for (const it of items) {
      lines.push(`  - ${it.line}`);
      if (it.fix) lines.push(`    → ${it.fix}`);
    }
    lines.push("");
  };
  tier("⛔ Needs action", act);
  tier("⚠️ Watch", watch);
  tier("✅ No action needed", fine);
  if (cleared.length > 0) {
    // The other half of NEW: a warning that stopped. Shown once, on the run
    // after it cleared — e.g. an esplanade page that went live.
    lines.push("✅ Cleared since the last run (reported then, not now):");
    for (const c of cleared) lines.push(`  - ${c}`);
    lines.push("");
  }

  // ── Details: the evidence behind the summary lines that have any. ──
  const details: string[] = [];
  // A blank line between blocks: run together, four headings and their
  // indented evidence read as one wall.
  const openBlock = (heading: string) => {
    if (details.length > 0) details.push("");
    details.push(heading);
  };
  const breaks = structureWarnings.filter((w) => isParserBreak(w));
  const databaseFailures = structureWarnings.filter((w) => w.kind === "database");
  const missingPages = structureWarnings.filter((w) => w.kind === "listing-404");
  const truncations = structureWarnings.filter((w) => w.truncation);
  const renderWarning = (w: (typeof structureWarnings)[number]) => {
    const times = w.count != null && w.count > 1 ? ` ×${w.count}` : "";
    details.push(`  - ${w.source}: ${w.detail}${times}${historyNote(w.history)}`);
    details.push(`      expected: ${w.selector}`);
    // The sample is what makes the fix possible without re-fetching the page.
    if (w.sample) details.push(`      saw: ${w.sample}`);
    if (w.url) details.push(`      at: ${w.url}`);
  };
  if (breaks.length > 0) {
    // First among the details, as it was first in the section before the
    // summary existed: "data arrived and is quietly worse than it was" is the
    // failure an operator is least likely to catch — the page is 200, the
    // source still reports events, every CI run is green.
    openBlock("Parser structure changed (page loaded fine, but an extractor stopped matching):");
    for (const w of breaks) renderWarning(w);
    details.push(
      "  → Re-read a live page and UPDATE the selectors; do not loosen them. " +
        "A selector that matches the wrong panel is worse than one that reports honestly.",
    );
  }
  if (databaseFailures.length > 0) {
    // Its own heading for the same reason: the parser is fine, so the advice
    // above would send the operator to the wrong system (#248 review).
    openBlock("Database step failed (the page parsed fine; a Supabase read or write did not):");
    for (const w of databaseFailures) {
      const times = w.count != null && w.count > 1 ? ` ×${w.count}` : "";
      details.push(`  - ${w.source}: ${w.detail}${times}${historyNote(w.history)}`);
      details.push(`      step: ${w.selector}`);
      if (w.sample) details.push(`      error: ${w.sample}`);
    }
    details.push(
      "  → Check Supabase (query logs, statement timeouts, RLS) for the failed query; " +
        "the parser is fine. The next run tries the step again.",
    );
  }
  if (missingPages.length > 0) {
    openBlock("Listing page missing (HTTP 404, so nothing after it was read):");
    for (const w of missingPages) renderWarning(w);
  }
  if (truncations.length > 0) {
    // Its own heading because the advice above is wrong for it: the selector
    // matched, the listing just holds more than we read. 2026-12-06 filed four
    // luma ceilings under "an extractor stopped matching" — see
    // `StructureWarning.truncation` for why the two kinds differ.
    openBlock("Listing truncated (extractor matched; the listing holds more than we read):");
    for (const w of truncations) renderWarning(w);
    if (truncations.some((w) => w.truncation === "budget")) {
      details.push(
        "  → Our own fetch budget cut the list: raise the cap or narrow the candidates.",
      );
    }
    if (truncations.some((w) => w.truncation === "upstream")) {
      details.push(
        "  → Upstream ceiling: the source shows only this many and we do not go past it. " +
          "Reported every run; no action.",
      );
    }
  }
  if (fetchFailures.length > 0) {
    // A 404 is upstream data rot (a listing/sitemap naming a page that is not
    // live) and needs no action from us; a 403/429/5xx or a network error means
    // we were refused or could not connect, which does. Splitting them keeps
    // the actionable line short — esplanade's stale sitemap entries would
    // otherwise sit next to heritage's geo-block and read the same. A scattered
    // row watches in the summary, so it gets its own block too (#240). An
    // actionable row goes under the heading of the cause its summary line
    // names (#295).
    const blocked = fetchFailures.filter(needsAction);
    const scattered = fetchFailures.filter((f) => f.scattered);
    const notFound = fetchFailures.filter(isDeadLink);
    const render = (f: (typeof fetchFailures)[number]) => {
      const what = f.status != null ? `HTTP ${f.status}` : (f.error ?? "unknown error");
      const times = f.count != null && f.count > 1 ? ` ×${f.count}` : "";
      const head = `  - ${f.source}: ${what}${times}${historyNote(f.history)}`;
      // One url inline, as before. Several get a line each: the row is keyed
      // without the url, and showing only the first hid two of esplanade's
      // three withdrawn pages on 2026-12-06.
      const urls = f.urls ?? (f.url ? [f.url] : []);
      // New urls first, tagged: what changed since the last run is the part
      // worth reading. The list stays bounded and the "+N more" stays true.
      const fresh = f.history?.newUrls ?? [];
      const isFresh = new Set(fresh);
      const shown = [...fresh, ...urls.filter((u) => !isFresh.has(u))].slice(0, MAX_LISTED_URLS);
      const tag = (u: string) => `${u}${isFresh.has(u) ? " [new]" : ""}`;
      if (shown.length <= 1) return `${head}${shown[0] ? ` (${tag(shown[0])})` : ""}`;
      const more = (f.urlCount ?? urls.length) - shown.length;
      return [
        head,
        ...shown.map((u) => `      ${tag(u)}`),
        ...(more > 0 ? [`      … +${more} more`] : []),
      ].join("\n");
    };
    for (const [cause, { heading }] of Object.entries(FETCH_CAUSES)) {
      const rows = blocked.filter((f) => fetchCause(f) === cause);
      if (rows.length === 0) continue;
      openBlock(heading);
      for (const f of rows) details.push(render(f));
    }
    if (scattered.length > 0) {
      openBlock(
        "Fetch failures, scattered (too few to be a block among the pages checked; " +
          "those pages are checked again next run):",
      );
      for (const f of scattered) details.push(render(f));
    }
    if (notFound.length > 0) {
      // "Not live", not "withdrawn": on 2026-12-08 the 12 esplanade 404s were
      // sitemap entries a week old that 404ed to a browser too, announced but
      // not yet published (three were already on sale through SISTIC). The
      // scraper requests them again every run, so a page that goes live is
      // picked up the same day.
      openBlock(
        "Dead upstream links (404 — the listing or sitemap names a page that is not live: " +
          "withdrawn, or not published yet; re-requested every run, no action needed):",
      );
      for (const f of notFound) details.push(render(f));
    }
  }
  for (const [kind, bySource] of ruleFailuresByKind(ruleFailures)) {
    const { table, lost } = RULE_KINDS[kind];
    openBlock(`Learned ${kind} rules that threw (${table}; ${lost}):`);
    for (const [source, rules] of bySource) {
      for (const r of rules.slice(0, MAX_LISTED_RULES)) {
        const times = r.count > 1 ? ` ×${r.count}` : "";
        details.push(
          `  - ${source} / ${r.patternName}${times}: ${r.error}${historyNote(r.history)}`,
        );
      }
      const more = rules.length - MAX_LISTED_RULES;
      if (more > 0) details.push(`      … +${more} more ${source} rules`);
    }
  }
  for (const [kind, bySource] of ruleFailuresByKind(ruleReadFailures)) {
    const { table, read } = RULE_KINDS[kind];
    openBlock(
      `Learned ${kind} rules that could not be read (${table}; each failed read ` +
        `was ${read.each}):`,
    );
    for (const r of [...bySource.values()].flat()) {
      const times = r.count > 1 ? ` ×${r.count}` : "";
      details.push(`  - ${r.source}${times}: ${r.error}${historyNote(r.history)}`);
    }
  }
  if (details.length > 0) {
    lines.push("Details (the evidence behind the lines above):", ...details);
  }
  return lines.join("\n").trimEnd();
}

/**
 * The figures the summary is allowed to show, computed ONCE and shared by both
 * the text and HTML renderers.
 *
 * Single source of truth on purpose. Two renderers each deriving "how many
 * events" from the digest is how a summary starts disagreeing with the body it
 * summarises, and the summary is the half that gets believed — so the numbers
 * are computed here and merely formatted twice.
 *
 * `cacheHitsSaved` folds the date and category caches together: as one number it
 * answers "how many calls did we not pay for", which is what makes the `calls`
 * figure next to it interpretable. The per-source split stays in the DeepSeek
 * section, which is where someone debugging a specific cache goes.
 */
interface DigestHighlights {
  totalProcessed: number;
  dateAutoResolved: number;
  dateNeedsReview: number;
  categoryFixed: number;
  categoryRules: number;
  priceFixed: number;
  /** null when the run did no DeepSeek work at all — the line is then omitted. */
  deepseek: { calls: number; tokens: number; cacheHitsSaved: number } | null;
  /** First line of the health section, or null when healthy. */
  healthHeadline: string | null;
  escalated: boolean;
}

function computeHighlights(
  digest: ScrapeDigest,
  opts: { dateCacheTotal: number; categoryCacheTotal: number },
): DigestHighlights {
  const { totalProcessed, date, category, price, deepseek, health } = digest;
  const calls = deepseek?.total_api_calls ?? 0;
  const tokens = deepseek?.total_tokens?.total ?? 0;
  const cacheHitsSaved = opts.dateCacheTotal + opts.categoryCacheTotal;

  // Summarise health as the single most urgent fact rather than re-rendering the
  // section: an escalated zero-streak outranks a fetch failure, which outranks a
  // 404 (upstream data rot, explicitly no action — see renderHealthSection).
  let healthHeadline: string | null = null;
  if (health) {
    const sourcesOf = (xs: Array<{ source: string }>) => [...new Set(xs.map((x) => x.source))];
    const blocked = (health.fetchFailures ?? []).filter(needsAction);
    const notFound = (health.fetchFailures ?? []).filter(isDeadLink);
    const scattered = sourcesOf((health.fetchFailures ?? []).filter((f) => f.scattered));
    // Name only the sources whose streak reached the threshold: 2026-10-13 the
    // subject escalated on structure warnings and this line read "dry 3+ days:
    // natgallery" for a 1-day zero. The escalating causes come first, so the
    // headline names the reason the subject says ACTION REQUIRED; the one
    // exception is the Eventbrite 404 sweep's budget line, below.
    const dry = health.zeroFoundSources.filter(
      (s) => (health.zeroStreaks?.[s] ?? 0) >= ZERO_STREAK_ALERT_DAYS,
    );
    const warnings = health.structureWarnings ?? [];
    const structure = sourcesOf(warnings.filter((w) => isParserBreak(w)));
    const database = sourcesOf(warnings.filter((w) => w.kind === "database"));
    const missingPages = sourcesOf(warnings.filter((w) => w.kind === "listing-404"));
    const isSweepCap = (w: { selector: string }) => w.selector === EVENTBRITE_SWEEP_BUDGET_SELECTOR;
    const sweepCap = warnings.find((w) => w.truncation === "budget" && isSweepCap(w));
    const overBudget = sourcesOf(
      warnings.filter((w) => w.truncation === "budget" && !isSweepCap(w)),
    );
    const ceilinged = sourcesOf(warnings.filter((w) => w.truncation === "upstream"));
    if (health.failedSources.length > 0) {
      healthHeadline = `FAILED: ${health.failedSources.join(", ")}`;
    } else if (dry.length > 0) {
      healthHeadline = `dry ${ZERO_STREAK_ALERT_DAYS}+ days: ${dry.join(", ")}`;
    } else if (blocked.length > 0) {
      healthHeadline = sourcesByCause(blocked)
        .map(([cause, sources]) => `${FETCH_CAUSES[cause].glance}: ${sources.join(", ")}`)
        .join("; ");
    } else if (missingPages.length > 0) {
      healthHeadline = `listing page missing: ${missingPages.join(", ")}`;
    } else if (structure.length > 0) {
      healthHeadline = `parser structure changed: ${structure.join(", ")}`;
    } else if (database.length > 0) {
      healthHeadline = `database step failed: ${database.join(", ")}`;
    } else if (overBudget.length > 0) {
      healthHeadline = `listing truncated by our fetch budget: ${overBudget.join(", ")}`;
    } else if ((health.ruleReadFailures ?? []).length > 0) {
      const byKind = ruleFailuresByKind(health.ruleReadFailures ?? []);
      const sources = new Set(byKind.flatMap(([, bySource]) => [...bySource.keys()]));
      const which = byKind.length === 1 ? `${byKind[0][0]} ` : "";
      healthHeadline = `learned ${which}rules could not be read: ${[...sources].join(", ")}`;
    } else if (health.zeroStreaksReadFailure) {
      healthHeadline = "dry-day counts could not be read from scraper_runs";
    } else if ((health.eventbriteCleanup?.failures ?? []).length > 0) {
      const steps = (health.eventbriteCleanup?.failures ?? []).map((f) => f.step);
      healthHeadline = `Eventbrite cleanup failed: ${steps.join(", ")}`;
    } else if ((health.ruleFailures ?? []).length > 0) {
      const byKind = ruleFailuresByKind(health.ruleFailures ?? []);
      const sources = new Set(byKind.flatMap(([, bySource]) => [...bySource.keys()]));
      const which = byKind.length === 1 ? `${byKind[0][0]} ` : "";
      healthHeadline = `learned ${which}rules threw: ${[...sources].join(", ")}`;
    } else if (health.zeroFoundSources.length > 0) {
      healthHeadline = `zero events: ${health.zeroFoundSources.join(", ")}`;
    } else if (sweepCap) {
      // It escalates, yet ranks below zero events: past 500 active rows it is
      // on every run, and above them it hid each new failure behind the same
      // headline (#393 review). Needs action still lists it.
      healthHeadline = `${sweepCap.source} ${sweepCap.detail}`;
    } else if (scattered.length > 0) {
      healthHeadline = `a few failed fetches: ${scattered.join(", ")} (too few to be a block)`;
    } else if (ceilinged.length > 0) {
      // Below zero-events: a ceiling we chose not to pass is the least urgent
      // fact that still deserves the line, and it never escalates.
      healthHeadline = `listing truncated: ${ceilinged.join(", ")} (upstream ceiling, no action)`;
    } else if (notFound.length > 0) {
      const n = notFound.reduce((sum, f) => sum + (f.count ?? 1), 0);
      healthHeadline = `${n} dead upstream link${n === 1 ? "" : "s"} (no action)`;
    }
  }

  return {
    totalProcessed,
    dateAutoResolved: date.autoResolved.length,
    dateNeedsReview: date.needsReview.length,
    categoryFixed: category.fixed.length,
    categoryRules: category.rulesSaved,
    priceFixed: price.fixed.length,
    deepseek: calls > 0 || cacheHitsSaved > 0 ? { calls, tokens, cacheHitsSaved } : null,
    healthHeadline,
    escalated: health ? hasEscalatedHealth(health) : false,
  };
}

/**
 * AT A GLANCE — the scannable header for the TEXT part.
 *
 * The body is ~150 lines of per-event logs on a normal run and every number in
 * it renders at identical weight, so the two an operator acts on (how much
 * landed, what it cost) had to be hunted for. Same lesson as the 2026-08-24
 * subject-line escalation: a figure that is present but not prominent is a
 * figure that goes unread.
 *
 * Markers are deliberately sparse — ⚠️ only for things needing attention, ➖ for
 * a genuine nothing-happened. If every line carried an icon the icons would
 * carry no information.
 */
function renderHighlights(h: DigestHighlights): string {
  const lines = ["  AT A GLANCE", `  ▸ ${fmtNum(h.totalProcessed)} events processed`];

  const reviewMark = h.dateNeedsReview > 0 ? "  ⚠️ REVIEW" : "";
  lines.push(
    `  ▸ Date:     ${h.dateAutoResolved} auto-resolved · ${h.dateNeedsReview} need review${reviewMark}`,
  );
  lines.push(`  ▸ Category: ${h.categoryFixed} reclassified · ${h.categoryRules} rules saved`);
  lines.push(`  ▸ Price:    ${h.priceFixed} corrected${h.priceFixed === 0 ? "  ➖" : ""}`);

  if (h.deepseek) {
    const d = h.deepseek;
    lines.push(
      `  ▸ DeepSeek: ${d.calls} call${d.calls === 1 ? "" : "s"} · ${fmtNum(d.tokens)} tok · ` +
        `${fmtNum(d.cacheHitsSaved)} cache hits saved`,
    );
  }

  if (h.healthHeadline) {
    lines.push(`  ▸ Health:   ${h.escalated ? "⛔" : "⚠️"} ${h.healthHeadline}`);
  }

  return lines.join("\n");
}

/** HTML-escape untrusted text (scraped titles, upstream error strings). */
function esc(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

const MONO = "ui-monospace,SFMono-Regular,Menlo,Consolas,monospace";

/** Palette shared by the tiles and the body highlighter. */
/**
 * Palette shared by the tiles and the body highlighter.
 *
 * GitHub's light-theme accents, chosen because they are already tuned to sit on
 * a near-white ground at small sizes and to stay distinguishable for the common
 * red/green colour-vision deficiencies — the section hues (purple / pink / blue)
 * differ in lightness as well as hue, so they do not rely on hue alone. Every
 * pairing is also carried by weight or position, never colour on its own:
 * `[one-off]` vs `[rule saved]` differ in boldness, a zero counter is dimmed as
 * well as grey. A client that strips colour still yields a readable digest.
 */
const C = {
  alert: "#cf222e",
  warn: "#9a6700",
  source: "#0969da",
  ok: "#1a7f37",
  muted: "#8c959f",
  text: "#1f2328",
  /** Date/time domain — resolved timestamps and the Date section header. */
  date: "#8250df",
  /** Category domain — the new label a batch decided on, and its header. */
  category: "#bf3989",
  /**
   * Spend — every token figure and the DeepSeek section header.
   *
   * Its OWN hue rather than reusing `warn`. Amber was doing double duty for
   * "a source needs attention" and "this is what the run cost", which are
   * unrelated facts that happened to sit two lines apart in the digest; a reader
   * scanning for one kept landing on the other. Teal also stays clear of
   * `source` blue and `date` purple, so the DeepSeek block cannot be mistaken
   * for a per-event line.
   */
  spend: "#0f7c81",
};

/**
 * Syntax-highlight the ALREADY-ESCAPED digest body.
 *
 * ORDER IS A SECURITY PROPERTY: this runs on `esc()` output, never before it.
 * Escaping first means a scraped event title reading
 * `<b style="color:#cf222e">42</b>` has already become inert `&lt;b …`, so the
 * only real tags in the result are the ones added here. Highlighting first and
 * escaping after would destroy those tags; highlighting raw text and skipping
 * the escape would make every event title an injection vector. A test pins the
 * order by feeding a title shaped like this function's own output.
 *
 * What gets emphasis, and why only these:
 *   - section rules (────) — the only structural landmarks in a ~150-line body
 *   - the NUMBER in `Label: N` — the label is constant, the count is the news
 *   - token figures — the spend signal, prioritised by the operator
 *   - `(source)` — scanning for one repeated source is how a single broken
 *     scraper is spotted; this is what the 2026-08-24 silent breaks needed
 *   - ⚠️ / ⛔ / FAILED / ACTION REQUIRED lines — the whole point of the digest
 *
 * ZERO is deliberately greyed rather than bolded. `Needs review: 0` is the
 * healthy steady state; rendering it at the same weight as a real 12 is exactly
 * how a line stops being read. Same reasoning as the sparse markers in the text
 * summary — emphasis only means something while it stays scarce.
 *
 * Operates line-by-line: a line already claimed as an alert is not re-processed,
 * so nested replacements can't produce tags inside tag attributes.
 */
function highlightBody(escaped: string): string {
  const num = (n: string) =>
    n === "0" ? `<span style="color:${C.muted}">0</span>` : `<b>${n}</b>`;

  return escaped
    .split("\n")
    .map((line) => {
      // Section rules — each block gets the hue of its own domain, so finding
      // "the spend section" while scrolling is a colour jump rather than a read.
      // Colour is redundant here, never load-bearing: the header text still
      // names the section.
      if (/^────.*────$/.test(line)) {
        const hue = /Date/.test(line)
          ? C.date
          : /Category/.test(line)
            ? C.category
            : /DeepSeek/.test(line)
              ? C.spend
              : /Price/.test(line)
                ? C.ok
                : C.text;
        return `<b style="color:${hue}">${line}</b>`;
      }
      // The report banner and the ═/AT A GLANCE header lines.
      if (/^={4,}$/.test(line) || /^SG Today Scraper Report$/.test(line)) {
        return `<b>${line}</b>`;
      }

      // Alert lines: claimed whole, so the number/source passes below cannot
      // inject markup into the style attribute this adds.
      if (/ACTION REQUIRED|FAILED \(threw\)|^⛔/.test(line)) {
        return `<b style="color:${C.alert}">${line}</b>`;
      }
      // The health summary's calm tiers, and the heading its evidence sits
      // under — green so "nothing to do" reads as settled at a glance.
      if (line.startsWith("✅")) {
        return `<b style="color:${C.ok}">${line}</b>`;
      }
      if (line.startsWith("Details (the evidence")) {
        return `<b>${line}</b>`;
      }
      if (
        /^⚠️|Scraper Health|Fetch failures|Parser structure changed|Database step failed|Listing truncated|Learned date rules that threw/.test(
          line,
        )
      ) {
        return `<b style="color:${C.warn}">${line}</b>`;
      }

      let out = line;

      // Quoted event titles FIRST. They are the one span that may contain
      // arbitrary upstream text — digits, "(brackets)", the word "resolved" — so
      // colouring them up front stops the later rules from matching inside a
      // title and gives the line's subject a colour of its own.
      //
      // Anchored to the digest's OWN quoting, not to any pair of quotes: every
      // renderer emits a title as `"…"` either after `- ` or at line start. A
      // scraped title may itself contain a quote character (which escapes to
      // `&quot;`), and pairing on quotes alone then split one title into two
      // mis-coloured spans — a test feeds exactly such a title. Matching to the
      // LAST `&quot;` on the line keeps the whole title in one span.
      out = out.replace(
        /^(\s*-?\s*)&quot;(.*)&quot;/,
        (_m, lead: string, t: string) =>
          `${lead}<span style="color:${C.text}">&quot;${t}&quot;</span>`,
      );

      // Category transitions: `[others] -> [music]`. The NEW label is the
      // decision worth reading; the old one is context, so it dims.
      out = out.replace(
        /\[([a-z, ]+)\](\s*-&gt;\s*)\[([a-z, ]+)\]/g,
        (_m, oldC: string, arrow: string, newC: string) =>
          `<span style="color:${C.muted}">[${oldC}]</span>${arrow}` +
          `<b style="color:${C.category}">[${newC}]</b>`,
      );

      // Resolved timestamps. A mis-parsed date is this project's most common
      // data defect and this is the field an operator eyeballs for it.
      out = out.replace(
        /\b(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:[+-]\d{2}:\d{2}|Z)?)/g,
        (_m, ts: string) => `<b style="color:${C.date}">${ts}</b>`,
      );

      // Per-call outcome verdicts.
      out = out.replace(
        /→ (resolved|saved|applied)\b/g,
        (_m, w: string) => `→ <b style="color:${C.ok}">${w}</b>`,
      );
      out = out.replace(
        /→ (failed|rejected|error|no-rule|unresolved)\b/g,
        (_m, w: string) => `→ <b style="color:${C.alert}">${w}</b>`,
      );

      // `[rule saved]` is the outcome that stops future spend on this format;
      // `[one-off]` is the unremarkable default and dims.
      out = out.replace(/\[rule saved\]/g, `<b style="color:${C.ok}">[rule saved]</b>`);
      out = out.replace(/\[one-off\]/g, `<span style="color:${C.muted}">[one-off]</span>`);

      // `Needs review:  3` → red when non-zero, grey when 0. Its own rule
      // because it is the only counter that means "a human must act".
      out = out.replace(
        /^(Needs review:\s*)(\d+)$/,
        (_m, label: string, n: string) =>
          label +
          (n === "0"
            ? `<span style="color:${C.muted}">0</span>`
            : `<b style="color:${C.alert}">${n}</b>`),
      );

      // Remaining `Label: N` counters (Auto-resolved, Rules saved, Events
      // reclassified, Total processed, Batches, …). Anchored to line start so a
      // colon inside an event title is never matched.
      // `Total tokens:` is deliberately NOT matched here — it is spend, and the
      // token block below owns it. Without this guard the generic rule claimed
      // the figure first and rendered the run's total cost as an ordinary
      // black-bold counter while its label went amber.
      out = out.replace(/^([A-Z][A-Za-z/ .-]*:\s*)(\d[\d,]*)\b/, (m, label: string, n: string) =>
        m.startsWith("Total tokens:") ? m : label + num(n),
      );

      // TOKEN FIGURES — amber throughout, because spend is one of the two axes
      // the operator prioritised. A count appears in five distinct shapes and
      // every one is covered here; the earlier version highlighted only the
      // `N tok` form and the LABELS, which left the grand total — the single
      // number saying what the run cost — rendering at plain body weight.
      //
      // The amber means "this is money". Cache hits stay green (a saving, not a
      // cost) and plain counters stay black-bold, so the hue keeps its meaning.

      // 1. `12,306 tok` in the per-call log. `?` is excluded by \d — an omitted
      //    usage must never read as a figure, let alone a free call.
      out = out.replace(
        /\b(\d[\d,]*) tok\b/g,
        (_m, n: string) => `<b style="color:${C.spend}">${n}</b> tok`,
      );

      // 2. `(in 8,268 / out 27,116)` — the split matters on its own: out ≫ in is
      //    the signature of the rule-generation blowup behind commit ec034b1d.
      out = out.replace(
        /\b(in|out) (\d[\d,]*)\b/g,
        (_m, w: string, n: string) => `${w} <b style="color:${C.spend}">${n}</b>`,
      );

      // 3. `Total tokens: 35,384` and 4. the `TOTAL  35,384` table row. The
      //    label AND its figure, so the row reads as one amber unit. Applied
      //    before the generic `Label: N` counter rule below, which would
      //    otherwise claim the number as an ordinary black-bold count.
      out = out.replace(
        /\b(Total tokens|TOTAL)\b(:?\s+)(\d[\d,]*)/g,
        (_m, label: string, gap: string, n: string) =>
          `<b style="color:${C.spend}">${label}</b>${gap}<b style="color:${C.spend}">${n}</b>`,
      );
      // 5. Per-(source × kind) rows: `category  4 calls  35,384`. The trailing
      //    total has no label of its own, so it is anchored to `N calls`.
      out = out.replace(
        /(\d+ calls?\s+)(\d[\d,]*)/g,
        (_m, calls: string, n: string) => `${calls}<b style="color:${C.spend}">${n}</b>`,
      );
      // Any remaining bare `Total tokens` / `TOTAL` label (a legacy snapshot with
      // no usage reported renders the label alone).
      out = out.replace(
        /\b(?:Total tokens|TOTAL)\b(?!<)/g,
        (m) => `<b style="color:${C.spend}">${m}</b>`,
      );

      // Cache hits — the "calls we did not pay for" figure. MUST run before the
      // `(source)` rule below, which would otherwise match this line's literal
      // "(saved)" and colour the word instead of the number.
      out = out.replace(
        /(cache hits \(saved\):\s*)(\d[\d,]*)/gi,
        (_m, label: string, n: string) => `${label}<b style="color:${C.ok}">${n}</b>`,
      );

      // `(sportshub)` on per-event lines. The exclusion list holds English words
      // that appear parenthesised in digest prose and are not source names —
      // without it "(saved)" / "(threw)" render as if they were scrapers.
      out = out.replace(/\(([a-z][a-z0-9-]{2,})\)/g, (m, s: string) =>
        /^(saved|threw|timeout|free|s|es)$/.test(s)
          ? m
          : `<span style="color:${C.source}">(${s})</span>`,
      );

      return out;
    })
    .join("\n");
}

/**
 * The HTML alternative part.
 *
 * Design constraints, all imposed by mail clients rather than taste:
 *   - INLINE styles only. Gmail strips `<style>` blocks in several contexts,
 *     which would leave a bare unstyled dump.
 *   - Tables, not flexbox, for the tile row — Outlook's Word engine ignores
 *     modern layout.
 *   - The detail sections are emitted verbatim inside `<pre>` with a monospace
 *     stack. `renderCallLog` / `renderTokenUsage` align their columns with
 *     `padEnd`, so a proportional font would destroy the alignment that code
 *     exists to create. Re-implementing those tables as HTML would mean two
 *     formats to keep in sync — the digest already learned that lesson with
 *     numbers that disagree.
 *   - No dark-mode media query: support is inconsistent and a half-applied one
 *     inverts some panels and not others. Explicit light colours read correctly
 *     in both, since clients that force-invert do so wholesale.
 */
/**
 * One column of an HTML digest table.
 *
 * `align: "right"` is for figures only — magnitudes are compared by reading down
 * a column, and a ragged right edge defeats that. `nowrap` protects short atomic
 * values (a source name, a timestamp) from being broken mid-token when a long
 * title squeezes the row.
 */
interface Col {
  head: string;
  align?: "right";
  nowrap?: boolean;
  /** Pre-built HTML for the cell. MUST already be escaped by the caller. */
  cell: (row: never) => string;
}

/**
 * Render one bordered + zebra table.
 *
 * Table markup rather than divs because Outlook's Word rendering engine ignores
 * flexbox and grid, and inline styles on every cell because Gmail strips
 * <style> blocks in several contexts — the same two constraints that shaped the
 * tile row.
 *
 * Cell content arrives ALREADY ESCAPED from the caller. This function adds only
 * structure, so a scraped event title cannot introduce markup through a cell —
 * the same escape-then-decorate order `highlightBody` documents, and a test
 * feeds an <img onerror> title through a cell to pin it.
 *
 * Returns "" for an empty row set: a table with nothing but a header row is
 * chrome without information, and the digest already omits empty sections.
 */
function renderTable<T>(
  title: string,
  cols: Array<Col & { cell: (row: T) => string }>,
  rows: T[],
): string {
  if (rows.length === 0) return "";

  const th = cols
    .map(
      (c) =>
        // `scope="col"` so a screen reader can associate each cell with its
        // header — without it "sportshub" is announced with no hint that it is
        // the Source. Found by the Web Interface Guidelines review.
        `<th scope="col" style="font:600 11px/1.4 -apple-system,Segoe UI,sans-serif;` +
        `color:#57606a;text-transform:uppercase;letter-spacing:.4px;` +
        `text-align:${c.align ?? "left"};padding:7px 10px;` +
        `border-bottom:2px solid #d1d9e0;white-space:nowrap">${esc(c.head)}</th>`,
    )
    .join("");

  const tr = rows
    .map((row, i) => {
      const bg = i % 2 === 1 ? "#f6f8fa" : "#ffffff";
      const td = cols
        .map(
          (c) =>
            `<td style="font:12px/1.5 ${MONO};font-variant-numeric:tabular-nums;` +
            `color:#1f2328;text-align:${c.align ?? "left"};padding:6px 10px;` +
            `border-bottom:1px solid #eaeef2;vertical-align:top` +
            `${c.nowrap ? ";white-space:nowrap" : ";word-break:break-word"}">${c.cell(row)}</td>`,
        )
        .join("");
      return `<tr style="background:${bg}">${td}</tr>`;
    })
    .join("");

  return (
    // <h3>: a table title is subordinate to the <h2> section card that holds it,
    // completing the h1 → h2 → h3 hierarchy the guidelines ask for. First-child
    // top margin is handled by the card's own padding.
    `<h3 style="font:600 13px/1.4 -apple-system,Segoe UI,sans-serif;color:#57606a;` +
    `text-transform:uppercase;letter-spacing:.5px;margin:20px 0 7px">${esc(title)}</h3>` +
    // NO role="presentation" here. This is a DATA table, and that role tells a
    // screen reader to ignore the table semantics — which silenced all 41 <th>
    // headers and left a blind operator an unlabelled stream of numbers. The role
    // belongs only on the tile LAYOUT table. `<caption>` carries the accessible
    // name (visually hidden, since the styled title div above already shows it).
    `<table cellpadding="0" cellspacing="0" ` +
    `style="width:100%;border-collapse:collapse;border:1px solid #d1d9e0;` +
    `border-radius:4px;margin:0 0 4px">` +
    `<caption style="position:absolute;width:1px;height:1px;overflow:hidden;` +
    `clip:rect(0 0 0 0);white-space:nowrap">${esc(title)}</caption>` +
    `<thead><tr style="background:#f6f8fa">${th}</tr></thead><tbody>${tr}</tbody></table>`
  );
}

/**
 * Drop the list bodies that were promoted to tables, so the HTML part does not
 * show the same rows twice.
 *
 * Removes ONLY the bulleted body under each promoted heading — the counters
 * ("Auto-resolved: 6", "Rules saved: 14") stay, because they summarise the table
 * rather than repeat it, and the TOTAL/`Tokens by source` figures still appear in
 * the aggregate lines an operator reconciles against the DeepSeek console.
 *
 * Anchored on the exact headings the renderers emit and stops at the first blank
 * line, so an unrecognised block is left untouched rather than silently eaten —
 * a heading rename makes the HTML show a duplicate (visible, harmless) instead of
 * dropping data (invisible, not).
 *
 * The TEXT part never goes through this: it keeps every line it has today.
 */
function stripTabulatedBlocks(section: string): string {
  // Headed blocks: the heading plus its indented / bulleted body go.
  const PROMOTED = [
    "Auto-Resolved:",
    "Needs Manual Review:",
    "Calls by event (",
    "Tokens by source:",
    "Rule learning:",
    "Events in category batches (",
  ];
  // Self-contained lines with no body of their own. `Date (N calls) by source:`
  // and `Price (…)` DO have a bulleted body, which the skip logic below consumes.
  const PROMOTED_RE = [
    /^Date cache hits \(saved\):/,
    /^Category cache hits \(saved\):/,
    /^ {2}of which via normalised title:/,
    /^Date \(\d+ calls?.*\) by source:$/,
    /^Price \(\d+ calls?\) by source:$/,
  ];
  const lines = section.split("\n");
  const kept: string[] = [];
  let skipping = false;

  for (const line of lines) {
    if (PROMOTED.some((p) => line.startsWith(p)) || PROMOTED_RE.some((r) => r.test(line))) {
      skipping = true;
      continue;
    }
    // A blank line ends the block; the "- " prefix is its body.
    if (skipping) {
      if (line.trim() === "") {
        skipping = false;
        continue;
      }
      if (line.startsWith("- ") || line.startsWith("  ")) continue;
      skipping = false;
    }
    kept.push(line);
  }

  // The category / price fix lists have no heading of their own — they are a
  // bare bulleted block right after the counters. Drop those bullets only in the
  // sections whose lists became tables.
  if (section.startsWith("──── Category ────")) {
    return kept
      .filter((l) => !l.startsWith('- "'))
      .join("\n")
      .trimEnd();
  }
  return kept.join("\n").trimEnd();
}

/** `2026-11-06T16:00:00+00:00` → `2026-11-06 16:00` for a table cell. */
/**
 * Render a timestamp for the digest, in SGT.
 *
 * Was a regex slice of the ISO digits, which is only correct when the string
 * happens to be written in SGT. It is not always: `auto-fix.ts` builds
 * `"...T00:00:00+08:00"` for a fresh answer, while the same answer replayed
 * from `deepseek_date_cache` (a `timestamptz` column) comes back as
 * `"2026-09-20T16:00:00+00:00"`. Slicing that printed SGT midnight as
 * "2026-09-20 16:00" — one day early, with a 16:00 that is not a start time at
 * all. On 2026-09-05 all six auto-resolved rows were cache hits, so all six
 * were wrong, and the raw text of each ("21 - 27 Sep 2026" against a printed
 * 2026-09-20) is what gives it away.
 *
 * Converting rather than slicing also makes the two shapes render identically,
 * so an event no longer reads differently on the day it was paid for than on
 * the days it is served from cache.
 *
 * Exported for the test that pins those live values.
 */
export function renderDigestTime(iso: string): string {
  const dt = fromISO(iso);
  // Unparseable input is shown verbatim rather than blanked — a malformed
  // timestamp is exactly the defect this column exists to reveal.
  if (!dt.isValid) return iso;
  return dt.setZone(SGT).toFormat("yyyy-MM-dd HH:mm");
}

/**
 * Every uniform list as a table, GROUPED BY the digest section it belongs to.
 *
 * Keyed rather than returned as one flat string: the first cut emitted all eight
 * tables in a run and pushed every counter into a single <pre> below them, which
 * left "Auto-resolved: 3" several screens from the table it summarises and the
 * spend totals separated from the token tables they total. `renderHtml` uses
 * these keys to interleave each section's counters with its own tables.
 *
 * Only uniform lists are here: every row of each carries the same fields, so the
 * grid is the shape the data already had. Scalar counters and the health lines
 * stay as prose — a one-cell table is chrome, and health prose varies in shape
 * per warning type, so forcing a grid there would make "is a table" stop meaning
 * "has columns".
 */
interface SectionTables {
  date: string;
  category: string;
  deepseek: string;
}

function renderTables(digest: ScrapeDigest): SectionTables {
  const dateOut: string[] = [];
  const categoryOut: string[] = [];
  const out: string[] = [];
  const { date, category, deepseek } = digest;

  dateOut.push(
    renderTable<AutoResolvedItem>(
      "Date / Time — auto-resolved",
      [
        { head: "Event", cell: (e) => `<span>${esc(e.title)}</span>` },
        {
          head: "Source",
          nowrap: true,
          cell: (e) => `<span style="color:${C.source}">${esc(e.source)}</span>`,
        },
        {
          head: "Resolved to",
          nowrap: true,
          cell: (e) => `<b style="color:${C.date}">${esc(renderDigestTime(e.time))}</b>`,
        },
        {
          head: "Rule",
          nowrap: true,
          cell: (e) =>
            e.ruleSaved
              ? `<b style="color:${C.ok}">saved</b>`
              : `<span style="color:${C.muted}">one-off</span>`,
        },
      ],
      date.autoResolved,
    ),
  );

  dateOut.push(
    renderTable<NeedsReviewItem>(
      "Date / Time — needs manual review",
      [
        { head: "Event", cell: (e) => `<span>${esc(e.title)}</span>` },
        {
          head: "Source",
          nowrap: true,
          cell: (e) => `<span style="color:${C.source}">${esc(e.source)}</span>`,
        },
        {
          head: "Confidence",
          align: "right",
          cell: (e) => `<b style="color:${C.alert}">${e.confidence}</b>`,
        },
        { head: "Raw text", cell: (e) => `<span>${esc(e.rawText.slice(0, 60))}</span>` },
      ],
      date.needsReview,
    ),
  );

  categoryOut.push(
    renderTable<CategoryFixItem>(
      "Category — reclassified",
      [
        { head: "Event", cell: (e) => `<span>${esc(e.title)}</span>` },
        {
          head: "Source",
          nowrap: true,
          cell: (e) => `<span style="color:${C.source}">${esc(e.source)}</span>`,
        },
        {
          head: "From",
          nowrap: true,
          cell: (e) => `<span style="color:${C.muted}">${esc(e.oldCategory.join(", "))}</span>`,
        },
        {
          head: "To",
          nowrap: true,
          cell: (e) => `<b style="color:${C.category}">${esc(e.newCategory.join(", "))}</b>`,
        },
      ],
      category.fixed,
    ),
  );

  const calls = deepseek?.calls ?? [];
  out.push(
    renderTable<(typeof calls)[number]>(
      "DeepSeek — calls by event",
      [
        {
          head: "Source",
          nowrap: true,
          cell: (c) => `<span style="color:${C.source}">${esc(c.source)}</span>`,
        },
        { head: "Event", cell: (c) => `<span>${esc(c.title)}</span>` },
        { head: "Kind", nowrap: true, cell: (c) => `<span>${esc(c.kind)}</span>` },
        {
          head: "Outcome",
          nowrap: true,
          cell: (c) => {
            // `truncated` is listed explicitly: it matches none of the words
            // below, so a ceiling cut-off would have rendered in the OK colour
            // — a wasted call reading as a good one.
            const bad = /fail|reject|error|unresolved|truncated/i.test(c.outcome);
            return `<b style="color:${bad ? C.alert : C.ok}">${esc(c.outcome)}</b>`;
          },
        },
        {
          head: "Tokens",
          align: "right",
          nowrap: true,
          cell: (c) => {
            // `?` (not 0) when the provider omitted usage — an unknown cost must
            // never read as a free call, the same rule the text log follows.
            if (!c.usage) return `<span style="color:${C.muted}">?</span>`;
            // `↑` for a ceiling escalation, `×N` for a transport retry — the
            // text renderer draws the same distinction, and the two need
            // opposite fixes. This variable used to be named `retries` and
            // print `×N` for both.
            const extra =
              (c.attempts ?? 1) > 1
                ? c.escalated
                  ? ` <span style="color:${C.warn}" title="escalated to the raised ceiling">↑</span>`
                  : ` ×${c.attempts}`
                : "";
            return `<b style="color:${C.spend}">${fmtNum(c.usage.total)}</b>${extra}`;
          },
        },
      ],
      calls,
    ),
  );

  const usage = deepseek?.token_usage_by_source ?? {};
  const usageRows = Object.entries(usage)
    .flatMap(([source, byKind]) =>
      Object.entries(byKind).map(([kind, b]) => ({ source, kind, ...b! })),
    )
    .sort((a, b) => b.total - a.total);
  if (usageRows.length > 0) {
    const t = deepseek?.total_tokens;
    // The TOTAL row is a real <tbody> row, not a <tfoot>: several clients drop
    // tfoot styling, and the grand total is the one figure that must not
    // silently lose its emphasis. `isTotal` discriminates it explicitly rather
    // than by probing for absent fields.
    type UsageRow = {
      isTotal: boolean;
      source: string;
      kind: string;
      calls: number;
      total: number;
      prompt: number;
      completion: number;
    };
    const tableRows: UsageRow[] = usageRows.map((r) => ({ ...r, isTotal: false }));
    if (t) {
      tableRows.push({
        isTotal: true,
        source: "",
        kind: "",
        calls: 0,
        total: t.total,
        prompt: t.prompt,
        completion: t.completion,
      });
    }

    out.push(
      renderTable<UsageRow>(
        "DeepSeek — tokens by source",
        [
          {
            head: "Source",
            nowrap: true,
            cell: (r) =>
              r.isTotal
                ? `<b style="color:${C.spend}">TOTAL</b>`
                : `<span style="color:${C.source}">${esc(r.source)}</span>`,
          },
          { head: "Kind", nowrap: true, cell: (r) => (r.isTotal ? "" : esc(r.kind)) },
          { head: "Calls", align: "right", cell: (r) => (r.isTotal ? "" : String(r.calls)) },
          {
            head: "Tokens",
            align: "right",
            nowrap: true,
            cell: (r) => `<b style="color:${C.spend}">${fmtNum(r.total)}</b>`,
          },
          {
            head: "In / out",
            align: "right",
            nowrap: true,
            cell: (r) =>
              `<span style="color:${C.muted}">${fmtNum(r.prompt)} / ${fmtNum(r.completion)}</span>`,
          },
        ],
        tableRows,
      ),
    );
  }

  // Cache hits — the calls we did NOT pay for. Date and category caches share
  // one table with a `Cache` column: they answer the same question and splitting
  // them into two near-identical grids reads as more structure than there is.
  //
  // Was a "·"-joined run that grew a segment per source — the 2026-09-01 digest
  // had ten on one wrapped line, which is precisely the shape a column fixes.
  type CacheRow = { cache: string; source: string; hits: number; viaTitle: number | null };
  const titleHits = deepseek?.category_cache_title_hits_by_source ?? {};
  const cacheRows: CacheRow[] = [
    ...Object.entries(deepseek?.date_cache_hits_by_source ?? {}).map(([source, hits]) => ({
      cache: "date",
      source,
      hits,
      // The normalised-title fallback is category-only, so a date row has no
      // sub-count. `null` renders as an em dash, not a misleading 0.
      viaTitle: null,
    })),
    ...Object.entries(deepseek?.category_cache_hits_by_source ?? {}).map(([source, hits]) => ({
      cache: "category",
      source,
      hits,
      viaTitle: titleHits[source] ?? 0,
    })),
  ].sort((a, b) => b.hits - a.hits);

  out.push(
    renderTable<CacheRow>(
      "DeepSeek — cache hits (calls avoided)",
      [
        { head: "Cache", nowrap: true, cell: (r) => esc(r.cache) },
        {
          head: "Source",
          nowrap: true,
          cell: (r) => `<span style="color:${C.source}">${esc(r.source)}</span>`,
        },
        {
          head: "Cache hits (saved)",
          align: "right",
          cell: (r) => `<b style="color:${C.ok}">${fmtNum(r.hits)}</b>`,
        },
        {
          head: "via title",
          align: "right",
          cell: (r) =>
            r.viaTitle === null
              ? `<span style="color:${C.muted}">—</span>`
              : `<span style="color:${C.muted}">${fmtNum(r.viaTitle)}</span>`,
        },
      ],
      cacheRows,
    ),
  );

  // Per-source call counts for EVERY kind. One table, `Kind` telling them
  // apart — they all answer "how many calls did this source cost", so separate
  // grids would be noise.
  //
  // It used to read only the date and price buckets, and `recordDateCall` used
  // to file occurrence and learn calls as `date`. Both showed on 2026-09-05:
  // gbtb's occurrence call was labelled `date`, the two category batches (80%
  // of the day's tokens) were absent entirely, and the rows summed to 5 under a
  // printed "Total API calls: 7". The rows now reconcile to that total, and
  // `email-call-count-table.test.ts` pins it.
  type CallCountRow = { kind: string; source: string; calls: number };
  const byKind = (kind: string, map: Record<string, number> | undefined): CallCountRow[] =>
    Object.entries(map ?? {}).map(([source, calls]) => ({ kind, source, calls }));
  const callCountRows: CallCountRow[] = [
    ...byKind("date", deepseek?.date_calls_by_source),
    ...byKind("occurrence", deepseek?.occurrence_calls_by_source),
    ...byKind("learn", deepseek?.learn_calls_by_source),
    ...byKind("price", deepseek?.price_calls_by_source),
    // Billed per BATCH across mixed sources, hence the synthetic source name —
    // the same one `token_usage_by_source` uses.
    ...(deepseek?.category_batches
      ? [{ kind: "category", source: "category-batch", calls: deepseek.category_batches }]
      : []),
  ].sort((a, b) => b.calls - a.calls);

  out.push(
    renderTable<CallCountRow>(
      "DeepSeek — calls by source",
      [
        { head: "Kind", nowrap: true, cell: (r) => esc(r.kind) },
        {
          head: "Source",
          nowrap: true,
          cell: (r) => `<span style="color:${C.source}">${esc(r.source)}</span>`,
        },
        {
          head: "Calls",
          align: "right",
          cell: (r) => `<b style="color:${C.spend}">${fmtNum(r.calls)}</b>`,
        },
      ],
      callCountRows,
    ),
  );

  // What phase-2 rule learning actually BOUGHT. The companion to the `learn`
  // rows in "tokens by source": those say what it cost, this says what came of
  // it. Rejection reasons stay individual rather than tallied — `unsafe-body`
  // (generated JS tried to escape its sandbox) must not hide among the
  // `failed-validation` that one-off prose produces as a matter of course.
  const learn = deepseek?.learn_outcomes ?? [];
  out.push(
    renderTable<(typeof learn)[number]>(
      `DeepSeek — rule learning (${learn.filter((o) => o.saved).length} of ${learn.length} saved)`,
      [
        {
          head: "Source",
          nowrap: true,
          cell: (o) => `<span style="color:${C.source}">${esc(o.source)}</span>`,
        },
        { head: "Event", cell: (o) => esc(o.title) },
        {
          head: "Verdict",
          nowrap: true,
          cell: (o) =>
            o.saved
              ? `<b style="color:${C.ok}">saved</b>`
              : `<span style="color:${C.alert}">${esc(o.reason ?? "rejected")}</span>`,
        },
        {
          head: "Pattern",
          nowrap: true,
          cell: (o) =>
            o.saved
              ? `<span style="color:${C.date}">${esc(o.pattern_name ?? "?")}</span>`
              : `<span style="color:${C.muted}">—</span>`,
        },
      ],
      learn,
    ),
  );

  // The events inside each batched category call. A batch is billed as one call,
  // so its row in "calls by event" can only say "17 events" — naming the members
  // is what distinguishes a genuine mis-categorisation worth paying for from the
  // same event being re-sent every run because its cache write never landed.
  type BatchRow = { batch: string; source: string; title: string; id: string };
  const batchRows: BatchRow[] = (deepseek?.calls ?? [])
    .filter((c) => (c.batch_titles?.length ?? 0) > 0)
    .flatMap((c, bi) =>
      (c.batch_titles ?? []).map((t, j) => ({
        batch: `${bi + 1} (${c.outcome})`,
        source: (c.batch_sources ?? [])[j] ?? "",
        title: t,
        id: (c.batch_source_ids ?? [])[j] ?? "",
      })),
    );

  out.push(
    renderTable<BatchRow>(
      "DeepSeek — events in category batches",
      [
        { head: "Batch", nowrap: true, cell: (r) => esc(r.batch) },
        {
          head: "Source",
          nowrap: true,
          cell: (r) => `<span style="color:${C.source}">${esc(r.source)}</span>`,
        },
        { head: "Event", cell: (r) => esc(r.title) },
        {
          head: "Source id",
          nowrap: true,
          cell: (r) => `<span style="color:${C.muted}">${esc(r.id)}</span>`,
        },
      ],
      batchRows,
    ),
  );

  return {
    date: dateOut.filter(Boolean).join(""),
    category: categoryOut.filter(Boolean).join(""),
    deepseek: out.filter(Boolean).join(""),
  };
}

function renderHtml(
  h: DigestHighlights,
  sections: string[],
  subject: string,
  digest: ScrapeDigest,
  now: Date = new Date(),
): string {
  const tile = (label: string, value: string, note: string, accent: string) =>
    `<td style="padding:0 6px 0 0;vertical-align:top;width:33%">` +
    `<div style="background:#f6f8fa;border-left:3px solid ${accent};border-radius:4px;padding:10px 12px">` +
    `<div style="font:11px/1.3 -apple-system,Segoe UI,sans-serif;color:#57606a;` +
    `text-transform:uppercase;letter-spacing:.4px">${esc(label)}</div>` +
    `<div style="font:600 24px/1.25 -apple-system,Segoe UI,sans-serif;color:#1f2328;` +
    `margin-top:2px">${esc(value)}</div>` +
    `<div style="font:12px/1.4 -apple-system,Segoe UI,sans-serif;color:#57606a">${esc(note)}</div>` +
    `</div></td>`;

  // Volume and spend get the tiles — the two the operator asked to see first.
  const d = h.deepseek;
  const tiles = [
    tile(
      "Events processed",
      fmtNum(h.totalProcessed),
      `${h.dateAutoResolved} dated · ${h.categoryFixed} recategorised`,
      C.ok,
    ),
    d
      ? tile(
          "DeepSeek tokens",
          fmtNum(d.tokens),
          `${d.calls} call${d.calls === 1 ? "" : "s"} billed`,
          C.spend,
        )
      : tile("DeepSeek tokens", "0", "no calls this run", C.muted),
    d ? tile("Calls avoided", fmtNum(d.cacheHitsSaved), "served from cache", C.source) : "",
  ].join("");

  const rows: string[] = [];

  if (h.healthHeadline) {
    const accent = h.escalated ? C.alert : C.warn;
    const bg = h.escalated ? "#fff1f0" : "#fff8e5";
    rows.push(
      `<div style="background:${bg};border-left:3px solid ${accent};border-radius:4px;` +
        `padding:10px 12px;margin:0 0 14px;font:14px/1.45 -apple-system,Segoe UI,sans-serif;color:#1f2328">` +
        `<strong>${h.escalated ? "⛔ Action required" : "⚠️ Health"}</strong> — ` +
        `${esc(h.healthHeadline)}</div>`,
    );
  }

  rows.push(
    `<table role="presentation" cellpadding="0" cellspacing="0" ` +
      `style="width:100%;border-collapse:separate;margin:0 0 16px"><tr>${tiles}</tr></table>`,
  );

  // Sections, each self-contained: heading → its counters → its own tables.
  //
  // The text summary is dropped: the tiles above already say it, and in the HTML
  // part the two rendered one under the other. The TEXT part keeps it — it has no
  // tiles to replace it.
  //
  // Blocks promoted to tables are stripped from the prose, for the same reason:
  // rendering each one twice in the same email is worse than either form alone.
  // The counters are NOT stripped — "Auto-resolved: 3" summarises its table
  // rather than duplicating it, which is exactly why it belongs beside it.
  const tables = renderTables(digest);
  // Matched on the section's OWN heading line, not on `includes` over the whole
  // block: the DeepSeek section body contains a "Category:" sub-block (batch
  // counts), so a substring test over the block handed the DeepSeek section the
  // Category table and dropped every DeepSeek one.
  const tablesFor = (headingText: string): string => {
    // The releases section is a list, not prose: its text lines are replaced by
    // the real <ul> (renderUpcomingReleases), never escaped into the <pre>.
    if (headingText.includes("Ticket releases"))
      return renderUpcomingReleases(digest.upcomingReleases ?? [], now) ?? "";
    if (headingText.includes("Date")) return tables.date;
    if (headingText.includes("DeepSeek")) return tables.deepseek;
    if (headingText.includes("Category")) return tables.category;
    return "";
  };

  for (const raw of sections) {
    if (raw.startsWith("  AT A GLANCE")) continue;
    // The report banner is replaced by the subject line + tiles above.
    if (raw.startsWith("SG Today Scraper Report") || /^=+$/.test(raw.trim())) continue;
    if (raw.trim() === "") continue;

    const prose = stripTabulatedBlocks(raw);

    // The heading line is promoted out of the monospace block into a real
    // heading; `────` rules were a plain-text stand-in for one.
    const lines = prose.split("\n");
    const isRuled = /^────.*────$/.test(lines[0] ?? "");
    const heading = isRuled ? lines[0].replace(/─/g, "").trim() : null;
    const bodyLines = isRuled ? lines.slice(1) : lines;
    const body = heading?.includes("Ticket releases") ? "" : bodyLines.join("\n").trim();

    // Keyed off the heading only — see tablesFor.
    const sectionTables = heading ? tablesFor(heading) : "";

    // Nothing left to show once the tables took the rows and the heading was
    // lifted out — skip rather than emit an empty shell.
    if (!body && !sectionTables) continue;

    // Each section's hue plus a pre-mixed pale tint for its heading bar.
    //
    // Solid tints, NOT 8-digit hex alpha (`#8250df0f`): Outlook's Word engine
    // drops the alpha channel and renders the colour at full strength, which
    // would put white-on-purple-tinted text on a saturated purple bar. These are
    // the same hues composited on white at ~6%, computed once here.
    const [hue, tint] = heading
      ? /Date/.test(heading)
        ? [C.date, "#f5f1fe"]
        : /Category/.test(heading)
          ? [C.category, "#fdf0f6"]
          : /DeepSeek/.test(heading)
            ? [C.spend, "#eef7f7"]
            : /Price/.test(heading)
              ? [C.ok, "#eff7f1"]
              : [C.text, "#f6f8fa"]
      : [C.text, "#f6f8fa"];

    // Spacing carries the rest of the grouping: 32px above each title bar versus
    // 20px between a section's own table titles, so the between-section break
    // still dominates the within-section rhythm even where colour is stripped.
    const inner: string[] = [];

    if (body) {
      inner.push(
        // `font-variant-numeric:tabular-nums` keeps the padEnd-aligned columns
        // intact: in most monospace stacks the BOLD face is not metric-compatible
        // with the regular one, so emphasising a number mid-table shifted every
        // column after it. Tabular figures pin digit advance width across weights.
        `<pre style="font:12px/1.5 ${MONO};font-variant-numeric:tabular-nums;` +
          `color:#1f2328;background:#f6f8fa;` +
          `border:1px solid #d1d9e0;border-radius:4px;padding:12px 14px;` +
          `white-space:pre-wrap;word-break:break-word;overflow-x:auto;margin:0">` +
          // esc() FIRST, then highlight — see highlightBody's doc comment.
          highlightBody(esc(body)) +
          `</pre>`,
      );
    }

    if (sectionTables) inner.push(sectionTables);

    if (heading) {
      // A TINTED TITLE BAR, no wrapper. Two heavier treatments were tried and
      // rejected: a 3px coloured left rule on an indented wrapper (read as
      // decoration, and marks where a section starts but never where it ends),
      // then a full bordered card (too much chrome — the contents are already
      // nothing but bordered tables and panels, so the card boxed a box).
      //
      // What survives is the part that was actually doing the work: the heading
      // on its own pale bar in the section's hue. The bar spans the full column
      // width, so it reads as a divider between sections rather than an ornament
      // on one, and the bordered tables beneath supply their own edges. Contents
      // sit flush at the same left edge as the tiles — one column, no inset.
      rows.push(
        // The tint alone marks the section — no border on any side. A left rule
        // here was the same device already rejected once, just shorter, and the
        // pale ground plus the hue-coloured heading text is enough to separate
        // sections without adding another line to the page.
        `<div style="background:${tint};border-radius:4px;` +
          `padding:11px 14px;margin:32px 0 14px">` +
          // 20px/700 with tight tracking: the old 15px sat BELOW the 16px subject
          // line and only 2px above the 13px table titles it parents, which
          // inverted the hierarchy. <h2> gives assistive tech real section
          // navigation; margin is zeroed since the bar supplies the spacing.
          `<h2 style="font:700 20px/1.25 -apple-system,Segoe UI,sans-serif;` +
          `letter-spacing:-.01em;color:${hue};margin:0;text-wrap:balance">` +
          `${esc(heading)}</h2></div>` +
          inner.join(""),
      );
    } else {
      // The health block has no ──── rule of its own; it keeps its own emphasis
      // (amber/red heading text inside the <pre>) and is not carded.
      rows.push(...inner);
    }
  }

  return (
    // The charset meta is REQUIRED, not boilerplate: the digest is full of
    // non-ASCII (⚠️ ⛔ ➖ ▸, the ──── section rules, and event titles with CJK or
    // curly quotes). Without it a client defaults to Latin-1 and every one of
    // those renders as mojibake — verified in a browser before this line existed.
    // `lang` so a screen reader picks the right voice rather than guessing — this
    // digest mixes English prose with CJK and Tamil event titles.
    //
    // `color-scheme: light only` because the palette is deliberately light: it
    // stops a dark-mode client auto-inverting some panels and not others, which
    // is exactly what produces a half-inverted table. Both found by the Web
    // Interface Guidelines review.
    `<!doctype html><html lang="en"><head><meta charset="utf-8">` +
    `<meta name="color-scheme" content="light only">` +
    `<meta name="theme-color" content="#ffffff">` +
    `<meta name="viewport" content="width=device-width,initial-scale=1"></head>` +
    `<body style="margin:0;padding:16px;background:#ffffff">` +
    `<div style="max-width:760px;margin:0 auto">` +
    // <h1> — the document's one top-level heading, so the <h2> section cards
    // hang off something. `balance` keeps the long subject from leaving a
    // one-word widow when it wraps on a phone.
    `<h1 style="font:700 17px/1.35 -apple-system,Segoe UI,sans-serif;color:#1f2328;` +
    `letter-spacing:-.01em;margin:0 0 16px;text-wrap:balance">${esc(subject)}</h1>` +
    rows.join("") +
    `</div></body></html>`
  );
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
    date.activeRuleReadError !== undefined ||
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

  // One clock for both parts, so "in 2 days" cannot differ between them.
  const now = new Date();
  // Computed once, formatted twice (text + HTML) so the two parts cannot drift.
  const highlights = computeHighlights(digest, { dateCacheTotal, categoryCacheTotal });

  const sections: string[] = [
    "SG Today Scraper Report",
    "========================",
    `Total processed: ${totalProcessed}`,
    "",
    renderHighlights(highlights),
  ];

  // Health first — a failed / silently-empty source is the most urgent thing
  // for an operator to see, above the autofix accounting.
  if (healthSection) {
    sections.push("", healthSection);
  }

  // Releases next — a deadline the operator can still act on outranks the
  // autofix bookkeeping below it, but not a dead source above it.
  const releasesSection = renderUpcomingReleasesText(digest.upcomingReleases ?? [], now);
  if (releasesSection) {
    sections.push("", releasesSection);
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
    sections.push("", renderDeepSeekSection(deepseek, unaccountedPaidCalls(digest)));
  }

  const failuresSection = renderFailuresSection(ruleSaveFailures);
  if (failuresSection) {
    sections.push("", failuresSection);
  }

  const body = sections.join("\n");
  // `html` is an ALTERNATIVE part, not a replacement: `text` keeps the exact
  // format terminal / plain-text clients already get, and is the fallback if a
  // client refuses the HTML.
  const html = renderHtml(highlights, sections, subject, digest, now);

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
        html,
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
