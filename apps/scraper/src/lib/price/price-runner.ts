/**
 * Issue #6 — sticky-learning runner for price extraction.
 *
 * Mirrors lib/rules/rule-engine.ts (date_format_rules) but for prices. Each
 * rule is a regex_pattern (used as a quick filter) + extract_logic
 * (a JS function body that takes `text` and returns `{ min, max,
 * currency, isFree? } | null`). The body is DeepSeek-generated (see
 * price-auto-fix.ts), NOT human-reviewed — so it runs in an isolated
 * node:vm sandbox (runExtractSandboxed) with no host globals + a timeout.
 */
import { supabase } from "../store/supabase.js";
import { isRegexPatternSafe } from "@sg-today/rule-safety";
import { runExtractSandboxed, safeRegexTest } from "../rules/rule-safety.js";
import { hashSuffix, recordRuleFailure, ruleTableReads } from "../rules/rule-engine.js";

export interface PricePattern {
  id: string;
  source: string;
  pattern_name: string;
  regex_pattern: string;
  extract_logic: string;
  priority: number;
  is_active: boolean;
}

export interface PriceResult {
  min: number;
  max: number;
  currency: string;
  isFree?: boolean;
}

const priceRuleReads = ruleTableReads<PricePattern>("price", "price_patterns", (source) =>
  supabase
    .from("price_patterns")
    .select("id, source, pattern_name, regex_pattern, extract_logic, priority, is_active")
    .eq("source", source)
    .eq("is_active", true)
    .order("priority", { ascending: false }),
);

/** A source's active price rules; rejects when the read fails (#243). See `ruleTableReads`. */
export function loadPricePatterns(source: string): Promise<PricePattern[]> {
  return priceRuleReads.load(source);
}

export function clearPricePatternCache(): void {
  priceRuleReads.clear();
}

/**
 * Run DeepSeek-generated extract_logic against text inside an isolated node:vm
 * sandbox (no process/require/fetch, wall-clock timeout). See rule-safety.ts.
 */
function runExtract(rule: PricePattern, text: string): PriceResult | null {
  try {
    const raw = runExtractSandboxed<Partial<PriceResult> | null>(rule.extract_logic, text);
    if (!raw) return null;
    const min = typeof raw.min === "number" ? raw.min : NaN;
    const max = typeof raw.max === "number" ? raw.max : NaN;
    if (!Number.isFinite(min) || !Number.isFinite(max)) return null;
    return {
      min,
      max,
      currency: raw.currency || "SGD",
      ...(raw.isFree !== undefined ? { isFree: raw.isFree } : {}),
    };
  } catch (err) {
    // A throw is a defect in the rule, not a miss: record it for the digest
    // (#130), then fall through to the next rule as before.
    recordRuleFailure("price", rule, err);
    return null;
  }
}

/**
 * Issue #6 — persist a learned price pattern. Mirrors saveRule in
 * lib/rules/rule-engine.ts: throws on supabase error so callers can capture
 * failures instead of silently dropping the rule. `is_active` defaults
 * true; pass `{ is_active: false }` for the issue #8-style bypass when
 * confidence < 80 so admins can promote via /admin/price-patterns.
 *
 * A format's identity is its regex (see saveRule), but price_patterns only
 * enforces UNIQUE (source, pattern_name), so this picks the row itself
 * (issue #84):
 *   - regex already stored: update that row's body only. Its name, priority
 *     and is_active stay, so a re-learn never undoes an admin's on/off choice,
 *     and a low-confidence body never replaces a live rule's body.
 *   - otherwise: INSERT, never upsert, under the model's name, or the name
 *     plus hashSuffix when a different regex holds it. An insert cannot
 *     overwrite. A concurrent save that took the name after the read fails it
 *     with 23505, and one re-read then decides again.
 */
export async function savePricePattern(
  source: string,
  rule: {
    pattern_name: string;
    regex_pattern: string;
    extract_function: string;
    examples: string[];
  },
  options: { is_active?: boolean } = {},
): Promise<void> {
  const isActive = options.is_active ?? true;

  for (let attempt = 1; ; attempt++) {
    const rows = await readStoredPatterns(source);
    const sameRegex = rows.find((r) => r.regex_pattern === rule.regex_pattern);
    if (sameRegex) return updateStoredBody(source, sameRegex, rule, isActive);

    const nameTaken = rows.some((r) => r.pattern_name === rule.pattern_name);
    const patternName = nameTaken
      ? `${rule.pattern_name}_${hashSuffix(rule.regex_pattern)}`
      : rule.pattern_name;
    const { error } = await supabase.from("price_patterns").insert({
      source,
      pattern_name: patternName,
      regex_pattern: rule.regex_pattern,
      extract_logic: rule.extract_function,
      example_input: rule.examples[0] ?? null,
      priority: 5,
      is_active: isActive,
      auto_generated: true,
    });
    if (!error) return;
    if (error.code === UNIQUE_VIOLATION && attempt === 1) {
      console.warn(
        `[price-runner] ${source}/${patternName} was taken after the read; re-reading once`,
      );
      continue;
    }
    console.error(
      `[price-runner] savePricePattern failed for ${source}/${patternName}:`,
      error.message,
      error.details,
      error.hint,
    );
    throw new Error(`savePricePattern failed: ${error.message}`);
  }
}

const UNIQUE_VIOLATION = "23505";

type StoredPattern = Pick<PricePattern, "id" | "pattern_name" | "regex_pattern" | "is_active">;

async function readStoredPatterns(source: string): Promise<StoredPattern[]> {
  const { data, error } = await supabase
    .from("price_patterns")
    .select("id, pattern_name, regex_pattern, is_active")
    .eq("source", source)
    .order("created_at", { ascending: true });
  if (error) {
    console.error(
      `[price-runner] savePricePattern could not read ${source}'s stored patterns:`,
      error.message,
    );
    throw new Error(`savePricePattern failed: ${error.message}`);
  }
  return (data ?? []) as StoredPattern[];
}

async function updateStoredBody(
  source: string,
  stored: StoredPattern,
  rule: { extract_function: string; examples: string[] },
  isActive: boolean,
): Promise<void> {
  if (stored.is_active && !isActive) return;
  const { error } = await supabase
    .from("price_patterns")
    .update({ extract_logic: rule.extract_function, example_input: rule.examples[0] ?? null })
    .eq("id", stored.id);
  if (error) {
    console.error(
      `[price-runner] savePricePattern failed to update ${source}/${stored.pattern_name}:`,
      error.message,
    );
    throw new Error(`savePricePattern failed: ${error.message}`);
  }
}

export async function tryPricePatterns(
  source: string,
  rawText: string,
): Promise<PriceResult | null> {
  if (!rawText || !rawText.trim()) return null;
  // A failed read, returned or thrown, is already logged and recorded for the
  // digest (#243). The caller falls back as for a prose no rule matches.
  const rules = await loadPricePatterns(source).catch(() => null);
  if (!rules) return null;
  for (const rule of rules) {
    // M2 static pre-filter + round-6 R6-H1 bounded execution: cheap static
    // ReDoS reject, then run .test() under a vm wall-clock timeout so a shape
    // that slips the heuristic is interrupted rather than pinning the scraper.
    if (!isRegexPatternSafe(rule.regex_pattern)) continue;
    if (!safeRegexTest(rule.regex_pattern, rawText)) continue;
    const result = runExtract(rule, rawText);
    if (result) return result;
  }
  return null;
}
