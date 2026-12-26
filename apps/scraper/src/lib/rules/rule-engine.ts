import { supabase } from "../store/supabase.js";
import type { DateFormatRule } from "@sg-today/types";
import { ruleTableReads, runSandboxedRules } from "./learned-rules.js";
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
 *
 * `start` and `end` may be null: all-day events legitimately omit the time
 * (sistic exhibitions, NParks dailies), and `scheduleToISO` promotes a date-only
 * result to T00:00:00+08:00.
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
 * What the first of `rules` that reads `rawText` extracted, or null. `rules` are
 * in priority order. See `runSandboxedRules` for `candidate`.
 */
export function tryRules(
  rules: DateFormatRule[],
  rawText: string,
  options: { candidate?: boolean } = {},
): RuleResult | null {
  return runSandboxedRules("date", rules, rawText, parseRuleResult, options);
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
