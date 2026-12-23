/**
 * The subject and the TEXT part of the digest email. Takes the report as it is:
 * what counts, what sorts and what is urgent was decided in `report.ts` and
 * `health-summary.ts`.
 *
 * Every list is printed in full, except the urls and rules under the health
 * details: an operator diagnosing a runaway loop needs every row.
 */
import { MAX_LISTED_URLS } from "../health/fetch-failure-stats.js";
import type { SignalHistory } from "../health/health-history.js";
import {
  durationOf,
  FETCH_CAUSES,
  fetchError,
  RULE_KINDS,
  times,
  type HealthItem,
  type HealthReport,
  type HealthSignals,
  type TrackedFetchFailure,
  type TrackedStructureWarning,
} from "./health-summary.js";
import {
  totalOf,
  UNRECONCILED_KINDS,
  type CallCountRow,
  type DeepSeekReport,
  type DigestReport,
  type RuleSaveFailure,
  type SourceCount,
} from "./report.js";
import { renderUpcomingReleasesText } from "./upcoming-releases.js";

/** A section: a ruled heading, then blocks that a blank line separates. */
export interface TextSection {
  heading: string;
  blocks: TextBlock[];
}

/** Lines that belong together. The HTML part shows a `tabled` block as a table instead. */
export interface TextBlock {
  lines: string[];
  tabled?: boolean;
}

/**
 * The inbox line. It names the alert, because the health section has been in
 * the body all along and was still ignored for weeks: an inbox line that never
 * changes stops being read.
 */
export function renderSubject(r: DigestReport): string {
  const calls = r.deepseek?.totalCalls ?? 0;
  return (
    `[SG Today] ${r.health?.escalated ? "⛔ ACTION REQUIRED — " : ""}${r.runLabel}: ` +
    `${r.totalProcessed} events, ${r.date.autoResolved.length} auto-fixed, ` +
    `${r.date.needsReview.length} need review${calls > 0 ? `, ${calls} DeepSeek calls` : ""}`
  );
}

export function renderText(r: DigestReport, now: Date): string {
  const releases = renderUpcomingReleasesText(r.releases, now);
  return [
    `SG Today Scraper Report\n========================\nTotal processed: ${r.totalProcessed}`,
    glanceText(r),
    // A failed or silently empty source is the most urgent thing to see.
    ...(r.health ? [healthText(r.health)] : []),
    // A deadline the operator can still act on outranks the bookkeeping below
    // it, but not a dead source above it.
    ...(releases ? [releases] : []),
    sectionText(dateSection(r.date)),
    sectionText(categorySection(r.category)),
    sectionText(priceSection(r.price)),
    ...(r.deepseek ? [sectionText(deepSeekSection(r.deepseek))] : []),
    ...(r.ruleSaveFailures.length > 0
      ? [sectionText(saveFailuresSection(r.ruleSaveFailures))]
      : []),
  ].join("\n\n");
}

const sectionText = ({ heading, blocks }: TextSection) =>
  `──── ${heading} ────\n${blocks.map((b) => b.lines.join("\n")).join("\n\n")}`;

/** Thousands separators so a 5-6 digit token count stays readable. */
export function fmtNum(n: number): string {
  return n.toLocaleString("en-US");
}

/** Column width: the longest value, capped so that one long name cannot push the rest off the screen. */
const widthOf = (values: string[], cap = Infinity) =>
  Math.min(Math.max(...values.map((v) => v.length)), cap);

/** Longest source name a column makes room for. */
const SOURCE_CAP = 16;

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
function glanceText({ totalProcessed, date, category, price, deepseek, health }: DigestReport) {
  const toReview = date.needsReview.length;
  const priced = price.fixed.length;
  const lines = [
    "  AT A GLANCE",
    `  ▸ ${fmtNum(totalProcessed)} events processed`,
    `  ▸ Date:     ${date.autoResolved.length} auto-resolved · ${toReview} need review${toReview > 0 ? "  ⚠️ REVIEW" : ""}`,
    `  ▸ Category: ${category.fixed.length} reclassified · ${category.rulesSaved} rules saved`,
    `  ▸ Price:    ${priced} corrected${priced === 0 ? "  ➖" : ""}`,
  ];
  if (deepseek) {
    // The cache hits of both caches in one number: "how many calls did we not
    // pay for" is what makes the call count next to it readable.
    lines.push(
      `  ▸ DeepSeek: ${deepseek.totalCalls} call${deepseek.totalCalls === 1 ? "" : "s"} · ` +
        `${fmtNum(deepseek.tokens?.total ?? 0)} tok · ${fmtNum(deepseek.cacheHitsSaved)} cache hits saved`,
    );
  }
  if (health?.headline) {
    lines.push(`  ▸ Health:   ${health.escalated ? "⛔" : "⚠️"} ${health.headline}`);
  }
  return lines.join("\n");
}

// ── Health ────────────────────────────────────────────────────────────────

/** Rules listed per source in the details; the rest are counted, as urls are. */
const MAX_LISTED_RULES = 5;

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
export function healthText(report: HealthReport): string {
  const { preface, act, watch, fine, cleared, signals } = report;
  const tier = (heading: string, items: HealthItem[]) =>
    items.length === 0
      ? []
      : [
          `${heading} (${items.length}):`,
          ...items.flatMap((it) => [`  - ${it.line}`, ...(it.fix ? [`    → ${it.fix}`] : [])]),
          "",
        ];
  const details = healthDetails(signals);
  return [
    "⚠️  Scraper Health ⚠️",
    "════════════════════",
    ...(preface ? [preface] : []),
    ...tier("⛔ Needs action", act),
    ...tier("⚠️ Watch", watch),
    ...tier("✅ No action needed", fine),
    // The other half of NEW: a warning that stopped. Shown once, on the run
    // after it cleared — e.g. an esplanade page that went live.
    ...(cleared.length > 0
      ? [
          "✅ Cleared since the last run (reported then, not now):",
          ...cleared.map((c) => `  - ${c}`),
          "",
        ]
      : []),
    ...(details.length > 0
      ? ["Details (the evidence behind the lines above):", details.join("\n\n")]
      : []),
  ]
    .join("\n")
    .trimEnd();
}

/**
 * The evidence behind the summary lines that have any, one block per kind of
 * signal. A blank line goes between blocks: run together, four headings and
 * their indented evidence read as one wall.
 */
function healthDetails(s: HealthSignals): string[] {
  return [...structureDetails(s), ...fetchDetails(s), ...ruleDetails(s)];
}

/** One block of evidence, or nothing when no signal of its kind was recorded. */
const evidence = (heading: string, rows: string[], advice: string[] = []) =>
  rows.length > 0 ? [[heading, ...rows, ...advice].join("\n")] : [];

function structureDetails(s: HealthSignals): string[] {
  const truncatedBy = (who: "upstream" | "budget") =>
    s.truncations.some((w) => w.truncation === who);

  return [
    // First among the details, as it was first in the section before the
    // summary existed: "data arrived and is quietly worse than it was" is the
    // failure an operator is least likely to catch — the page is 200, the
    // source still reports events, every CI run is green.
    ...evidence(
      "Parser structure changed (page loaded fine, but an extractor stopped matching):",
      s.breaks.flatMap(warningLines),
      [
        "  → Re-read a live page and UPDATE the selectors; do not loosen them. " +
          "A selector that matches the wrong panel is worse than one that reports honestly.",
      ],
    ),
    // Its own heading for the same reason: the parser is fine, so the advice
    // above would send the operator to the wrong system (#248 review).
    ...evidence(
      "Database step failed (the page parsed fine; a Supabase read or write did not):",
      s.database.flatMap((w) => [
        `  - ${w.source}: ${w.detail}${times(w.count)}${historyNote(w.history)}`,
        `      step: ${w.selector}`,
        ...(w.sample ? [`      error: ${w.sample}`] : []),
      ]),
      [
        "  → Check Supabase (query logs, statement timeouts, RLS) for the failed query; " +
          "the parser is fine. The next run tries the step again.",
      ],
    ),
    ...evidence(
      "Listing page missing (HTTP 404, so nothing after it was read):",
      s.missingPages.flatMap(warningLines),
    ),
    // Its own heading because the advice above is wrong for it: the selector
    // matched, the listing just holds more than we read. 2026-12-06 filed four
    // luma ceilings under "an extractor stopped matching" — see
    // `StructureWarning.truncation` for why the two kinds differ.
    ...evidence(
      "Listing truncated (extractor matched; the listing holds more than we read):",
      s.truncations.flatMap(warningLines),
      [
        ...(truncatedBy("budget")
          ? ["  → Our own fetch budget cut the list: raise the cap or narrow the candidates."]
          : []),
        ...(truncatedBy("upstream")
          ? [
              "  → Upstream ceiling: the source shows only this many and we do not go past it. " +
                "Reported every run; no action.",
            ]
          : []),
      ],
    ),
  ];
}

function fetchDetails(s: HealthSignals): string[] {
  return [
    // An actionable row goes under the heading of the cause its summary line
    // names (#295). Dead links and scattered failures need nobody, so each has
    // its own block (#240): esplanade's stale sitemap entries would otherwise
    // sit next to heritage's geo-block and read the same.
    ...s.blockedByCause.flatMap(([cause, failures]) =>
      evidence(FETCH_CAUSES[cause].heading, failures.flatMap(fetchFailureLines)),
    ),
    ...evidence(
      "Fetch failures, scattered (too few to be a block among the pages checked; " +
        "those pages are checked again next run):",
      s.scattered.flatMap(fetchFailureLines),
    ),
    // "Not live", not "withdrawn": on 2026-12-08 the 12 esplanade 404s were
    // sitemap entries a week old that 404ed to a browser too, announced but
    // not yet published (three were already on sale through SISTIC). The
    // scraper requests them again every run, so a page that goes live is
    // picked up the same day.
    ...evidence(
      "Dead upstream links (404 — the listing or sitemap names a page that is not live: " +
        "withdrawn, or not published yet; re-requested every run, no action needed):",
      s.deadLinks.flatMap(fetchFailureLines),
    ),
  ];
}

function ruleDetails(s: HealthSignals): string[] {
  return [
    ...s.rulesThrew.flatMap(([kind, bySource]) =>
      evidence(
        `Learned ${kind} rules that threw (${RULE_KINDS[kind].table}; ${RULE_KINDS[kind].lost}):`,
        [...bySource].flatMap(([source, rules]) => {
          const more = rules.length - MAX_LISTED_RULES;
          return [
            ...rules
              .slice(0, MAX_LISTED_RULES)
              .map(
                (r) =>
                  `  - ${source} / ${r.patternName}${times(r.count)}: ${r.error}${historyNote(r.history)}`,
              ),
            ...(more > 0 ? [`      … +${more} more ${source} rules`] : []),
          ];
        }),
      ),
    ),
    ...s.rulesUnread.flatMap(([kind, bySource]) =>
      evidence(
        `Learned ${kind} rules that could not be read (${RULE_KINDS[kind].table}; each failed read ` +
          `was ${RULE_KINDS[kind].read.each}):`,
        [...bySource.values()]
          .flat()
          .map((r) => `  - ${r.source}${times(r.count)}: ${r.error}${historyNote(r.history)}`),
      ),
    ),
  ];
}

function warningLines(w: TrackedStructureWarning): string[] {
  return [
    `  - ${w.source}: ${w.detail}${times(w.count)}${historyNote(w.history)}`,
    `      expected: ${w.selector}`,
    // The sample is what makes the fix possible without re-fetching the page.
    ...(w.sample ? [`      saw: ${w.sample}`] : []),
    ...(w.url ? [`      at: ${w.url}`] : []),
  ];
}

function fetchFailureLines(f: TrackedFetchFailure): string[] {
  const head = `  - ${f.source}: ${fetchError(f)}${times(f.count)}${historyNote(f.history)}`;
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
  if (shown.length <= 1) return [`${head}${shown[0] ? ` (${tag(shown[0])})` : ""}`];
  const more = (f.urlCount ?? urls.length) - shown.length;
  return [
    head,
    ...shown.map((u) => `      ${tag(u)}`),
    ...(more > 0 ? [`      … +${more} more`] : []),
  ];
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

// ── Date, category, price ─────────────────────────────────────────────────

export function dateSection(date: DigestReport["date"]): TextSection {
  const { autoResolved, needsReview, activeRules } = date;
  const counters = [
    `Auto-resolved: ${autoResolved.length}`,
    `Needs review:  ${needsReview.length}`,
    `Rules saved:   ${date.rulesSaved}`,
  ];
  if (activeRules) {
    counters.push(
      "readError" in activeRules
        ? `Active rules in DB: could not be read from date_format_rules (${activeRules.readError})`
        : `Active rules in DB: ${activeRules.count} across ${activeRules.sources} sources`,
    );
  }
  const blocks: TextBlock[] = [{ lines: counters }];
  if (autoResolved.length > 0) {
    const rows = autoResolved.map(
      (e) =>
        `- "${e.title}" (${e.source}) -> ${e.time} ${e.ruleSaved ? "[rule saved]" : "[one-off]"}`,
    );
    blocks.push({ lines: ["Auto-Resolved:", ...rows], tabled: true });
  }
  if (needsReview.length > 0) {
    const rows = needsReview.map(
      (e) =>
        `- "${e.title}" (${e.source}) confidence ${e.confidence}, raw="${e.rawText.slice(0, 60)}"`,
    );
    blocks.push({ lines: ["Needs Manual Review:", ...rows], tabled: true });
    blocks.push({ lines: [`Review at: ${date.reviewUrl}`] });
  }
  return { heading: "Date / Time", blocks };
}

export function categorySection({ fixed, rulesSaved }: DigestReport["category"]): TextSection {
  const blocks: TextBlock[] = [
    { lines: [`Events reclassified: ${fixed.length}`, `Rules saved:         ${rulesSaved}`] },
  ];
  if (fixed.length > 0) {
    blocks.push({
      lines: fixed.map(
        (e) =>
          `- "${e.title}" (${e.source}) [${e.oldCategory.join(", ")}] -> [${e.newCategory.join(", ")}]`,
      ),
      tabled: true,
    });
  }
  return { heading: "Category", blocks };
}

export function priceSection({ fixed, rulesSaved }: DigestReport["price"]): TextSection {
  const blocks: TextBlock[] = [
    { lines: [`Events corrected: ${fixed.length}`, `Rules saved:      ${rulesSaved}`] },
  ];
  if (fixed.length > 0) {
    blocks.push({
      lines: fixed.map(({ title, source, oldPrice, newPrice }) => {
        const before = oldPrice.isFree ? "free" : `$${oldPrice.min ?? "?"}-$${oldPrice.max ?? "?"}`;
        const after = `${newPrice.currency} ${newPrice.min}-${newPrice.max}`;
        return `- "${title}" (${source}) ${before} -> ${after}`;
      }),
    });
  }
  return { heading: "Price", blocks };
}

// ── DeepSeek ──────────────────────────────────────────────────────────────

/**
 * The price block is printed twice and the category batches in two forms, as
 * they have been since the per-kind counts came in; the HTML part hides the
 * second price block with its table.
 */
export function deepSeekSection(d: DeepSeekReport): TextSection {
  const batches = d.categoryBatches;
  return {
    heading: "DeepSeek API",
    blocks: [
      { lines: spendLines(d) },
      ...callLog(d),
      ...unaccountedCalls(d),
      ...tokensBySource(d),
      ...cacheHitsBlock(
        "Date",
        d.cacheHits.filter((r) => r.cache === "date"),
      ),
      ...callCountBlock(d, "date", "Date", true),
      ...callCountBlock(d, "occurrence", "Occurrence", false),
      ...callCountBlock(d, "learn", "Rule learning", false),
      ...callCountBlock(d, "price", "Price", true),
      ...callCountBlock(d, "onsale", "On-sale", false),
      // Billed per BATCH across mixed sources, so it has no per-source row —
      // but leaving it out of this block entirely is how 80% of the 2026-09-05
      // spend went unlisted here.
      ...(batches
        ? [
            {
              lines: [
                `Category (${batches.batches} batch${batches.batches === 1 ? "" : "es"}, ` +
                  `${batches.events} events) — billed per batch, mixed sources`,
              ],
            },
          ]
        : []),
      ...learnedRules(d),
      ...cacheHitsBlock(
        "Category",
        d.cacheHits.filter((r) => r.cache === "category"),
        d.titleHits,
      ),
      ...(batches
        ? [
            {
              lines: [
                "Category:",
                `- Batches: ${batches.batches}`,
                `- Events:  ${batches.events} (avg ${(batches.events / batches.batches).toFixed(1)}/batch)`,
              ],
            },
          ]
        : []),
      ...callCountBlock(d, "price", "Price", true),
      // Last in the section: it is the longest and least-scanned block (up to 20
      // titles per batch), so the aggregate counters above stay visible without
      // scrolling past it.
      ...batchMembers(d),
    ],
  };
}

/** What the run cost in all. */
function spendLines({ totalCalls, billed, timedOut, tokens }: DeepSeekReport): string[] {
  const lines = [`Total API calls: ${totalCalls}`];
  if (billed) {
    const { requests, escalations, retries } = billed;
    const why = [
      ...(escalations > 0
        ? [`${escalations} from ceiling escalation${escalations === 1 ? "" : "s"}`]
        : []),
      ...(retries > 0 ? [`${retries} from retr${retries === 1 ? "y" : "ies"}`] : []),
    ];
    lines.push(`HTTP requests billed: ${requests} (${why.join(", ")})`);
  }
  // Pure waste, so the most actionable number here.
  if (timedOut) {
    const { calls, requests } = timedOut;
    lines.push(
      `Fully timed out: ${calls} call${calls === 1 ? "" : "s"} ` +
        `(${requests} request${requests === 1 ? "" : "s"} billed, no answer)`,
    );
  }
  // Only when usage was actually reported — a provider that omits `usage`
  // (or a legacy stats snapshot) must not render a misleading "0 tokens".
  if (tokens && tokens.total > 0) {
    // `reasoning` is a SUBSET of the out figure, printed inside it for that
    // reason. It is the first number to read when the bill moves: on 2026-09-06
    // the category batches spent 96.6% of their completion tokens deliberating,
    // and `out` alone cannot tell that from having written more — which sends a
    // reader to raise a ceiling when the fix is to disable thinking. Omitted
    // when the provider reported no details block, so a silent run never looks
    // like a measured zero.
    const reasoning =
      tokens.reasoning === undefined ? "" : `, ${fmtNum(tokens.reasoning)} reasoning`;
    lines.push(
      `Total tokens: ${fmtNum(tokens.total)} (in ${fmtNum(tokens.prompt)} / out ${fmtNum(tokens.completion)}${reasoning})`,
    );
  }
  return lines;
}

/**
 * Per-event call log — WHICH events burned DeepSeek calls, with the token cost
 * of each. Complements the auto-resolved / price-fixed / reclassified sections
 * above: those only list events that came out CHANGED, so a call that answered
 * with low confidence (or failed) was previously invisible even though it cost
 * tokens.
 */
function callLog({ calls }: DeepSeekReport): TextBlock[] {
  if (calls.length === 0) return [];

  // Pad every leading column so the outcome / token columns line up in a
  // monospace mail client. Widths come from the data but are capped — one
  // pathologically long title must not push the tokens off a narrow screen.
  // Titles longer than the cap are ellipsised rather than allowed to widen
  // the whole table.
  const TITLE_CAP = 44;
  const quoted = (t: string) => `"${t.length > TITLE_CAP ? `${t.slice(0, TITLE_CAP - 1)}…` : t}"`;
  const sourceWidth = widthOf(
    calls.map((c) => c.source),
    SOURCE_CAP,
  );
  const titleWidth = widthOf(calls.map((c) => quoted(c.title)));
  const kindWidth = widthOf(calls.map((c) => c.kind));
  const outcomeWidth = widthOf(calls.map((c) => c.outcome));

  const rows = calls.map((c) => {
    const source = c.source.padEnd(sourceWidth);
    const title = quoted(c.title).padEnd(titleWidth);
    const kind = c.kind.padEnd(kindWidth);
    const outcome = c.outcome.padEnd(outcomeWidth);
    // `?` (not 0) when the provider omitted usage — an unknown cost must not
    // read as a free call.
    const tokens = c.usage ? `${fmtNum(c.usage.total)} tok` : "? tok";
    const rerun =
      c.rerun === null ? "" : c.rerun === "escalated" ? "  ↑escalated" : `  ×${c.attempts}`;
    // Which lane a category batch used, and whether it gave up its anchors:
    // two category rows can differ 5x in cost for that reason. `anchor_lane` is
    // only meaningful on category rows, so `false` prints nothing.
    const lane = c.anchor_lane ? "  [anchor]" : "";
    const droppedAnchors = c.retried_without_anchor ? " (re-asked without anchors)" : "";
    // A fully-timed-out call spent every attempt and got nothing back. Say so
    // explicitly — "? tok" alone reads like a cheap call that skipped usage.
    const timedOut = c.timed_out ? " (timeout, no response)" : "";
    return `- ${source}  ${title}  ${kind}  → ${outcome}  ${tokens}${rerun}${lane}${droppedAnchors}${timedOut}`;
  });
  return [{ lines: [`Calls by event (${calls.length}):`, ...rows], tabled: true }];
}

/** The reconciliation. It names its exclusions, so the reader knows the boundary of the check. */
function unaccountedCalls({ unaccounted }: DeepSeekReport): TextBlock[] {
  if (unaccounted.length === 0) return [];
  return [
    {
      lines: [
        `⚠️  Paid calls with no reported outcome: ${unaccounted.length}`,
        `    (excludes ${UNRECONCILED_KINDS.join(" + ")} calls, which have no per-event row)`,
        ...unaccounted.map((c) => `- ${c.source}  ${c.title}  ${c.kind} → ${c.outcome}`),
        "    Each of these was billed and claimed success while showing nothing.",
        "    Usually a resolve path that does not feed autofix-buffer.",
      ],
    },
  ];
}

/**
 * Token cost per (source × kind), plus a grand total. Lets the operator see
 * which source is actually driving the DeepSeek bill — call count alone
 * understates a source whose prompts embed long raw text.
 */
function tokensBySource({ tokenRows, tokens }: DeepSeekReport): TextBlock[] {
  if (tokenRows.length === 0) return [];
  const sourceWidth = widthOf(
    tokenRows.map((r) => r.source),
    SOURCE_CAP,
  );
  const kindWidth = widthOf(tokenRows.map((r) => r.kind));
  const callsWidth = widthOf(tokenRows.map((r) => String(r.calls)));
  const totalWidth = widthOf(tokenRows.map((r) => fmtNum(r.total)));
  const lines = ["Tokens by source:"];
  for (const r of tokenRows) {
    const calls = `${String(r.calls).padStart(callsWidth)} call${r.calls === 1 ? " " : "s"}`;
    lines.push(
      `- ${r.source.padEnd(sourceWidth)}  ${r.kind.padEnd(kindWidth)}  ${calls}  ` +
        `${fmtNum(r.total).padStart(totalWidth)} (in ${fmtNum(r.prompt)} / out ${fmtNum(r.completion)})`,
    );
  }
  if (tokens) {
    lines.push(
      `  TOTAL  ${fmtNum(tokens.total)} (in ${fmtNum(tokens.prompt)} / out ${fmtNum(tokens.completion)})`,
    );
  }
  return [{ lines, tabled: true }];
}

/**
 * The calls one answer cache saved (`deepseek_date_cache` or
 * `deepseek_category_cache`), so the operator can see that it pays off.
 *
 * `titleHits` says how many came from a sibling event's answer via the
 * normalised-title fallback rather than the event's own cache row. Broken out
 * so reuse-by-similarity is visible: if title normalisation regressed, this
 * number would quietly drop to zero while the total still looked fine.
 */
function cacheHitsBlock(
  cache: "Date" | "Category",
  hits: SourceCount[],
  titleHits: SourceCount[] = [],
): TextBlock[] {
  if (hits.length === 0) return [];
  const listed = (rows: SourceCount[]) =>
    `${totalOf(rows)} — ${rows.map((r) => `${r.source}: ${r.count}`).join(" · ")}`;
  const lines = [`${cache} cache hits (saved): ${listed(hits)}`];
  if (titleHits.length > 0) lines.push(`  of which via normalised title: ${listed(titleHits)}`);
  return [{ lines, tabled: true }];
}

function callCountBlock(
  { callCounts }: DeepSeekReport,
  kind: CallCountRow["kind"],
  label: string,
  tabled: boolean,
): TextBlock[] {
  const rows = callCounts.filter((r) => r.kind === kind);
  if (rows.length === 0) return [];
  const lines = [
    `${label} (${totalOf(rows)} calls) by source:`,
    ...rows.map((r) => `- ${r.source}: ${r.count}`),
  ];
  return [{ lines, tabled }];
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
function learnedRules({ learned: { saved, outcomes } }: DeepSeekReport): TextBlock[] {
  if (outcomes.length === 0) return [];
  const rows = outcomes.map((o) => {
    const verdict = o.saved ? `saved "${o.pattern_name ?? "?"}"` : `rejected (${o.reason})`;
    return `- ${o.source}  "${o.title}"  → ${verdict}`;
  });
  return [
    { lines: [`Rule learning: ${saved} of ${outcomes.length} saved`, ...rows], tabled: true },
  ];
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
 * Kept as its own block rather than folded into the call table: that table is
 * one aligned line per call by design, and 20 titles per row would wreck it.
 */
function batchMembers({ batches }: DeepSeekReport): TextBlock[] {
  if (batches.length === 0) return [];
  const lines = [`Events in category batches (${batches.length}):`];
  batches.forEach(({ call, events }, i) => {
    // The outcome is repeated here because a FAILED batch still cost tokens and
    // its events got no correction — the case most worth spotting, and scrolling
    // back up to the table to recover it defeats the point.
    lines.push(
      `  batch ${i + 1} — ${events.length} event${events.length === 1 ? "" : "s"}, ${call.outcome}:`,
    );
    const width = widthOf(["", ...(call.batch_sources ?? [])], SOURCE_CAP);
    for (const { source, title, sourceId } of events) {
      // The id trails the title: ids are long and would break title alignment.
      lines.push(
        `    - ${source ? `${source.padEnd(width)}  ` : ""}${title}${sourceId ? `  [${sourceId}]` : ""}`,
      );
    }
  });
  return [{ lines, tabled: true }];
}

// ── Rule save failures ────────────────────────────────────────────────────

export function saveFailuresSection(failures: RuleSaveFailure[]): TextSection {
  return {
    heading: `⚠️ Rule Save Failures (${failures.length})`,
    blocks: [
      {
        lines: failures.flatMap((f) => [
          `- ${f.source} / ${f.patternName} / ${f.field}`,
          `  Error: ${f.errorMessage}`,
          ...(f.errorDetails ? [`  Details: ${f.errorDetails}`] : []),
        ]),
      },
    ],
  };
}
