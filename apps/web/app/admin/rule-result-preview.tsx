"use client";

import { useState, useLayoutEffect, useRef } from "react";
import { isRegexPatternSafe } from "@sg-today/rule-safety";
import { runRuleInSandbox } from "@/lib/admin/rule-sandbox";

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
 * Turn a rule's extract_logic into a function body over `text`. The DB stores
 * it in several shapes (counts across production rows):
 *   - bare body:        `const m = ...; return {...};`        (45)
 *   - named fn decl:    `function parseX(text) { ... }`        (62)
 *   - anonymous fn def: `function(text) { ... }`              (205)
 *   - arrow fn:         `(text) => { ... }`                    (2)
 *
 * Only the bare-body shape works as a body as-is; the anonymous form even
 * throws "Function statements require a function name" at parse time. Detect a
 * full function definition and call it from the body instead.
 */
function toFunctionBody(logic: string): string {
  const trimmed = logic.trim();
  const isFunctionExpr =
    /^function\b/.test(trimmed) ||
    /^\(?\s*(?:async\s+)?\([^)]*\)\s*=>/.test(trimmed) ||
    /^[A-Za-z_$][\w$]*\s*=>/.test(trimmed);
  return isFunctionExpr ? `return (${trimmed})(text);` : logic;
}

export async function evaluate(
  regexPattern: string,
  extractLogic: string,
  exampleInput: string,
): Promise<Evaluated> {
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
  const run = await runRuleInSandbox(toFunctionBody(extractLogic), exampleInput);
  if (!run.ok) return { kind: "error", message: run.error };
  return run.value == null ? { kind: "nomatch" } : { kind: "result", value: run.value };
}

/**
 * Shows what a rule actually produces when run against its stored
 * `example_input`.
 *
 * SECURITY: `extract_logic` is SEMI-TRUSTED, not "admin-authored" — it is
 * learned by DeepSeek (auto-fix.ts / price-auto-fix.ts) or accepted via the
 * confirm route. `evaluate()` runs it through `runRuleInSandbox`: the shared
 * `isRuleBodySafe` gate, then an opaque-origin Worker that cannot reach the
 * admin session and is terminated on timeout (#74). Browser evaluation is used
 * because the deploy target (Cloudflare Pages, edge runtime) forbids
 * `new Function`/`eval` server-side ("Code generation from strings disallowed").
 *
 * M2 (round-4): execution is behind an EXPLICIT "Run preview" click, not an
 * auto-run on render, so opening the rules page runs no learned code.
 */
export function RuleResultPreview({
  table: _table,
  regexPattern,
  extractLogic,
  exampleInput,
}: Props) {
  const [evaluated, setEvaluated] = useState<Evaluated | null>(null);
  const latestRun = useRef(0);

  // FE-3 (round-5): invalidate a shown result when the rule's inputs change in
  // place, so the "Result:" panel can never display a stale evaluation next to
  // updated regex/logic/example text. Bumping the run id also drops a result
  // still on its way back from the sandbox. A layout effect, because a plain one
  // can run after a click on the button it has just shown, and drop that run.
  useLayoutEffect(() => {
    latestRun.current += 1;
    setEvaluated(null);
  }, [regexPattern, extractLogic, exampleInput]);

  async function runPreview(input: string) {
    const run = ++latestRun.current;
    const result = await evaluate(regexPattern, extractLogic, input);
    if (run === latestRun.current) setEvaluated(result);
  }

  if (!exampleInput) return null;

  if (!evaluated) {
    return (
      <p className="text-xs mt-1 flex items-start gap-1">
        <button
          type="button"
          onClick={() => runPreview(exampleInput)}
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
