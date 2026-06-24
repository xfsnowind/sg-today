/**
 * POST /admin/api/rule-evaluate
 *
 * Runs a rule's `extract_logic` against its `example_input` and returns the
 * structured result, so the admin can see what each rule actually produces —
 * the cards only stored `example_input`, never the output.
 *
 * SECURITY: `extract_logic` is admin-authored code stored in the DB, NEVER
 * user input. The scraper's rule-engine / price-runner deliberately keep this
 * `new Function(...)` execution server-side only ("never in the browser").
 * This route preserves that invariant: evaluation happens here (server, edge
 * runtime) and the page renders only the resulting string — the browser never
 * executes rule code itself.
 *
 * Body: { table, regex_pattern?, extract_logic, example_input }
 *   table: date_format_rules → result { date, start, end, endDate }
 *          price_patterns    → result { min, max, currency, isFree? }
 * Returns: { result, matched?, error? }
 *   result  — the extract output, or null on no-match / empty input / throw
 *   matched — false when a regex_pattern was given and did NOT match the input
 *   error   — message string when extract_logic threw
 */

import { NextResponse } from "next/server";

export const runtime = "edge";

const EVALUABLE_TABLES = new Set(["date_format_rules", "price_patterns"]);

export async function POST(request: Request) {
  let body: {
    table?: string;
    regex_pattern?: string;
    extract_logic?: string;
    example_input?: string | null;
  };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "invalid JSON body" }, { status: 400 });
  }

  const { table, regex_pattern, extract_logic, example_input } = body;

  if (!table || !EVALUABLE_TABLES.has(table)) {
    return NextResponse.json({ error: "unknown table" }, { status: 400 });
  }

  // No example to evaluate against — nothing to show.
  if (!example_input) {
    return NextResponse.json({ result: null });
  }

  // If the rule carries a regex filter, report whether it even matches the
  // example. A non-matching regex means the rule would never fire on it.
  if (regex_pattern) {
    try {
      if (!new RegExp(regex_pattern, "i").test(example_input)) {
        return NextResponse.json({ result: null, matched: false });
      }
    } catch {
      return NextResponse.json({ result: null, error: "invalid regex_pattern" });
    }
  }

  if (!extract_logic) {
    return NextResponse.json({ result: null, error: "no extract_logic" });
  }

  try {
    // SECURITY: admin-authored, server-side only. See file header.
    const result = runExtractLogic(extract_logic, example_input);
    return NextResponse.json({ result: result ?? null, matched: true });
  } catch (e) {
    return NextResponse.json({
      result: null,
      error: e instanceof Error ? e.message : "extract_logic threw",
    });
  }
}

/**
 * Run a rule's extract_logic against `text`. The DB stores it in several
 * shapes (counted across production rows):
 *   - bare body:        `const m = ...; return {...};`        (45)
 *   - named fn decl:    `function parseX(text) { ... }`        (62)
 *   - anonymous fn def: `function(text) { ... }`              (205)
 *   - arrow fn:         `(text) => { ... }`                    (2)
 *
 * The naive `new Function("text", body)` only works for the bare-body shape:
 * the anonymous-function shape even throws "Function statements require a
 * function name" at parse time, and the named/arrow shapes parse but return
 * undefined (the declared function is never called). Detect a full function
 * definition and invoke it; otherwise treat the source as a function body.
 */
function runExtractLogic(logic: string, text: string): unknown {
  const trimmed = logic.trim();
  const isFunctionExpr =
    /^function\b/.test(trimmed) || // function foo(...) {…} or function(…) {…}
    /^\(?\s*(?:async\s+)?\([^)]*\)\s*=>/.test(trimmed) || // (a) => …  /  (a, b) => …
    /^[A-Za-z_$][\w$]*\s*=>/.test(trimmed); // x => …

  // Wrap a function definition in parens and invoke it; run a bare body
  // directly. Wrapping `function(text){…}` as `(function(text){…})` makes the
  // anonymous form a valid expression instead of an illegal statement.
  const fn = isFunctionExpr
    ? (new Function(`return (${trimmed});`)() as (t: string) => unknown)
    : (new Function("text", logic) as (t: string) => unknown);

  return fn(text);
}
