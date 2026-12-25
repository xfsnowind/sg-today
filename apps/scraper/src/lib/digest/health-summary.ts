/**
 * What the run's health signals mean, decided once: the tier and the wording of
 * each line, the headline of AT A GLANCE, and whether the subject says ACTION
 * REQUIRED. The renderers print a `HealthReport` and decide nothing.
 */
import type { EventbriteCleanup, EventbriteCleanupFailure } from "../store/cleanup-eventbrite.js";
import type { FetchFailure } from "../health/fetch-failure-stats.js";
import {
  EVENTBRITE_SWEEP_BUDGET_SELECTOR,
  type StructureWarning,
} from "../health/structure-warnings.js";
import type { SignalHistory, WarningHistory } from "../health/health-history.js";
import type { RuleFailure, RuleReadFailure } from "../rules/learned-rules.js";

/** A signal with its days running and what is new since the last run (`health-history.ts`). */
type Tracked<T> = T & { history?: SignalHistory };
export type TrackedFetchFailure = Tracked<FetchFailure>;
export type TrackedStructureWarning = Tracked<StructureWarning>;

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
export interface ScrapeHealth {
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
  fetchFailures?: TrackedFetchFailure[];
  /**
   * Parsers whose expected HTML STRUCTURE was missing. A third category: the
   * fetch succeeded and the source still produced events, so this is neither
   * a fetch failure nor a dry day — one extractor just stopped contributing.
   * Without this line a site redesign silently degrades data quality, which is
   * how the June 2026 AEM rebuild hid for 60 days.
   */
  structureWarnings?: TrackedStructureWarning[];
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
   */
  ruleFailures?: Array<Tracked<RuleFailure>>;
  /**
   * Sources whose learned-rule table read failed this run: `date_format_rules`
   * (#134) or `price_patterns` (#243), by `kind`. Those dates or prices ran
   * with none of the source's learned rules. `category_keywords` (#253) is
   * read whole, so its record names "all sources". Used to read as "no
   * rules" and be cached for the run, with no line anywhere.
   */
  ruleReadFailures?: Array<Tracked<RuleReadFailure>>;
  /**
   * The Eventbrite ToS purge and 404 sweep (#116). A failed step is a line
   * under Needs action; the counts are one line under No action needed. The
   * counts alone do not make the section render: they are context on a run
   * the operator is reading, not a reason to send one.
   */
  eventbriteCleanup?: Omit<EventbriteCleanup, "failures"> & {
    failures: Array<Tracked<EventbriteCleanupFailure>>;
  };
}

/** The health section, decided: what to print, in which tier, and how urgent it is. */
export interface HealthReport {
  /** Said up front because it changes how every line below reads, or null. */
  preface: string | null;
  /** What someone has to fix, longest streak first. Anything here escalates the subject. */
  act: HealthItem[];
  /** What may become a problem, or undermines the report itself. */
  watch: HealthItem[];
  /** What is reported every run and needs nobody. */
  fine: HealthItem[];
  /** Warnings of the last run that this run did not see again. */
  cleared: string[];
  /** The most urgent fact, for AT A GLANCE, or null when no line is worth one. */
  headline: string | null;
  /** Whether the subject says ACTION REQUIRED. */
  escalated: boolean;
  /** The evidence behind the lines. */
  signals: HealthSignals;
}

/** One summary line: the problem in plain words, and the fix when there is one. */
export interface HealthItem {
  tier: "act" | "watch" | "fine";
  line: string;
  fix?: string;
  /** Streak length, for ordering: the longest outage leads. 0 when unknown. */
  days: number;
}

/** The run's signals, sorted by what they mean. The lines, the headline and the details all read this. */
export interface HealthSignals {
  /** Zero-found sources at or past `ZERO_STREAK_ALERT_DAYS`. */
  dry: string[];
  /** The other zero-found sources: possibly a quiet day. */
  quiet: string[];
  /** Fetch failures someone has to act on, in the order recorded. */
  blocked: TrackedFetchFailure[];
  /** The same failures by why they happened, in the order of `FETCH_CAUSES`. */
  blockedByCause: Array<[FetchCause, TrackedFetchFailure[]]>;
  /** Too few failures among many requests to be a block. */
  scattered: TrackedFetchFailure[];
  /** 404s of a page the listing names that is not live: upstream data rot, nothing for us to fix. */
  deadLinks: TrackedFetchFailure[];
  /** An extractor stopped matching the page. */
  breaks: TrackedStructureWarning[];
  /** A Supabase step failed, not the parser. */
  database: TrackedStructureWarning[];
  /** A page of the listing itself answered 404. */
  missingPages: TrackedStructureWarning[];
  /** The listing holds more than we read, by our own cap or by the source's. */
  truncations: TrackedStructureWarning[];
  /** A listed show that is not in Singapore, so the site does not have it. */
  overseas: TrackedStructureWarning[];
  /** A listed page that is no event, so the site does not have it. */
  noEvents: TrackedStructureWarning[];
  /** The days of a weekly show that its line-up leaves out. */
  lineUps: TrackedStructureWarning[];
  rulesThrew: RulesByKind<Tracked<RuleFailure>>;
  rulesUnread: RulesByKind<Tracked<RuleReadFailure>>;
}

/** Each kind present, with its failures grouped by source: one digest line per source and kind. */
type RulesByKind<T extends { kind: string }> = Array<[T["kind"], Map<string, T[]>]>;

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

// ── The words for each cause ──────────────────────────────────────────────

/**
 * Why a blocked fetch failed: four stories with four fixes. A 403/429 means we
 * are being turned away, a 5xx means the site itself broke, no status at all
 * means we never got an answer, and 404 on most pages means their address
 * changed. Every digest line that names the cause reads this table: the summary
 * line and the details heading (#295), AT A GLANCE and a dry source's reason
 * (#349).
 */
export const FETCH_CAUSES = {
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
export const RULE_KINDS: Record<RuleReadFailure["kind"], RuleTable> &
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

/** `4 ended rows`, `1 row`. */
const plural = (n: number, noun: string) => `${n} ${noun}${n === 1 ? "" : "s"}`;

/** ` ×3`, or nothing for a single one. */
export const times = (n: number | undefined) => (n != null && n > 1 ? ` ×${n}` : "");

/** `HTTP 403`, or the network error of a request that got no answer. */
export const fetchError = (f: FetchFailure) =>
  f.status != null ? `HTTP ${f.status}` : (f.error ?? "unknown error");

// ── How long a signal has run ─────────────────────────────────────────────

/**
 * How long a signal has run, as a bare phrase — `NEW since the last run`,
 * `also in today's earlier run`, `6 days running` — or "" when the history is
 * unknown. Shared by the detail lines and the summary, so the two cannot
 * disagree about a streak.
 */
export function durationOf(h: SignalHistory | undefined): string {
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

/** ` 6 days running.` — or "" when the history is unknown. */
function durationClause(h: SignalHistory | undefined): string {
  const d = durationOf(h);
  return d ? ` ${d}.` : "";
}

const streakOf = (h: SignalHistory | undefined): number => (h ? (h.isNew ? 1 : h.days) : 0);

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

// ── Sorting the signals ───────────────────────────────────────────────────

function fetchCause(f: FetchFailure): FetchCause {
  if (f.moved) return "moved";
  if (f.status == null) return "unreachable";
  return f.status >= 500 ? "server" : "refused";
}

function groupBySource<T extends { source: string }>(items: T[]): Map<string, T[]> {
  const bySource = new Map<string, T[]>();
  for (const f of items) bySource.set(f.source, [...(bySource.get(f.source) ?? []), f]);
  return bySource;
}

function rulesByKind<T extends Pick<RuleReadFailure, "kind" | "source">>(
  items: T[],
): RulesByKind<T> {
  return (Object.keys(RULE_KINDS) as T["kind"][])
    .map((kind) => [kind, groupBySource(items.filter((r) => r.kind === kind))] as const)
    .filter(([, bySource]) => bySource.size > 0) as RulesByKind<T>;
}

function sortSignals(health: ScrapeHealth): HealthSignals {
  const { zeroFoundSources, zeroStreaks = {}, fetchFailures = [], structureWarnings = [] } = health;
  const isDry = (source: string) => (zeroStreaks[source] ?? 0) >= ZERO_STREAK_ALERT_DAYS;
  // Most of a sweep's pages answering 404 is no dead link: their address changed (`moved`, #442).
  const isDeadLink = (f: FetchFailure) => f.status === 404 && !f.moved;
  const blocked = fetchFailures.filter((f) => !isDeadLink(f) && !f.scattered);
  return {
    dry: zeroFoundSources.filter(isDry),
    quiet: zeroFoundSources.filter((s) => !isDry(s)),
    blocked,
    blockedByCause: (Object.keys(FETCH_CAUSES) as FetchCause[])
      .map((cause): [FetchCause, TrackedFetchFailure[]] => [
        cause,
        blocked.filter((f) => fetchCause(f) === cause),
      ])
      .filter(([, failures]) => failures.length > 0),
    scattered: fetchFailures.filter((f) => f.scattered),
    deadLinks: fetchFailures.filter(isDeadLink),
    breaks: structureWarnings.filter((w) => !w.truncation && !w.skippedCheck && !w.kind),
    database: structureWarnings.filter((w) => w.kind === "database"),
    missingPages: structureWarnings.filter((w) => w.kind === "listing-404"),
    truncations: structureWarnings.filter((w) => w.truncation),
    overseas: structureWarnings.filter((w) => w.kind === "overseas"),
    noEvents: structureWarnings.filter((w) => w.kind === "no-event"),
    lineUps: structureWarnings.filter((w) => w.kind === "line-up"),
    rulesThrew: rulesByKind(health.ruleFailures ?? []),
    rulesUnread: rulesByKind(health.ruleReadFailures ?? []),
  };
}

// ── The lines ─────────────────────────────────────────────────────────────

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

const failedItem = (source: string): HealthItem => ({
  tier: "act",
  line: `${source}: the scraper threw an error, so this run added no events from it.`,
  fix: "Read the run log for the error.",
  days: 0,
});

/** It escalates: without the day counts a 60-day outage cannot. */
function unreadStreaksItem({
  error,
  history,
}: NonNullable<ScrapeHealth["zeroStreaksReadFailure"]>): HealthItem {
  return {
    tier: "act",
    line:
      `scraper_runs: the run history could not be read${error ? ` (${error})` : ""}, so a ` +
      "0-event line cannot say how many days running, and cannot escalate however long " +
      `the source has been dry.${durationClause(history)}`,
    fix: "Check Supabase for the failed read; the next run reads it again.",
    days: streakOf(history),
  };
}

/**
 * Why a zero-found source is dry, when another line of the section says so. A
 * source whose fetches failed is dry BECAUSE they failed; its fetch line names
 * the cause and carries the fix, so this line must not send the reader to a
 * parser. The same goes for a listing that answered 404 (#504).
 */
function dryReason(source: string, signals: HealthSignals): string | null {
  const names = (rows: Array<{ source: string }>) => rows.some((r) => r.source === source);
  // A source failing two ways is under both causes: a refusal, the first, wins.
  const cause = signals.blockedByCause.find(([, failures]) => names(failures))?.[0];
  if (cause) return ` ${FETCH_CAUSES[cause].why} (see its fetch line).`;
  if (!names(signals.missingPages)) return null;
  // sportshub and sentosa ask a second address, and either can be the broken one.
  return names(signals.breaks)
    ? " One of its listing addresses answered 404 and another could not be read (see those lines)."
    : " Its listing answered 404 (see its listing line).";
}

function dryItem(source: string, health: ScrapeHealth, signals: HealthSignals): HealthItem {
  const days = health.zeroStreaks?.[source] ?? 0;
  const why = dryReason(source, signals);
  return {
    tier: "act",
    line:
      `${source}: 0 events for ${days} days running.` +
      (why ?? " The scraper finds nothing on its listing — the markup has probably changed."),
    ...(why === null && { fix: "Re-read the live listing and update the scraper." }),
    days,
  };
}

function quietItem(source: string, health: ScrapeHealth, signals: HealthSignals): HealthItem {
  if (health.zeroStreaksReadFailure) {
    return {
      tier: "watch",
      line:
        `${source}: 0 events this run; how many days running is unknown ` +
        "(the run history could not be read).",
      days: 0,
    };
  }
  const days = health.zeroStreaks?.[source] ?? 0;
  const why = dryReason(source, signals);
  const sofar = days > 0 ? ` (${days} day${days === 1 ? "" : "s"} so far)` : "";
  return {
    tier: "watch",
    line:
      `${source}: 0 events this run${sofar}` +
      (why === null
        ? ` — may be a quiet day; needs action at ${ZERO_STREAK_ALERT_DAYS} days.`
        : `.${why}`),
    days,
  };
}

function blockedItem(f: TrackedFetchFailure): HealthItem {
  const { line, fix } = FETCH_CAUSES[fetchCause(f)];
  const cause = f.moved
    ? `${f.urlCount ?? f.count ?? 1} of ${f.moved.checked} pages checked answered 404`
    : `${line} (${fetchError(f)}${times(f.count)})`;
  return {
    tier: "act",
    line: `${f.source}: ${cause}, so those pages were not read.${durationClause(f.history)}`,
    fix,
    days: streakOf(f.history),
  };
}

const scatteredItem = (f: TrackedFetchFailure): HealthItem => ({
  tier: "watch",
  line:
    `${f.source}: ${fetchError(f)}${times(f.count)} on ${f.urlCount ?? f.count ?? 1} of ` +
    `${f.scattered?.checked} pages checked, too few to be a block; those pages are checked ` +
    `again next run.${durationClause(f.history)}`,
  days: streakOf(f.history),
});

/**
 * A structure warning escalates, because it degrades data quality silently
 * while everything else still looks green, except when nobody can act on it:
 * - a skipped check: what made the run skip it (a failed or empty page, a page
 *   cap) is on a line of its own;
 * - a listed row this run did not update: it watches until upstream gives dates;
 * - a ceiling of the source, see `ceilingItems`;
 * - a show outside Singapore, a page that is no event or a day that a line-up leaves out, see
 *   `leftOutItems`;
 * - a limit we chose (`CHOSEN_LIMITS`), which says how far the run read.
 */
function structureItems(w: TrackedStructureWarning): HealthItem[] {
  if (w.truncation === "upstream" || w.kind === "overseas") return [];
  if (w.kind === "no-event" || w.kind === "line-up") return [];
  const clause = durationClause(w.history);
  const days = streakOf(w.history);
  if (w.truncation === "chosen") {
    return [{ tier: "fine", line: `${w.source}: ${w.detail}.${clause}`, days }];
  }
  if (w.skippedCheck) {
    const line = `${w.source}: ${w.detail}, so rows the listing no longer names go unreported this run.${clause}`;
    return [{ tier: "watch", line, days }];
  }
  if (w.kind === "unwritten") {
    const line = `${w.source}: ${w.detail}${w.sample ? `: ${w.sample}` : ""}.${clause}`;
    return [{ tier: "watch", line, days }];
  }
  const act = (line: string, fix: string): HealthItem[] => [{ tier: "act", line, fix, days }];
  if (w.truncation === "budget") {
    return act(
      `${w.source}: our own fetch cap stopped the read early (${w.detail}).${clause}`,
      "Raise the cap or narrow the candidates.",
    );
  }
  if (w.kind === "database") {
    return act(
      `${w.source}: a database step failed (${w.detail})${times(w.count)}.${sawClause(w.sample)}${clause}`,
      "Check Supabase for the failed query; the next run tries it again.",
    );
  }
  if (w.kind === "listing-404") {
    return act(
      `${w.source}: a page of the listing is missing (${w.detail}).${clause}`,
      "Open the url in the details and check whether the listing has moved.",
    );
  }
  w.kind satisfies undefined; // a new kind needs its own line above, not the parser's
  return act(
    `${w.source}: the page loaded, but the parser could not read it (${w.detail})${times(w.count)}.` +
      `${sawClause(w.sample)}${clause}`,
    "Re-read a live page and update the parser; do not loosen it.",
  );
}

/**
 * One line per source: on 2026-08-10 all 244 rules threw, and a line per rule
 * would bury the tier. The rules and their errors are in the details. It
 * escalates: a rule that throws stays broken until someone fixes or deactivates
 * it, and every text it matches can cost a DeepSeek call meanwhile.
 */
function throwingRulesItems(byKind: HealthSignals["rulesThrew"]): HealthItem[] {
  return byKind.flatMap(([kind, bySource]) =>
    [...bySource].map(([source, rules]): HealthItem => {
      const { admin, fallback } = RULE_KINDS[kind];
      const [first] = rules;
      const single = rules.length === 1;
      const what = single
        ? `the learned ${kind} rule "${first.patternName}" threw an error instead of parsing ` +
          `(${first.error})${times(first.count)}`
        : `${rules.length} learned ${kind} rules threw an error instead of parsing ` +
          `(×${rules.reduce((n, r) => n + r.count, 0)} in all)`;
      const { clause, days } = single
        ? { clause: durationClause(first.history), days: streakOf(first.history) }
        : groupDuration(rules.map((r) => r.history));
      return {
        tier: "act",
        line: `${source}: ${what}, so ${fallback}.${clause}`,
        fix: `Fix or deactivate ${single ? "it" : "them"} in ${admin}.`,
        days,
      };
    }),
  );
}

/** It escalates: every learned rule of the source was off for those values, not just one. */
function unreadRulesItem(r: Tracked<RuleReadFailure>): HealthItem {
  const { table, fallback, read } = RULE_KINDS[r.kind];
  return {
    tier: "act",
    line:
      `${r.source}: ${read.rules} could not be read from ${table} ` +
      `(${r.error})${times(r.count)}, so ${fallback}.${durationClause(r.history)}`,
    fix: `Check Supabase for the failed read. ${read.retry}`,
    days: streakOf(r.history),
  };
}

/** It escalates: ended rows are kept against the ToS, or dead links stay on the site. */
function failedCleanupItem(f: Tracked<EventbriteCleanupFailure>): HealthItem {
  const step = CLEANUP_STEPS[f.step];
  return {
    tier: "act",
    line:
      `eventbrite: ${step.failed(f.count)} (${f.error}), so ${step.so(f.count)}.` +
      durationClause(f.history),
    fix: step.fix,
    days: streakOf(f.history),
  };
}

/** A line about the run itself: no streak, nothing to fix. */
const note = (tier: "watch" | "fine", line: string): HealthItem => ({ tier, line, days: 0 });

/**
 * A ceiling the source imposes and we deliberately do not go past (luma's ToS):
 * it applies every run, so letting it escalate made every subject ACTION
 * REQUIRED. It is one fact about its source however many pages hit it: luma's
 * three category pages are "luma is capped", not three findings.
 */
function ceilingItems(truncations: TrackedStructureWarning[]): HealthItem[] {
  const ceilings = groupBySource(truncations.filter((w) => w.truncation === "upstream"));
  return [...ceilings].map(([source, ws]): HealthItem => {
    const { clause, days } = groupDuration(ws.map((w) => w.history));
    return {
      tier: "fine",
      line:
        `${source}: ${ws.length === 1 ? "a listing is" : `${ws.length} listings are`} capped by ` +
        `the source itself; we deliberately read no further.${clause}`,
      days,
    };
  });
}

/**
 * One line per source that names everything it leaves out by choice, because one of them can be left
 * out by mistake (#872, #899). `what` says so, for so many of them.
 */
function leftOutItems(
  leftOut: TrackedStructureWarning[],
  what: (n: number) => string,
): HealthItem[] {
  return [...groupBySource(leftOut)].map(([source, ws]): HealthItem => {
    const { clause, days } = groupDuration(ws.map((w) => w.history));
    const names = ws.map((w) => w.sample).join("; ");
    return { tier: "fine", line: `${source}: ${what(ws.length)}: ${names}.${clause}`, days };
  });
}

const notOnSite = (n: number) => `${n === 1 ? "is" : "are"} not on the site`;
const showsAbroad = (n: number) =>
  `${plural(n, "show")} outside Singapore ${notOnSite(n)}, by choice`;
const pagesForNames = (n: number) =>
  `${plural(n, "page")} that only ${n === 1 ? "collects" : "collect"} names for a later event ` +
  `${notOnSite(n)}, by choice`;
const nightsOff = (n: number) =>
  `${plural(n, "weekly show")} ${notOnSite(n)} on the days that ${n === 1 ? "its" : "their"} ` +
  "line-up leaves out";

function deadLinkItem(f: TrackedFetchFailure): HealthItem {
  const n = f.urlCount ?? f.urls?.length ?? f.count ?? 1;
  const h = f.history;
  const clause =
    h && !h.isNew && (h.newUrlCount ?? 0) > 0
      ? ` ${durationOf(h)}; ${h.newUrlCount} new since the last run.`
      : durationClause(h);
  return {
    tier: "fine",
    line:
      `${f.source}: the listing names ${n} page${n === 1 ? " that is" : "s that are"} not live ` +
      `(HTTP 404: withdrawn, or not published yet); re-requested every run.${clause}`,
    days: streakOf(h),
  };
}

function cleanupCountItems(cleanup: ScrapeHealth["eventbriteCleanup"]): HealthItem[] {
  if (!cleanup) return [];
  const { deleted, checked, cancelled } = cleanup;
  const done = [
    ...(deleted != null ? [`the ToS purge deleted ${plural(deleted, "ended row")}`] : []),
    ...(checked != null
      ? [`the 404 sweep checked ${plural(checked, "row")} and cancelled ${cancelled}`]
      : []),
  ];
  return done.length > 0 ? [note("fine", `eventbrite: ${done.join("; ")}.`)] : [];
}

// ── The headline ──────────────────────────────────────────────────────────

const naming = (what: string, names: string[]) =>
  names.length > 0 ? `${what}: ${names.join(", ")}` : null;

const sourcesOf = (rows: Array<{ source: string }>) => [...new Set(rows.map((r) => r.source))];

function rulesHeadline(byKind: RulesByKind<{ kind: string }>, what: string): string | null {
  const which = byKind.length === 1 ? `${byKind[0][0]} ` : "";
  const sources = new Set(byKind.flatMap(([, bySource]) => [...bySource.keys()]));
  return naming(`learned ${which}rules ${what}`, [...sources]);
}

const isSweepCap = (w: StructureWarning) =>
  w.truncation === "budget" && w.selector === EVENTBRITE_SWEEP_BUDGET_SELECTOR;

/**
 * What AT A GLANCE names of the health section: the first of these the run has.
 *
 * The causes that escalate come first, so the headline names the reason the
 * subject says ACTION REQUIRED (2026-10-13 it named a 1-day zero instead). The
 * one exception is the Eventbrite 404 sweep's budget line: it escalates, yet
 * ranks below zero events, because past 500 active rows it is on every run and
 * above them it hid each new failure behind the same headline (#393 review).
 * A ceiling we chose not to pass, a limit we chose and a dead link never escalate and
 * come last.
 */
const HEADLINES: ReadonlyArray<(health: ScrapeHealth, signals: HealthSignals) => string | null> = [
  (h) => naming("FAILED", h.failedSources),
  (_, s) => naming(`dry ${ZERO_STREAK_ALERT_DAYS}+ days`, s.dry),
  (_, s) =>
    s.blockedByCause
      .map(([cause, failures]) => naming(FETCH_CAUSES[cause].glance, sourcesOf(failures)))
      .join("; ") || null,
  (_, s) => naming("listing page missing", sourcesOf(s.missingPages)),
  (_, s) => naming("parser structure changed", sourcesOf(s.breaks)),
  (_, s) => naming("database step failed", sourcesOf(s.database)),
  (_, s) =>
    naming(
      "listing truncated by our fetch budget",
      sourcesOf(s.truncations.filter((w) => w.truncation === "budget" && !isSweepCap(w))),
    ),
  (_, s) => rulesHeadline(s.rulesUnread, "could not be read"),
  (h) => (h.zeroStreaksReadFailure ? "dry-day counts could not be read from scraper_runs" : null),
  (h) =>
    naming(
      "Eventbrite cleanup failed",
      (h.eventbriteCleanup?.failures ?? []).map((f) => f.step),
    ),
  (_, s) => rulesHeadline(s.rulesThrew, "threw"),
  (_, s) => naming("zero events", s.quiet),
  (_, s) => {
    const cap = s.truncations.find(isSweepCap);
    return cap ? `${cap.source} ${cap.detail}` : null;
  },
  (_, s) => {
    const few = naming("a few failed fetches", sourcesOf(s.scattered));
    return few && `${few} (too few to be a block)`;
  },
  (_, s) => {
    const capped = (who: StructureWarning["truncation"], whose: string) => {
      const warnings = s.truncations.filter((w) => w.truncation === who);
      const named = naming("listing truncated", sourcesOf(warnings));
      return named ? [`${named} (${whose}, no action)`] : [];
    };
    const both = [...capped("upstream", "upstream ceiling"), ...capped("chosen", "our own limit")];
    return both.join("; ") || null;
  },
  (_, s) => {
    if (s.deadLinks.length === 0) return null;
    const n = s.deadLinks.reduce((sum, f) => sum + (f.count ?? 1), 0);
    return `${n} dead upstream link${n === 1 ? "" : "s"} (no action)`;
  },
];

function headlineOf(health: ScrapeHealth, signals: HealthSignals): string | null {
  for (const say of HEADLINES) {
    const headline = say(health, signals);
    if (headline !== null) return headline;
  }
  return null;
}

// ── The report ────────────────────────────────────────────────────────────

/** Without it, lines with no marks would look like warnings that were all new. */
function prefaceOf(history: WarningHistory | undefined): string | null {
  if (history?.readError) {
    return (
      `Warning history could not be read (${history.readError}) — ` +
      "the lines below carry no days or NEW marks."
    );
  }
  return history?.firstRun
    ? "Warning history starts with this run — days and NEW marks begin with the next digest."
    : null;
}

/**
 * Sort every signal into the tier that says what to do about it, or null when
 * the run has nothing to report.
 *
 * "Needs action" in the body and ACTION REQUIRED in the inbox are the same set:
 * `escalated` is true exactly when `act` has a line.
 */
export function classifyHealth(health: ScrapeHealth): HealthReport | null {
  const { warningHistory, occurrenceFallbackHits, expectedEmptySources = [] } = health;
  const signals = sortSignals(health);
  // Context on a run the operator is reading, not a reason to send one.
  const cleanupCounts = cleanupCountItems(health.eventbriteCleanup);

  const items: HealthItem[] = [
    ...health.failedSources.map(failedItem),
    ...(health.zeroStreaksReadFailure ? [unreadStreaksItem(health.zeroStreaksReadFailure)] : []),
    ...signals.dry.map((s) => dryItem(s, health, signals)),
    ...signals.quiet.map((s) => quietItem(s, health, signals)),
    ...signals.blocked.map(blockedItem),
    ...signals.scattered.map(scatteredItem),
    ...(health.structureWarnings ?? []).flatMap(structureItems),
    ...throwingRulesItems(signals.rulesThrew),
    ...(health.ruleReadFailures ?? []).map(unreadRulesItem),
    ...(health.eventbriteCleanup?.failures ?? []).map(failedCleanupItem),
    ...(occurrenceFallbackHits > 0
      ? [
          note(
            "watch",
            `database: Occurrence RPC fallback hits: ${occurrenceFallbackHits} — prod DB may be ` +
              "missing the replace_event_occurrences migration (non-atomic writes).",
          ),
        ]
      : []),
    ...(warningHistory?.saveError
      ? [
          note(
            "watch",
            `warning history: this run's warnings were not saved (${warningHistory.saveError}) — ` +
              "the next digest compares with the run before this one.",
          ),
        ]
      : []),
    ...ceilingItems(signals.truncations),
    ...leftOutItems(signals.overseas, showsAbroad),
    ...leftOutItems(signals.noEvents, pagesForNames),
    ...leftOutItems(signals.lineUps, nightsOff),
    ...signals.deadLinks.map(deadLinkItem),
    ...cleanupCounts,
    // Reported, never hidden — see the `expectedEmptySources` doc comment.
    ...(expectedEmptySources.length > 0
      ? [note("fine", `Expected empty (known, not a break): ${expectedEmptySources.join(", ")}`)]
      : []),
  ];
  const cleared = warningHistory?.cleared ?? [];
  // A clean run still says what cleared, and a history that could not be read is
  // itself a failure to report: tomorrow's marks depend on it.
  if (items.length === cleanupCounts.length && cleared.length === 0 && !warningHistory?.readError) {
    return null;
  }

  const tier = (name: HealthItem["tier"]) => items.filter((it) => it.tier === name);
  // Stable: equal streaks keep the order above (crash, dry, refused, break).
  const act = tier("act").sort((a, b) => b.days - a.days);
  return {
    preface: prefaceOf(warningHistory),
    act,
    watch: tier("watch"),
    fine: tier("fine"),
    cleared,
    headline: headlineOf(health, signals),
    escalated: act.length > 0,
    signals,
  };
}

/**
 * Whether these signals put ACTION REQUIRED in the subject. Only tests ask for
 * this alone, and some pass just the lists they are about, so the rest is empty.
 */
export function hasEscalatedHealth(health: ScrapeHealth | undefined): boolean {
  const signals = { failedSources: [], zeroFoundSources: [], occurrenceFallbackHits: 0, ...health };
  return classifyHealth(signals)?.escalated ?? false;
}
