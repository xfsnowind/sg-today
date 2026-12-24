/**
 * Run-to-run memory for the digest's warning lines: how many days each one has
 * been reported, whether it is new since the last run or has come back after
 * a clear run, which of its urls changed, and which warnings cleared.
 *
 * WHY: the digest reports each run's state, and on its own it cannot say what
 * changed. On 2026-12-08 the owner asked why the same esplanade 404s and luma
 * truncations arrived every morning. They recur because the conditions recur:
 * the sitemap still lists the pages, and luma's ceiling is permanent. But
 * "day 3, same 12 urls" and "a new 404 today" rendered alike, so the only way to
 * spot a change was to compare emails by memory. `zero-streaks.ts` solved the
 * same problem for dry sources (day 1 and day 60 read the same); this does it
 * for fetch failures, structure warnings, learned date rules that threw and
 * failed Eventbrite cleanup steps (and a failed `scraper_runs` read, #238), which `scraper_runs` does not record, so each run's signals are stored in
 * `scrape_health_snapshots`.
 *
 * Nothing here filters a warning. Every line still renders; this only adds
 * what the line could not say about itself.
 *
 * Best-effort, like every digest input: a broken read or write is reported in
 * the digest (`WarningHistory.readError` / `saveError`) and never throws, so the
 * email still goes out.
 */
import { DateTime } from "luxon";
import type { EventbriteCleanupFailure } from "../store/cleanup-eventbrite.js";
import { MAX_LISTED_URLS, type FetchFailure } from "./fetch-failure-stats.js";
import type { RuleFailure, RuleReadFailure } from "../rules/learned-rules.js";
import { SGT } from "../dates/sgt-time.js";
import type { StructureWarning } from "./structure-warnings.js";

/** How far back to read. A longer streak renders as `N+ days`. */
export const HISTORY_SCAN_DAYS = 90;

/**
 * How far back a signal that broke its streak is still counted as recurring.
 * Long enough to catch a block that comes back every few days, short enough
 * that one bad day last quarter does not mark a fresh break as old.
 */
export const RECURRENCE_WINDOW_DAYS = 30;

const TABLE = "scrape_health_snapshots";

/** One warning as stored: enough to recognise it tomorrow and name it if it clears. */
export interface HealthSignal {
  /** Identity across runs. Digits are folded out, see `fold`. */
  key: string;
  /** How the digest names it, e.g. `esplanade: HTTP 404`. */
  label: string;
  source: string;
  /** Fetch failures only: every distinct url (see `FetchFailure.allUrls`). */
  urls?: string[];
}

export interface HealthSnapshot {
  createdAt: string;
  signals: HealthSignal[];
}

/** What the digest prints after a warning line. */
export interface SignalHistory {
  /** Consecutive Singapore days, today included, on which a run reported it. */
  days: number;
  /** The streak reaches back past the oldest stored run, so it may be longer. */
  atLeast: boolean;
  /** The previous run did not report it. */
  isNew: boolean;
  /** Urls the previous run did not have, at most `MAX_LISTED_URLS`. */
  newUrls?: string[];
  newUrlCount?: number;
  /** Urls the previous run had and this one does not. */
  goneUrlCount?: number;
  /**
   * Earlier days, before a clear day ended the streak, on which a run reported
   * it. Absent when there are none. `isNew` and `days` only look back to the
   * last clear day, so an intermittent failure read "NEW" every time it came
   * back: onepa's token 403 on 2026-12-13 and again on 12-16 (SGT).
   */
  recurrence?: SignalRecurrence;
}

export interface SignalRecurrence {
  /** Distinct Singapore days with it, before the streak and inside the window. */
  earlierDays: number;
  /** The most recent of those days, `YYYY-MM-DD`. */
  lastDay: string;
  /**
   * Calendar days looked at, today included: `RECURRENCE_WINDOW_DAYS`, or
   * fewer while the stored history is shorter than that.
   */
  windowDays: number;
}

/** The digest-level part: is there a history at all, and what cleared. */
export interface WarningHistory {
  /** Nothing stored yet: no line carries days until the next run. */
  firstRun: boolean;
  readError?: string;
  saveError?: string;
  /** Labels the previous run reported and this run did not. */
  cleared: string[];
}

/**
 * Digits out, so a moving count stays one signal: sportshub's "detail-page cap
 * reached (37)" says 41 the next day, and keyed on the raw text a month-old
 * warning would read NEW every morning.
 */
function fold(text: string): string {
  return text.replace(/\d+/g, "#");
}

/**
 * A mass 404 (`moved`) is another warning than a few dead links, and a few
 * `scattered` failures another than a block (#509), each with its own days and
 * urls. The other keys kept their shape, so their history carries.
 */
const fetchKey = (
  f: Pick<FetchFailure, "source" | "status" | "error">,
  extent: "" | "|moved" | "|scattered",
): string => `fetch|${f.source}|${f.status ?? ""}|${fold(f.error ?? "")}${extent}`;

export function fetchFailureSignal(
  f: Pick<
    FetchFailure,
    "source" | "status" | "error" | "url" | "urls" | "allUrls" | "moved" | "scattered"
  >,
): HealthSignal {
  const what = f.moved
    ? "most pages answered 404"
    : f.status != null
      ? `HTTP ${f.status}`
      : (f.error ?? "unknown error");
  const urls = f.allUrls ?? f.urls ?? (f.url ? [f.url] : undefined);
  return {
    key: fetchKey(f, f.scattered ? "|scattered" : f.moved ? "|moved" : ""),
    label: `${f.source}: ${what}${f.scattered ? " on a few pages" : ""}`,
    source: f.source,
    ...(urls ? { urls } : {}),
  };
}

/**
 * The key of the few failures that a mass one of the same kind holds in its row:
 * the dead links of a mass 404, the scattered timeouts of a block. They did not
 * clear on the day the mass failure came.
 */
const absorbedKey = (f: FetchFailure): string => fetchKey(f, f.moved ? "" : "|scattered");

export function structureWarningSignal(
  w: Pick<StructureWarning, "source" | "selector" | "detail" | "truncation">,
): HealthSignal {
  return {
    key: `structure|${w.source}|${w.truncation ?? "break"}|${fold(w.selector)}|${fold(w.detail)}`,
    label: `${w.source}: ${w.detail}`,
    source: w.source,
  };
}

/**
 * One per learned rule, whatever it threw: the rule is what gets fixed or
 * deactivated. The name is not folded, as it is an identity, not a count. A
 * price rule's key has its own prefix: `price_patterns` is a separate table, so
 * a name can be both. The date key kept its #91 shape, so its history carries.
 */
export function ruleFailureSignal(
  r: Pick<RuleFailure, "kind" | "source" | "patternName">,
): HealthSignal {
  return {
    key: `${r.kind === "price" ? "price-rule" : "rule"}|${r.source}|${r.patternName}`,
    label: `${r.source}: learned ${r.kind} rule "${r.patternName}" threw`,
    source: r.source,
  };
}

/**
 * One per source and table. The date key kept its #134 shape, so its history
 * carries; another table's key is prefixed with its kind, as in
 * `ruleFailureSignal`.
 */
export function ruleReadFailureSignal(r: Pick<RuleReadFailure, "kind" | "source">): HealthSignal {
  return {
    key: `${r.kind === "date" ? "" : `${r.kind}-`}rule-read|${r.source}`,
    label: `${r.source}: learned ${r.kind} rules could not be read`,
    source: r.source,
  };
}

/**
 * The `scraper_runs` read behind the dry-day counts (#238). Its own history
 * lives here, in `scrape_health_snapshots`, so a day count survives the
 * failure it reports.
 */
export function zeroStreaksReadSignal(): HealthSignal {
  return {
    key: "streak-read|scraper_runs",
    label: "scraper_runs: dry-day counts could not be read",
    source: "scraper_runs",
  };
}

/** What each Eventbrite cleanup step is called in a signal label. */
const CLEANUP_STEP_LABELS: Record<EventbriteCleanupFailure["step"], string> = {
  purge: "the ToS purge failed",
  "sweep-read": "the 404 sweep could not read its rows",
  cancel: "the 404 sweep's cancel writes failed",
};

/** One per step, whatever it failed with: the step is what gets looked at. */
export function cleanupFailureSignal(f: Pick<EventbriteCleanupFailure, "step">): HealthSignal {
  return {
    key: `cleanup|eventbrite|${f.step}`,
    label: `eventbrite: ${CLEANUP_STEP_LABELS[f.step]}`,
    source: "eventbrite",
  };
}

function sgtDay(iso: string): string {
  return DateTime.fromISO(iso, { zone: "utc" }).setZone(SGT).toISODate()!;
}

/** Stored runs before `now`, newest first. */
function previousRuns(snapshots: HealthSnapshot[], now: string): HealthSnapshot[] {
  const cutoff = Date.parse(now);
  return snapshots
    .filter((s) => Date.parse(s.createdAt) < cutoff)
    .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
}

/**
 * Each current signal's history against the stored runs before `now`.
 *
 * Days are counted like `zero-streaks.ts`: Singapore calendar days walking back
 * from today; a day with no stored run is skipped (the cron may not have
 * fired — 2026-12-08 had none), a day whose runs lack the signal ends the
 * streak, and several runs on one day count once. "New" compares with the
 * latest stored run, so a same-day re-run is not new. Days before the clear
 * day that ended the streak are counted separately, within the last
 * `RECURRENCE_WINDOW_DAYS`, as `recurrence`.
 *
 * Empty when there is no earlier run: with nothing to compare, "new" would be
 * a guess, and the digest says the history starts instead.
 */
export function computeSignalHistory(
  signals: HealthSignal[],
  snapshots: HealthSnapshot[],
  now: string,
): Map<string, SignalHistory> {
  const out = new Map<string, SignalHistory>();
  const runs = previousRuns(snapshots, now);
  if (runs.length === 0) return out;

  const keysByDay = new Map<string, Set<string>>();
  for (const run of runs) {
    const day = sgtDay(run.createdAt);
    const keys = keysByDay.get(day) ?? new Set<string>();
    for (const s of run.signals) keys.add(s.key);
    keysByDay.set(day, keys);
  }
  const today = sgtDay(now);
  const todayStart = DateTime.fromISO(today, { zone: SGT });
  const oldestDay = sgtDay(runs[runs.length - 1].createdAt);
  const latest = runs[0];
  const windowStart = DateTime.max(
    todayStart.minus({ days: RECURRENCE_WINDOW_DAYS - 1 }),
    DateTime.fromISO(oldestDay, { zone: SGT }),
  );
  const windowStartDay = windowStart.toISODate()!;
  const windowDays = Math.round(todayStart.diff(windowStart, "days").days) + 1;

  for (const signal of signals) {
    let days = 1;
    let brokenOn: string | null = null;
    let cursor = todayStart;
    for (let i = 1; i < HISTORY_SCAN_DAYS; i++) {
      cursor = cursor.minus({ days: 1 });
      const day = cursor.toISODate()!;
      if (day < oldestDay) break;
      const keys = keysByDay.get(day);
      if (!keys) continue;
      if (!keys.has(signal.key)) {
        brokenOn = day;
        break;
      }
      days++;
    }

    const before = latest.signals.find((s) => s.key === signal.key);
    const history: SignalHistory = { days, atLeast: brokenOn === null, isNew: !before };
    if (brokenOn !== null) {
      const clearDay = brokenOn;
      const earlier = [...keysByDay]
        .filter(([day, keys]) => day < clearDay && day >= windowStartDay && keys.has(signal.key))
        .map(([day]) => day)
        .sort();
      if (earlier.length > 0) {
        history.recurrence = {
          earlierDays: earlier.length,
          lastDay: earlier[earlier.length - 1],
          windowDays,
        };
      }
    }
    if (before && signal.urls) {
      const had = new Set(before.urls ?? []);
      const has = new Set(signal.urls);
      const added = signal.urls.filter((u) => !had.has(u));
      history.newUrls = added.slice(0, MAX_LISTED_URLS);
      history.newUrlCount = added.length;
      history.goneUrlCount = [...had].filter((u) => !has.has(u)).length;
    }
    out.set(signal.key, history);
  }
  return out;
}

/**
 * Labels the latest stored run reported and this run did not, leaving out
 * sources that failed this run: a source that threw reported nothing, so its
 * warnings did not clear, and its FAILED line already speaks for it.
 */
export function clearedSignals(
  signals: HealthSignal[],
  snapshots: HealthSnapshot[],
  failedSources: string[],
): string[] {
  if (snapshots.length === 0) return [];
  const latest = snapshots.reduce((a, b) =>
    Date.parse(b.createdAt) > Date.parse(a.createdAt) ? b : a,
  );
  const current = new Set(signals.map((s) => s.key));
  const failed = new Set(failedSources);
  const seen = new Set<string>();
  const out: string[] = [];
  for (const s of latest.signals) {
    if (current.has(s.key) || failed.has(s.source) || seen.has(s.key)) continue;
    seen.add(s.key);
    out.push(s.label);
  }
  return out;
}

/**
 * The latest run's warnings from each check this run skipped (`skippedCheck`).
 * A skipped check learned nothing, so stored again under this run they neither
 * clear nor end their streak. Without this a skipped abandoned-row check read
 * as "cleared", and the warning came back the next day as NEW, day 1.
 */
export function carriedSignals(
  warnings: Array<Pick<StructureWarning, "source" | "skippedCheck">>,
  runs: HealthSnapshot[],
  current: HealthSignal[],
): HealthSignal[] {
  const skipped = new Set(
    warnings.flatMap((w) => (w.skippedCheck ? [`${w.source}|${fold(w.skippedCheck)}`] : [])),
  );
  if (skipped.size === 0 || runs.length === 0) return [];
  const latest = runs.reduce((a, b) => (Date.parse(b.createdAt) > Date.parse(a.createdAt) ? b : a));
  const have = new Set(current.map((s) => s.key));
  return latest.signals.filter((s) => {
    // The key is `structure|source|truncation|selector|detail`.
    const [kind, source, , selector] = s.key.split("|");
    return kind === "structure" && skipped.has(`${source}|${selector}`) && !have.has(s.key);
  });
}

/**
 * The latest run's signals under `keys`, which this run could not tell about,
 * so they must neither clear nor restart at day 1:
 * - Each Eventbrite cleanup step this run did not exercise. The `cancel` signal
 *   exists only on a run that tried a cancel write: a run whose sweep could not
 *   read its rows, or saw no 404, tried none.
 * - The few failures a mass one of the same kind took into its row (`absorbedKey`).
 */
function carriedByKey(
  keys: string[],
  runs: HealthSnapshot[],
  current: HealthSignal[],
): HealthSignal[] {
  if (keys.length === 0 || runs.length === 0) return [];
  const untold = new Set(keys);
  const latest = runs.reduce((a, b) => (Date.parse(b.createdAt) > Date.parse(a.createdAt) ? b : a));
  const have = new Set(current.map((s) => s.key));
  return latest.signals.filter((s) => untold.has(s.key) && !have.has(s.key));
}

function errorText(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

/** The stored runs of the last `HISTORY_SCAN_DAYS`, or why they could not be read. */
export async function loadHealthHistory(
  now: string,
): Promise<{ snapshots: HealthSnapshot[] } | { error: string }> {
  try {
    // Lazy: `supabase.ts` throws at import without service-role env, which
    // would make the pure functions above untestable (as in zero-streaks.ts).
    const { supabase } = await import("../store/supabase.js");
    const since = new Date(Date.parse(now) - HISTORY_SCAN_DAYS * 86_400_000).toISOString();
    const { data, error } = await supabase
      .from(TABLE)
      .select("created_at,signals")
      .gte("created_at", since);
    if (error || !data) return { error: error?.message ?? "no data" };
    const snapshots = (data as Array<{ created_at: string; signals: unknown }>)
      .filter((row) => Array.isArray(row.signals))
      .map((row) => ({ createdAt: row.created_at, signals: row.signals as HealthSignal[] }));
    return { snapshots };
  } catch (err) {
    return { error: errorText(err) };
  }
}

/** Store this run's signals. Returns the error message, or null when saved. */
export async function saveHealthSnapshot(
  signals: HealthSignal[],
  now: string,
): Promise<string | null> {
  try {
    const { supabase } = await import("../store/supabase.js");
    // created_at written explicitly, as on every cache upsert here: the
    // history is keyed on it, and the caller's clock is the one the digest uses.
    const { error } = await supabase.from(TABLE).insert({ created_at: now, signals });
    return error ? error.message : null;
  } catch (err) {
    return errorText(err);
  }
}

type WithHistory<T> = T & { history?: SignalHistory };

export interface TrackInput<
  F extends FetchFailure,
  W extends StructureWarning,
  R extends RuleFailure = RuleFailure,
> {
  fetchFailures: F[];
  structureWarnings: W[];
  ruleFailures?: R[];
  ruleReadFailures?: RuleReadFailure[];
  cleanupFailures?: EventbriteCleanupFailure[];
  /** Cleanup steps this run did not exercise; see `carriedByKey`. */
  skippedCleanupSteps?: EventbriteCleanupFailure["step"][];
  /** Set when `getZeroStreaks` could not read `scraper_runs`. */
  zeroStreaksReadError?: string;
  failedSources: string[];
  now?: string;
}

export interface TrackDeps {
  load: typeof loadHealthHistory;
  save: typeof saveHealthSnapshot;
}

/**
 * Read the stored runs, annotate this run's warnings, then store this run.
 * Read first, or this run would compare with itself. Never throws.
 */
export async function trackHealthHistory<
  F extends FetchFailure,
  W extends StructureWarning,
  R extends RuleFailure = RuleFailure,
>(
  input: TrackInput<F, W, R>,
  deps: TrackDeps = { load: loadHealthHistory, save: saveHealthSnapshot },
): Promise<{
  fetchFailures: WithHistory<F>[];
  structureWarnings: WithHistory<W>[];
  ruleFailures: WithHistory<R>[];
  ruleReadFailures: WithHistory<RuleReadFailure>[];
  cleanupFailures: WithHistory<EventbriteCleanupFailure>[];
  zeroStreaksReadFailure?: WithHistory<{ error: string }>;
  warningHistory: WarningHistory;
}> {
  const now = input.now ?? new Date().toISOString();
  const ruleFailures = input.ruleFailures ?? [];
  const fetchSignals = input.fetchFailures.map(fetchFailureSignal);
  const structureSignals = input.structureWarnings.map(structureWarningSignal);
  const ruleSignals = ruleFailures.map(ruleFailureSignal);
  const ruleReadFailures = input.ruleReadFailures ?? [];
  const readSignals = ruleReadFailures.map(ruleReadFailureSignal);
  const cleanupFailures = input.cleanupFailures ?? [];
  const cleanupSignals = cleanupFailures.map(cleanupFailureSignal);
  const streakReadError = input.zeroStreaksReadError;
  const streakReadSignal = zeroStreaksReadSignal();
  const signals = [
    ...fetchSignals,
    ...structureSignals,
    ...ruleSignals,
    ...readSignals,
    ...cleanupSignals,
    ...(streakReadError !== undefined ? [streakReadSignal] : []),
  ];

  const warningHistory: WarningHistory = { firstRun: false, cleared: [] };
  let history = new Map<string, SignalHistory>();
  let carried: HealthSignal[] = [];
  try {
    const loaded = await deps.load(now);
    if ("error" in loaded) {
      warningHistory.readError = loaded.error;
    } else {
      const runs = previousRuns(loaded.snapshots, now);
      warningHistory.firstRun = runs.length === 0;
      history = computeSignalHistory(signals, runs, now);
      carried = [
        ...carriedSignals(input.structureWarnings, runs, signals),
        ...carriedByKey(
          [
            ...(input.skippedCleanupSteps ?? []).map((step) => cleanupFailureSignal({ step }).key),
            ...input.fetchFailures.filter((f) => !f.scattered).map(absorbedKey),
          ],
          runs,
          signals,
        ),
      ];
      warningHistory.cleared = clearedSignals([...signals, ...carried], runs, input.failedSources);
    }
  } catch (err) {
    warningHistory.readError = errorText(err);
  }

  try {
    const saveError = await deps.save([...signals, ...carried], now);
    if (saveError) warningHistory.saveError = saveError;
  } catch (err) {
    warningHistory.saveError = errorText(err);
  }

  const annotate = <T extends object>(item: T, signal: HealthSignal): WithHistory<T> => {
    const h = history.get(signal.key);
    return h ? { ...item, history: h } : ({ ...item } as WithHistory<T>);
  };
  return {
    fetchFailures: input.fetchFailures.map((f, i) => annotate(f, fetchSignals[i])),
    structureWarnings: input.structureWarnings.map((w, i) => annotate(w, structureSignals[i])),
    ruleFailures: ruleFailures.map((r, i) => annotate(r, ruleSignals[i])),
    ruleReadFailures: ruleReadFailures.map((r, i) => annotate(r, readSignals[i])),
    cleanupFailures: cleanupFailures.map((f, i) => annotate(f, cleanupSignals[i])),
    ...(streakReadError !== undefined
      ? { zeroStreaksReadFailure: annotate({ error: streakReadError }, streakReadSignal) }
      : {}),
    warningHistory,
  };
}
