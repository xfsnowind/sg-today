"use client";

import { useMemo } from "react";

interface Props {
  table: "date_format_rules" | "price_patterns";
  regexPattern: string;
  extractLogic: string;
  exampleInput: string | null;
}

type Evaluated =
  | { kind: "result"; value: unknown }
  | { kind: "nomatch" }
  | { kind: "error"; message: string };

/**
 * Run a rule's extract_logic against `text`. The DB stores it in several
 * shapes (counts across production rows):
 *   - bare body:        `const m = ...; return {...};`        (45)
 *   - named fn decl:    `function parseX(text) { ... }`        (62)
 *   - anonymous fn def: `function(text) { ... }`              (205)
 *   - arrow fn:         `(text) => { ... }`                    (2)
 *
 * The naive `new Function("text", body)` only works for the bare-body shape;
 * the anonymous form even throws "Function statements require a function name"
 * at parse time. Detect a full function definition and invoke it; otherwise
 * treat the source as a function body.
 */
function runExtractLogic(logic: string, text: string): unknown {
  const trimmed = logic.trim();
  const isFunctionExpr =
    /^function\b/.test(trimmed) ||
    /^\(?\s*(?:async\s+)?\([^)]*\)\s*=>/.test(trimmed) ||
    /^[A-Za-z_$][\w$]*\s*=>/.test(trimmed);

  const fn = isFunctionExpr
    ? (new Function(`return (${trimmed});`)() as (t: string) => unknown)
    : (new Function("text", logic) as (t: string) => unknown);

  return fn(text);
}

function evaluate(regexPattern: string, extractLogic: string, exampleInput: string): Evaluated {
  if (regexPattern) {
    try {
      if (!new RegExp(regexPattern, "i").test(exampleInput)) {
        return { kind: "nomatch" };
      }
    } catch {
      return { kind: "error", message: "invalid regex_pattern" };
    }
  }
  if (!extractLogic) return { kind: "error", message: "no extract_logic" };
  try {
    const value = runExtractLogic(extractLogic, exampleInput);
    return value == null ? { kind: "nomatch" } : { kind: "result", value };
  } catch (e) {
    return { kind: "error", message: e instanceof Error ? e.message : "extract_logic threw" };
  }
}

/**
 * Shows what a rule actually produces when run against its stored
 * `example_input`.
 *
 * SECURITY: `extract_logic` is admin-authored code stored in the DB — the
 * date_format_rules / price_patterns write policy is service_role-only, so it
 * is never attacker-controlled, and this page is admin-auth gated. The scraper
 * keeps rule execution server-side (rule-engine.ts / price-runner.ts), but
 * that invariant exists to keep rule code out of the scrape data path; this is
 * an admin review tool evaluating trusted code against a trusted example.
 * Browser evaluation is required here because the deploy target (Cloudflare
 * Pages, edge runtime) forbids `new Function`/`eval` server-side
 * ("Code generation from strings disallowed").
 */
export function RuleResultPreview({
  table: _table,
  regexPattern,
  extractLogic,
  exampleInput,
}: Props) {
  const evaluated = useMemo<Evaluated | null>(
    () => (exampleInput ? evaluate(regexPattern, extractLogic, exampleInput) : null),
    [regexPattern, extractLogic, exampleInput],
  );

  if (!exampleInput || !evaluated) return null;

  return (
    <p className="text-xs mt-1 flex items-start gap-1">
      <span className="text-[var(--color-text-muted)] shrink-0">Result:</span>
      {evaluated.kind === "nomatch" && (
        <span className="text-amber-700">rule does not match this example</span>
      )}
      {evaluated.kind === "error" && (
        <span className="text-red-600 font-mono break-all">error: {evaluated.message}</span>
      )}
      {evaluated.kind === "result" && (
        <span className="text-green-700 font-mono break-all">
          {JSON.stringify(evaluated.value)}
        </span>
      )}
    </p>
  );
}
