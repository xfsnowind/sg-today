"use client";

import { useState, useEffect } from "react";
import { isRuleBodySafe, isRegexPatternSafe } from "@sg-today/rule-safety";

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

export function evaluate(
  regexPattern: string,
  extractLogic: string,
  exampleInput: string,
): Evaluated {
  if (regexPattern) {
    // L1 (round-3): this was the only execute-side path that compiled a learned
    // regex WITHOUT the shared ReDoS gate. A crafted (a{1,})+ pattern could pin
    // the admin browser tab. Refuse an unsafe pattern before new RegExp().
    if (!isRegexPatternSafe(regexPattern)) {
      return { kind: "error", message: "unsafe regex_pattern — not executed" };
    }
    try {
      if (!new RegExp(regexPattern, "i").test(exampleInput)) {
        return { kind: "nomatch" };
      }
    } catch {
      return { kind: "error", message: "invalid regex_pattern" };
    }
  }
  if (!extractLogic) return { kind: "error", message: "no extract_logic" };
  // Defense-in-depth (H2): refuse to execute a body that fails the shared
  // static reject-list, even in the admin browser. Bodies are learned by
  // DeepSeek / accepted via the confirm route, so a pre-gate row could carry a
  // host-escape token; never run it in a context that holds the admin session.
  if (!isRuleBodySafe(extractLogic)) {
    return { kind: "error", message: "unsafe rule body — not executed" };
  }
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
 * SECURITY: `extract_logic` is SEMI-TRUSTED, not "admin-authored" — it is
 * learned by DeepSeek (auto-fix.ts / price-auto-fix.ts) or accepted via the
 * confirm route. The DB write policy is service_role-only and this page is
 * admin-auth gated, but a learned body can still carry a host-escape token, so
 * `evaluate()` runs the shared `isRuleBodySafe` gate before executing it in the
 * admin browser (which holds the admin session). Browser evaluation is used
 * because the deploy target (Cloudflare Pages, edge runtime) forbids
 * `new Function`/`eval` server-side ("Code generation from strings disallowed").
 *
 * M2 (round-4): execution is now behind an EXPLICIT "Run preview" click, not an
 * auto-run on render. The static gate cannot be complete against a body that
 * reassembles a forbidden identifier at runtime (`'rotcurtsnoc'.split('')…`),
 * and a `new Function` body has NO wall-clock timeout on the main thread — so
 * an obfuscated or non-terminating learned body used to execute the instant an
 * admin merely opened the rules page. Requiring a click removes that drive-by
 * surface (the admin deliberately previews one specific rule). Full origin
 * isolation (a sandboxed iframe / Worker that can't reach the admin session and
 * can be terminated on timeout) remains the complete fix and a tracked
 * follow-up; this narrows the exposure meanwhile.
 */
export function RuleResultPreview({
  table: _table,
  regexPattern,
  extractLogic,
  exampleInput,
}: Props) {
  const [evaluated, setEvaluated] = useState<Evaluated | null>(null);

  // FE-3 (round-5): invalidate a shown result when the rule's inputs change in
  // place, so the "Result:" panel can never display a stale evaluation next to
  // updated regex/logic/example text.
  useEffect(() => {
    setEvaluated(null);
  }, [regexPattern, extractLogic, exampleInput]);

  if (!exampleInput) return null;

  if (!evaluated) {
    return (
      <p className="text-xs mt-1 flex items-start gap-1">
        <button
          type="button"
          onClick={() => setEvaluated(evaluate(regexPattern, extractLogic, exampleInput))}
          className="text-[var(--color-accent)] underline decoration-dotted hover:opacity-80"
        >
          Run preview
        </button>
      </p>
    );
  }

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
