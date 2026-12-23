import { supabase } from "../store/supabase.js";
import type { DateFormatRule } from "@sg-today/types";
import { isRegexPatternSafe } from "@sg-today/rule-safety";
import { runExtractSandboxed, safeRegexTest } from "./rule-safety.js";
import { createHash } from "node:crypto";
import { fromSGTWallClock } from "../dates/sgt-time.js";

/** What a date rule extracted, as `parseRuleResult` checked it: dates `YYYY-MM-DD`, times `HH:MM`. */
export interface RuleResult {
  start: string | null;
  end: string | null;
  date: string;
  endDate: string | null;
}

/** The rule contract's `YYYY-MM-DD`; a one-digit month or day is padded. */
const RULE_DATE = /^(\d{4})-(\d{1,2})-(\d{1,2})$/;
/** The rule contract's `HH:MM`; a one-digit hour is padded. */
const RULE_TIME = /^(\d{1,2}):(\d{2})$/;

/** Absent, null and "" all mean the rule gave no value for a field. */
const isBlank = (value: unknown) => value === undefined || value === null || value === "";

function badField(field: string, value: unknown, shape: string): Error {
  // The sandbox caps the value's length (MAX_RESULT_TEXT).
  return new Error(
    `extract_logic returned ${field} ${JSON.stringify(value)}, which is not ${shape}`,
  );
}

function ruleDate(field: string, value: unknown): string | null {
  if (isBlank(value)) return null;
  const m = typeof value === "string" ? RULE_DATE.exec(value) : null;
  const ymd = m && `${m[1]}-${m[2].padStart(2, "0")}-${m[3].padStart(2, "0")}`;
  // The same parse scheduleToISO makes, so a date that passes here can be written.
  if (!ymd || !fromSGTWallClock(`${ymd}T00:00`).isValid) {
    throw badField(field, value, "a calendar date as YYYY-MM-DD");
  }
  return ymd;
}

/**
 * An end of exactly "24:00" is the end of the day ("10pm - 12am"). It is passed
 * on unchanged: `scheduleToISO`'s `clampHHMM` writes it as 23:00, as it did
 * before #400. Any other hour over 23 is a rule failure.
 */
function ruleTime(field: "start" | "end", value: unknown): string | null {
  if (isBlank(value)) return null;
  if (field === "end" && value === "24:00") return value;
  const m = typeof value === "string" ? RULE_TIME.exec(value) : null;
  if (!m || Number(m[1]) > 23 || Number(m[2]) > 59) {
    throw badField(field, value, "a time of day as HH:MM");
  }
  return `${m[1].padStart(2, "0")}:${m[2]}`;
}

/**
 * Parse what a date rule's `extract_logic` returned (#400). Null when it gave
 * no date: a skip, as for a rule written for another format. Throws when a
 * field breaks the contract the learn prompt states (`deepseek.ts`): until
 * #400 any truthy `date` was taken, and "2026-12-6" or a 5,000,010-character
 * string reached `scheduleToISO`, which gave a null `start_time`.
 */
function parseRuleResult(raw: unknown): RuleResult | null {
  if (raw === null || typeof raw !== "object") return null;
  const fields = raw as Record<string, unknown>;
  const date = ruleDate("date", fields.date);
  if (date === null) return null;
  return {
    date,
    start: ruleTime("start", fields.start),
    end: ruleTime("end", fields.end),
    endDate: ruleDate("endDate", fields.endDate),
  };
}

/**
 * Failed reads of one source's learned-rule table after which the run stops
 * reading it for that source and goes on without its learned rules. Each failed
 * read can wait out a Supabase timeout, and a lasting outage would otherwise
 * pay that on every date or price of the source.
 */
export const MAX_RULE_READS = 3;

/** What a learned-rule table query resolves to: supabase-js's `{ data, error }`. */
type RuleRows<T> = PromiseLike<{ data: T[] | null; error: { message: string } | null }>;

/**
 * One learned-rule table's rows per source, read once per run and shared by
 * concurrent callers. `load` rejects when the read fails, and keeps only a read
 * that worked, until a source has failed `MAX_RULE_READS` times: its last
 * failure is then kept for the rest of the run.
 *
 * supabase-js does not throw on a failed query; a PostgREST error and a network
 * error both come back as `{ data: null, error }`. Reading only `data` turned a
 * timeout into "this source has no learned rules", cached it for the whole run,
 * and said so nowhere: `date_format_rules` until #134, `price_patterns` until
 * #243, `category_keywords` until #253. Here every failed read is recorded for
 * the digest (`drainRuleReadFailures`), and the next call reads the table
 * again, up to the cap.
 */
export function ruleTableReads<T>(
  kind: RuleReadFailure["kind"],
  table: string,
  query: (source: string) => RuleRows<T>,
): { load(source: string): Promise<T[]>; clear(): void } {
  /** Per source, the read in flight or done, so concurrent callers share one query. */
  let cache = new Map<string, Promise<T[]>>();
  let failedReads = new Map<string, number>();

  async function read(source: string): Promise<T[]> {
    let rows: Awaited<RuleRows<T>>;
    try {
      rows = await query(source);
    } catch (err) {
      // A query can also reject (a failed fetch, a throwing client). Callers
      // catch the rejection and go on without the rules, so it is recorded
      // here like a returned error, or it would pass for "no rule matched".
      rows = { data: null, error: { message: err instanceof Error ? err.message : String(err) } };
    }
    const { data, error } = rows;
    if (error) {
      recordRuleReadFailure(kind, table, source, error.message);
      throw new Error(`${table} read failed for ${source}: ${error.message}`);
    }
    return data ?? [];
  }

  return {
    load(source) {
      const cached = cache.get(source);
      if (cached) return cached;
      const pending = read(source);
      cache.set(source, pending);
      // Registered before any caller's handler, so the cache is settled by the
      // time a caller sees the rejection.
      pending.catch(() => {
        const failed = (failedReads.get(source) ?? 0) + 1;
        failedReads.set(source, failed);
        if (failed < MAX_RULE_READS && cache.get(source) === pending) cache.delete(source);
      });
      return pending;
    },
    clear() {
      cache = new Map();
      failedReads = new Map();
    },
  };
}

const dateRuleReads = ruleTableReads<DateFormatRule>(
  "date",
  "date_format_rules",
  async (source) => {
    const { data, error } = await supabase
      .from("date_format_rules")
      .select("*")
      .eq("source", source)
      .eq("is_active", true)
      .order("priority", { ascending: false });
    // Priority ties break oldest-first. Learned rules all share priority 5 and
    // `tryRules` returns the FIRST match, so without a tiebreak the winner was
    // the physical row order Postgres happened to return — reshuffled by any
    // UPDATE.
    const rules = (data as DateFormatRule[] | null)?.sort(
      (a, b) =>
        (b.priority ?? 0) - (a.priority ?? 0) ||
        String(a.created_at ?? "").localeCompare(String(b.created_at ?? "")) ||
        String(a.id).localeCompare(String(b.id)),
    );
    return { data: rules ?? null, error };
  },
);

/** A source's active date rules; rejects when the read fails (#134). See `ruleTableReads`. */
export function loadRules(source: string): Promise<DateFormatRule[]> {
  return dateRuleReads.load(source);
}

export function clearRuleCache(): void {
  dateRuleReads.clear();
}

/**
 * Execution failures of learned rules, one record per rule.
 *
 * Why these exist: `tryRules` used to swallow every `extract_logic` throw in a
 * bare `catch {}`. That is the sole reason a TOTAL failure of the rule layer went
 * unnoticed — all 244 active rules threw on their own `example_input`, yet
 * `/admin/rules` reported "244 active", every scrape re-paid DeepSeek for formats
 * it had supposedly learned, and no test failed. A skip is a normal outcome; an
 * execution failure is a defect in the rule and must be visible.
 *
 * Counting alone was not visible: until #91 nothing read the count, so the
 * digest never named a broken rule. The orchestrator now drains it per scrape.
 * Learned price rules (`price-runner.ts`) record here too since #130: their
 * throws were swallowed the same way.
 */
export interface RuleFailure {
  /** The rule's table: `date_format_rules` (/admin/rules) or `price_patterns` (/admin/price-patterns). */
  kind: "date" | "price";
  source: string;
  /** The rule's `pattern_name`: the rule to fix or deactivate in its admin page. */
  patternName: string;
  /**
   * The first throw's message this run, cut to `MAX_RULE_ERROR_TEXT`
   * characters; later throws of the rule only add to `count`.
   */
  error: string;
  count: number;
}

/**
 * The most characters of a learned rule's failure text that are recorded,
 * logged and mailed (#331). The rule controls that text: what it throws, or a
 * field name the sandbox quotes when it rejects the returned value. Uncut, an
 * 8,000,000-character throw made a 32 MB digest, and the longest string V8
 * allows made `tryRules` and the digest throw `RangeError: Invalid string
 * length`, so no digest was sent.
 */
const MAX_RULE_ERROR_TEXT = 1000;

/** `text`, or its start marked with its full length, in at most MAX_RULE_ERROR_TEXT characters. */
function cutRuleErrorText(text: string): string {
  if (text.length <= MAX_RULE_ERROR_TEXT) return text;
  const mark = ` … [cut from ${text.length} characters]`;
  let end = MAX_RULE_ERROR_TEXT - mark.length;
  // Never end on a high surrogate: that would split a pair and leave a lone one.
  const last = text.charCodeAt(end - 1);
  if (last >= 0xd800 && last <= 0xdbff) end -= 1;
  // The concatenation copies the start out. A bare slice points into `text`,
  // so a record would keep all of it in memory until the digest is sent.
  return (" " + text.slice(0, end)).slice(1) + mark;
}

/** Keyed by kind, source and pattern_name, so 100 throws of one rule are one record. */
let ruleFailures = new Map<string, RuleFailure>();
/** Rules already logged this run, so a broken rule logs once, not once per input. */
let loggedFailures = new Set<string>();

/**
 * A source whose learned-rule table read failed this run. `count` is the reads
 * that failed, at most `MAX_RULE_READS`; at the cap, every later date or price
 * of the source in the run also went without its learned rules.
 */
export interface RuleReadFailure {
  /** Which learned-rule table could not be read. Its own union: not every table read is per-rule. */
  kind: "date" | "price" | "category";
  source: string;
  /** The first failed read's error this run. */
  error: string;
  count: number;
}

/** Keyed by kind and source: a source's date and price tables fail apart. */
let ruleReadFailures = new Map<string, RuleReadFailure>();

function recordRuleReadFailure(
  kind: RuleReadFailure["kind"],
  table: string,
  source: string,
  error: string,
): void {
  const key = `${kind}\x00${source}`;
  const seen = ruleReadFailures.get(key);
  if (seen) {
    seen.count += 1;
    return;
  }
  ruleReadFailures.set(key, { kind, source, error, count: 1 });
  console.error(
    `[rule-engine] ${table} read FAILED for ${source}: ${error}. ` +
      `The run goes on without its learned ${kind} rules; the table is read again, up to ` +
      `${MAX_RULE_READS} failed reads this run, then not at all.`,
  );
}

/** Snapshot and clear: called once per scrape by the orchestrator, for the digest. */
export function drainRuleReadFailures(): RuleReadFailure[] {
  const out = [...ruleReadFailures.values()];
  ruleReadFailures = new Map();
  return out;
}

/** Snapshot and clear: called once per scrape by the orchestrator, for the digest. */
export function drainRuleFailures(): RuleFailure[] {
  const out = [...ruleFailures.values()];
  ruleFailures = new Map();
  loggedFailures = new Set();
  return out;
}

/**
 * A learned rule's `extract_logic` threw. `counted: false` only logs it: a
 * rule still being validated is in no table, so there is nothing to deactivate.
 */
export function recordRuleFailure(
  kind: RuleFailure["kind"],
  rule: { source: string; pattern_name: string },
  err: unknown,
  counted = true,
): void {
  const key = `${kind}\x00${rule.source}\x00${rule.pattern_name}`;
  const error = err instanceof Error ? err.message : String(err);
  if (counted) {
    const seen = ruleFailures.get(key);
    if (seen) seen.count += 1;
    else
      ruleFailures.set(key, {
        kind,
        source: rule.source,
        patternName: rule.pattern_name,
        // Cut here and in the log, which a rule reaches once per run: a later
        // throw only counts, so it never pays for its text.
        error: cutRuleErrorText(error),
        count: 1,
      });
  }
  if (loggedFailures.has(key)) return;
  loggedFailures.add(key);
  console.warn(
    `[rule-engine] ${kind} rule extract_logic FAILED for ${rule.source}/${rule.pattern_name}: ` +
      cutRuleErrorText(error),
  );
}

/**
 * Try each rule against rawText in priority order.
 * Rules contain regex_pattern (to identify format) and extract_logic (JS function body).
 *
 * SECURITY: extract_logic is DeepSeek-generated (see auto-fix.ts), NOT
 * human-reviewed before activation — treat it as semi-trusted. It is executed
 * in an isolated node:vm context (runExtractSandboxed) with no access to
 * process/require/fetch and a wall-clock timeout, so a malicious or
 * hallucinated body cannot reach host globals or hang the scrape.
 */
export function tryRules(
  rules: DateFormatRule[],
  rawText: string,
  { candidate = false }: { candidate?: boolean } = {},
): RuleResult | null {
  for (const rule of rules) {
    if (!rule.is_active) continue;
    // M2 static pre-filter + round-6 R6-H1 bounded execution: isRegexPatternSafe
    // rejects obvious ReDoS shapes cheaply, and safeRegexTest runs the .test()
    // under a vm wall-clock timeout so a shape that slips the static heuristic
    // is interrupted instead of pinning the scraper's main thread.
    if (!isRegexPatternSafe(rule.regex_pattern)) continue;
    try {
      if (!safeRegexTest(rule.regex_pattern, rawText)) continue;
      // Require at least a date. start/end being null is fine — all-day
      // events legitimately omit time (sistic exhibitions, NParks dailies);
      // scheduleToISO promotes a date-only result to T00:00:00+08:00.
      const result = parseRuleResult(runExtractSandboxed(rule.extract_logic, rawText));
      if (result) return result;
    } catch (err) {
      // A throw, or a result that breaks the contract (#400), is a DEFECT in
      // the rule, not a normal skip — count and log it so
      // a dead rule layer can't hide again. Deliberately non-fatal: the scrape
      // continues to the next rule (see the 2026-08-10 finding in the counters'
      // doc comment above). A `candidate` is only logged: the validator is
      // still judging it, so it is not in date_format_rules to deactivate. If
      // it is saved and throws in a later scrape, that scrape counts it.
      recordRuleFailure("date", rule, err, !candidate);
    }
  }
  return null;
}

/**
 * Does an ACTIVE rule for `source` already extract a date from `rawText`?
 *
 * The phase-2 learn gate: a rule learned for a text an existing rule already
 * parses is a clone — one more candidate for the same text, with row order (not
 * correctness) picking the winner. Measured 2026-10-11: all five sportshub rules
 * learned after the 2026-08-10 executor fix were clones of this kind.
 */
export async function isCoveredByActiveRule(source: string, rawText: string): Promise<boolean> {
  return tryRules(await loadRules(source), rawText) !== null;
}

export async function saveRule(
  source: string,
  rule: {
    pattern_name: string;
    regex_pattern: string;
    extract_function: string;
    examples: string[];
  },
  options: { is_active?: boolean } = {},
): Promise<void> {
  // Low-confidence / one-off rules persist with is_active=false so admins can
  // promote them via /admin/rules instead of the rule being silently dropped.
  const isActive = options.is_active ?? true;
  const row = (patternName: string) => ({
    source,
    pattern_name: patternName,
    regex_pattern: rule.regex_pattern,
    extract_logic: rule.extract_function,
    example_input: rule.examples[0] ?? null,
    priority: 5,
    is_active: isActive,
    auto_generated: true,
  });
  const { error } = await supabase.from("date_format_rules").upsert(
    row(rule.pattern_name),
    // Dedup on the REGEX, not `pattern_name`. `pattern_name` is chosen freely by
    // the model, so the same format saved under a new label used to insert a
    // synonym instead of updating: production reached 312 rules of which 71
    // (22.8%) were duplicates, meetup alone holding 12 rows for one
    // byte-identical ISO 8601 pattern. `temperature: 0.1` narrows but cannot
    // eliminate naming drift across days and model revisions. (Migration
    // 20260409000000 added UNIQUE (source, pattern_name) for this same symptom;
    // that key could not work — a format's identity is its regex.)
    { onConflict: "source,regex_pattern" },
  );
  if (!error) return;

  // The table carries TWO unique keys and an upsert can only name one conflict
  // target. `(source, regex_pattern)` is the target above (one rule per
  // format); `(source, pattern_name)` is also enforced on purpose — migration
  // 20260810000000 kept it so one source cannot reuse a single name for two
  // formats. When the model reuses an existing NAME with a genuinely different
  // REGEX, the row is new by the conflict target and duplicate by the other
  // key, so the insert dies and the learned rule is lost — after the DeepSeek
  // call was already paid for (observed live: sportshub / "Good Pet Fair").
  //
  // Retry once under a disambiguated name. `pattern_name` is a free-text label
  // the model picks, so suffixing it costs nothing, whereas dropping the
  // constraint would discard a real invariant. The conflict target is
  // unchanged, so a later save of this same regex still UPDATES this row
  // rather than adding a synonym.
  if (isPatternNameCollision(error.message)) {
    const disambiguated = `${rule.pattern_name}_${hashSuffix(rule.regex_pattern)}`;
    console.warn(
      `[rule-engine] pattern_name "${rule.pattern_name}" already used by a different regex on ${source}; retrying as "${disambiguated}"`,
    );
    const { error: retryError } = await supabase
      .from("date_format_rules")
      .upsert(row(disambiguated), { onConflict: "source,regex_pattern" });
    if (!retryError) return;
    console.error(
      `[rule-engine] saveRule retry failed for ${source}/${disambiguated}:`,
      retryError.message,
    );
    throw new Error(`saveRule failed: ${retryError.message}`);
  }

  console.error(
    `[rule-engine] saveRule failed for ${source}/${rule.pattern_name}:`,
    error.message,
    error.details,
    error.hint,
  );
  throw new Error(`saveRule failed: ${error.message}`);
}

/** True for a `(source, pattern_name)` unique violation specifically. */
function isPatternNameCollision(message: string | undefined): boolean {
  return !!message && /uq_date_format_rules_source_pattern/.test(message);
}

/**
 * Short stable suffix derived from the regex, so the same format always
 * disambiguates to the same name.
 *
 * Stability is the whole point: a random suffix would insert a new synonym row
 * on every scrape, which is exactly the problem the regex conflict target was
 * introduced to solve.
 *
 * sha256 rather than a rolled 32-bit string hash — the cheap version truncated
 * to 6 base-36 chars collided on 6.9% of 200k distinct regexes, and a residual
 * collision here reads as the original duplicate-key failure (the retry would
 * hit the same `pattern_name` again). 10 hex chars keeps the label readable
 * while making that practically unreachable.
 */
export function hashSuffix(input: string): string {
  return createHash("sha256").update(input).digest("hex").slice(0, 10);
}
