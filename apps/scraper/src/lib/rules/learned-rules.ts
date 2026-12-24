/**
 * What the learned-rule tables share: `date_format_rules` (rule-engine.ts),
 * `price_patterns` (price/price-runner.ts) and `category_keywords`
 * (category/category-keyword-cache.ts).
 *
 *   - `ruleTableReads`: one source's rows, read once per run. All three.
 *   - `runSandboxedRules`, `checkRuleCandidate`: running a rule that DeepSeek
 *     wrote, and the gate before it is saved. Dates and prices only: a category
 *     keyword is a plain string that is matched, never executed.
 *   - The rules that threw and the tables that could not be read this run, for
 *     the digest.
 *
 * What a rule's result must look like, how a table is queried and how a rule is
 * saved stay with each table.
 */
import { isRegexPatternSafe } from "@sg-today/rule-safety";
import { isRuleBodySafe, runExtractSandboxed, safeRegexTest } from "./rule-safety.js";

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
function recordRuleFailure(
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

/** A rule that DeepSeek wrote: a regex that names the format, and a JS function body that reads it. */
export interface SandboxedRule {
  source: string;
  pattern_name: string;
  regex_pattern: string;
  extract_logic: string;
  is_active: boolean;
}

/**
 * Run each active rule whose regex matches `text`, in the order given, until
 * `parse` accepts what one returned. `parse` returns null for a result that is
 * no answer, and may throw for one that breaks its table's contract.
 *
 * SECURITY: extract_logic is DeepSeek-generated (see date-rule-learning.ts and
 * price-auto-fix.ts), NOT human-reviewed before activation — treat it as
 * semi-trusted. It is executed in an isolated node:vm context
 * (runExtractSandboxed) with no access to process/require/fetch and a wall-clock
 * timeout, so a malicious or hallucinated body cannot reach host globals or hang
 * the scrape.
 *
 * A throw is a DEFECT in the rule, not a normal skip — count and log it so a dead
 * rule layer can't hide again (see `RuleFailure`). Deliberately non-fatal: the
 * scrape continues to the next rule. A `candidate` is only logged: the validator
 * is still judging it, so it is in no table to deactivate. If it is saved and
 * throws in a later scrape, that scrape counts it.
 */
export function runSandboxedRules<Out extends object>(
  kind: RuleFailure["kind"],
  rules: readonly SandboxedRule[],
  text: string,
  parse: (raw: unknown) => Out | null,
  { candidate = false }: { candidate?: boolean } = {},
): Out | null {
  for (const rule of rules) {
    if (!rule.is_active) continue;
    // M2 static pre-filter + round-6 R6-H1 bounded execution: isRegexPatternSafe
    // rejects obvious ReDoS shapes cheaply, and safeRegexTest runs the .test()
    // under a vm wall-clock timeout so a shape that slips the static heuristic
    // is interrupted instead of pinning the scraper's main thread.
    if (!isRegexPatternSafe(rule.regex_pattern)) continue;
    try {
      if (!safeRegexTest(rule.regex_pattern, text)) continue;
      const result = parse(runExtractSandboxed(rule.extract_logic, text));
      if (result) return result;
    } catch (err) {
      recordRuleFailure(kind, rule, err, !candidate);
    }
  }
  return null;
}

/**
 * Why a rule that DeepSeek proposed must not be saved, or null when it may be.
 *
 * SECURITY: a body that references a host-escape token (process, require, fetch,
 * Function, …) is rejected before it ever reaches the DB, since
 * `runSandboxedRules` will run it on every scrape. The vm sandbox is the runtime
 * backstop; this stops persistence up front. The regex is gated on WRITE too, not
 * just at execute time (H3): a ReDoS-prone pattern that slips past a future
 * read-side change would otherwise persist and hang `regex.test()` on the scraper
 * main thread.
 */
export function checkRuleCandidate(rule: {
  regex_pattern: string;
  extract_function: string;
}): { reason: "unsafe-body" | "unsafe-regex"; message: string } | null {
  if (!isRuleBodySafe(rule.extract_function)) {
    return {
      reason: "unsafe-body",
      message: "rule rejected by isRuleBodySafe (unsafe extract_logic body)",
    };
  }
  if (!isRegexPatternSafe(rule.regex_pattern)) {
    return {
      reason: "unsafe-regex",
      message: "rule rejected by isRegexPatternSafe (ReDoS-prone regex_pattern)",
    };
  }
  return null;
}
