/**
 * Issue #6 — sticky-learning runner for price extraction.
 *
 * Mirrors lib/rule-engine.ts (date_format_rules) but for prices. Each
 * rule is a regex_pattern (used as a quick filter) + extract_logic
 * (a JS function body that takes `text` and returns `{ min, max,
 * currency, isFree? } | null`). The body is DeepSeek-generated (see
 * price-auto-fix.ts), NOT human-reviewed — so it runs in an isolated
 * node:vm sandbox (runExtractSandboxed) with no host globals + a timeout.
 */
import { supabase } from "./supabase.js";
import { isRegexPatternSafe } from "@sg-today/rule-safety";
import { runExtractSandboxed, safeRegexTest } from "./rule-safety.js";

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

let cache: Map<string, PricePattern[]> = new Map();

export async function loadPricePatterns(source: string): Promise<PricePattern[]> {
  if (cache.has(source)) return cache.get(source)!;

  const { data } = await supabase
    .from("price_patterns")
    .select("id, source, pattern_name, regex_pattern, extract_logic, priority, is_active")
    .eq("source", source)
    .eq("is_active", true)
    .order("priority", { ascending: false });

  const rules = (data ?? []) as PricePattern[];
  cache.set(source, rules);
  return rules;
}

export function clearPricePatternCache(): void {
  cache = new Map();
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
  } catch {
    return null;
  }
}

/**
 * Issue #6 — persist a learned price pattern. Mirrors saveRule in
 * lib/rule-engine.ts: throws on supabase error so callers can capture
 * failures instead of silently dropping the rule. `is_active` defaults
 * true; pass `{ is_active: false }` for the issue #8-style bypass when
 * confidence < 80 so admins can promote via /admin/price-patterns.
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
  const { error } = await supabase.from("price_patterns").upsert(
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
    { onConflict: "source,pattern_name" },
  );
  if (error) {
    console.error(
      `[price-runner] savePricePattern failed for ${source}/${rule.pattern_name}:`,
      error.message,
      error.details,
      error.hint,
    );
    throw new Error(`savePricePattern failed: ${error.message}`);
  }
}

export async function tryPricePatterns(
  source: string,
  rawText: string,
): Promise<PriceResult | null> {
  if (!rawText || !rawText.trim()) return null;
  const rules = await loadPricePatterns(source);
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
