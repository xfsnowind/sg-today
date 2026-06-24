"use client";

import { useEffect, useState } from "react";

interface Props {
  table: "date_format_rules" | "price_patterns";
  regexPattern: string;
  extractLogic: string;
  exampleInput: string | null;
}

type State =
  | { kind: "loading" }
  | { kind: "result"; value: unknown }
  | { kind: "nomatch" }
  | { kind: "error"; message: string };

/**
 * Shows what a rule actually produces when run against its stored
 * `example_input`. Evaluation happens server-side (/admin/api/rule-evaluate) —
 * the browser never executes the rule's extract_logic, preserving the
 * scraper's "rule code runs server-side only" invariant.
 */
export function RuleResultPreview({ table, regexPattern, extractLogic, exampleInput }: Props) {
  const [state, setState] = useState<State>({ kind: "loading" });

  useEffect(() => {
    if (!exampleInput) return;
    let cancelled = false;
    fetch("/admin/api/rule-evaluate", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        table,
        regex_pattern: regexPattern,
        extract_logic: extractLogic,
        example_input: exampleInput,
      }),
    })
      .then((r) => r.json())
      .then((data: { result: unknown; matched?: boolean; error?: string }) => {
        if (cancelled) return;
        if (data.error) {
          setState({ kind: "error", message: data.error });
        } else if (data.matched === false) {
          setState({ kind: "nomatch" });
        } else if (data.result == null) {
          setState({ kind: "nomatch" });
        } else {
          setState({ kind: "result", value: data.result });
        }
      })
      .catch(() => {
        if (!cancelled) setState({ kind: "error", message: "evaluation failed" });
      });
    return () => {
      cancelled = true;
    };
  }, [table, regexPattern, extractLogic, exampleInput]);

  if (!exampleInput) return null;

  return (
    <p className="text-xs mt-1 flex items-start gap-1">
      <span className="text-[var(--color-text-muted)] shrink-0">Result:</span>
      {state.kind === "loading" && (
        <span className="text-[var(--color-text-muted)]">evaluating…</span>
      )}
      {state.kind === "nomatch" && (
        <span className="text-amber-700">rule does not match this example</span>
      )}
      {state.kind === "error" && (
        <span className="text-red-600 font-mono break-all">error: {state.message}</span>
      )}
      {state.kind === "result" && (
        <span className="text-green-700 font-mono break-all">{JSON.stringify(state.value)}</span>
      )}
    </p>
  );
}
