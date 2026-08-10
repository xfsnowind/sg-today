import { supabase } from "./supabase.js";
import type { DateFormatRule } from "@sg-today/types";
import { isRegexPatternSafe } from "@sg-today/rule-safety";
import { runExtractSandboxed, safeRegexTest } from "./rule-safety.js";

export interface RuleResult {
  start: string | null;
  end: string | null;
  date: string | null;
  endDate: string | null;
}

let ruleCache: Map<string, DateFormatRule[]> = new Map();

export async function loadRules(source: string): Promise<DateFormatRule[]> {
  if (ruleCache.has(source)) return ruleCache.get(source)!;

  const { data } = await supabase
    .from("date_format_rules")
    .select("*")
    .eq("source", source)
    .eq("is_active", true)
    .order("priority", { ascending: false });

  const rules = (data ?? []) as DateFormatRule[];
  ruleCache.set(source, rules);
  return rules;
}

export function clearRuleCache(): void {
  ruleCache = new Map();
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
export function tryRules(rules: DateFormatRule[], rawText: string): RuleResult | null {
  for (const rule of rules) {
    if (!rule.is_active) continue;
    // M2 static pre-filter + round-6 R6-H1 bounded execution: isRegexPatternSafe
    // rejects obvious ReDoS shapes cheaply, and safeRegexTest runs the .test()
    // under a vm wall-clock timeout so a shape that slips the static heuristic
    // is interrupted instead of pinning the scraper's main thread.
    if (!isRegexPatternSafe(rule.regex_pattern)) continue;
    try {
      if (!safeRegexTest(rule.regex_pattern, rawText)) continue;
      const result = runExtractSandboxed<RuleResult | null>(rule.extract_logic, rawText);
      // Require at least a date. start/end being null is fine — all-day
      // events legitimately omit time (sistic exhibitions, NParks dailies);
      // scheduleToISO promotes a date-only result to T00:00:00+08:00.
      if (result && result.date) return result;
    } catch {
      // Skip broken rules
    }
  }
  return null;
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
  const { error } = await supabase.from("date_format_rules").upsert(
    {
      source,
      pattern_name: rule.pattern_name,
      regex_pattern: rule.regex_pattern,
      extract_logic: rule.extract_function,
      example_input: rule.examples[0] ?? null,
      priority: 5,
      is_active: isActive,
      auto_generated: true,
    },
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
  if (error) {
    console.error(
      `[rule-engine] saveRule failed for ${source}/${rule.pattern_name}:`,
      error.message,
      error.details,
      error.hint,
    );
    throw new Error(`saveRule failed: ${error.message}`);
  }
}
