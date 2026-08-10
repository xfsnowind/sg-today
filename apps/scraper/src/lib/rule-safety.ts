/**
 * Safety layer for DeepSeek-learned extract_logic bodies.
 *
 * `date_format_rules.extract_logic` and `price_patterns.extract_logic` hold
 * JavaScript function *bodies* that are executed on every scrape. These bodies
 * are authored by DeepSeek (see auto-fix.ts / price-auto-fix.ts), NOT by a
 * human — so they must be treated as semi-trusted, not "admin-authored".
 *
 * Two defenses live here:
 *   1. runExtractSandboxed() — executes the body in a fresh `node:vm` context
 *      with the ECMAScript intrinsics a legitimate parser needs but NONE of the
 *      Node globals a malicious/hallucinated body could abuse (process,
 *      require, fetch, Buffer, host-ref globalThis). A wall-clock `timeout`
 *      interrupts runaway loops, and a break-out attempt stays confined to the
 *      sandbox realm.
 *   2. isRuleBodySafe() — cheap static reject-list applied BEFORE persisting a
 *      learned body. Loops are intentionally allowed (the sandbox timeout
 *      handles runaways); only host-escape tokens are rejected. Lives in the
 *      shared @sg-today/rule-safety leaf package so the admin panel's edge
 *      route applies the SAME gate (H2); re-exported here for scraper callers.
 */

import vm from "node:vm";

export { isRuleBodySafe } from "@sg-today/rule-safety";

const EXEC_TIMEOUT_MS = 50;

/**
 * Does this body already spell out a complete function/arrow EXPRESSION, rather
 * than the statement list the wrapper assumes?
 *
 * Anchored at the start so a body that merely *mentions* a function
 * (`const f = function(n){...}; return ...`) stays a statement list.
 */
const FUNCTION_EXPRESSION_START =
  /^(?:function\s*\*?\s*(?:[A-Za-z_$][\w$]*)?\s*\(|async\s+function\b|\(\s*[^)]*\)\s*=>|[A-Za-z_$][\w$]*\s*=>)/;

/**
 * Wrap `body` so the result is an expression that evaluates to a callable taking
 * `text`.
 *
 * Why this is not simply `(function(text){BODY})`: DeepSeek stores a COMPLETE
 * function expression far more often than a statement list, and embedding one as
 * a statement makes it an anonymous function DECLARATION — `SyntaxError: Function
 * statements require a function name`. An arrow body is quieter and worse: it
 * parses, evaluates to a function value, and is thrown away, so the call returns
 * `undefined`. Measured across the 244 active production rules on 2026-08-10:
 * 205 threw, 2 returned undefined, and only 37 bare-statement bodies worked — 0
 * of 244 could parse their own `example_input`.
 *
 * A named function expression is normalised to anonymous so `function f(t){...}`
 * cannot leak `f` into the surrounding expression position.
 */
function buildCallable(body: string): string {
  const trimmed = body.trim();
  if (!FUNCTION_EXPRESSION_START.test(trimmed)) {
    // Statement list — the original contract.
    return `(function(text){${body}})`;
  }
  const anonymised = trimmed.replace(/^function(\s*\*?\s*)[A-Za-z_$][\w$]*\s*\(/, "function$1(");
  return `(${anonymised})`;
}

/**
 * Execute a learned extract_logic body `(function(text){<body>})(text)` inside
 * an isolated vm context. Returns the body's return value (a plain data object
 * for our rules). Throws if the body throws, times out, or touches an absent
 * global — callers already wrap this in try/catch and skip on failure.
 */
export function runExtractSandboxed<T = unknown>(body: string, text: string): T {
  // Fresh context per call: no shared state, no host globals. The new V8 realm
  // provides intrinsics automatically; process/require/fetch it does not.
  const context = vm.createContext(Object.create(null));
  const wrapped = `${buildCallable(body)}(${JSON.stringify(text)})`;
  const result = vm.runInContext(wrapped, context, { timeout: EXEC_TIMEOUT_MS });
  // Round-4 M1: `timeout` only bounds SYNCHRONOUS execution. A body returning a
  // thenable (`Promise.resolve().then(()=>{while(true){}})`) passes the timeout
  // but its continuation runs unbounded on the HOST microtask queue and pins the
  // process. A real extractor never returns a promise — reject any thenable.
  if (result != null && typeof (result as { then?: unknown }).then === "function") {
    throw new Error("extract_logic returned a thenable; async bodies are not allowed");
  }
  // Round-5 SEC-2: the timeout also misses work triggered when the HOST later
  // reads a property. `{get date(){while(true){}}}` (or a looping
  // toJSON/valueOf) returns in ~1ms but hangs at the caller's first
  // `result.date` / `JSON.stringify(result)` — OUTSIDE the vm timeout. A
  // legitimate extractor returns plain DATA (start/end/date/min/max…), so reject
  // accessors and any serialization/coercion function.
  if (result != null && typeof result === "object") {
    const obj = result as Record<string | symbol, unknown>;
    // OWN properties only — reading a descriptor never invokes a getter, and
    // own-ness avoids matching the inherited Object.prototype.toString/valueOf
    // every plain object legitimately has. Symbol keys included because
    // getOwnPropertyNames misses a Symbol.toPrimitive/Symbol.iterator accessor.
    const keys = [...Object.getOwnPropertyNames(obj), ...Object.getOwnPropertySymbols(obj)];
    for (const key of keys) {
      const d = Object.getOwnPropertyDescriptor(obj, key);
      if (!d) continue;
      if (d.get || d.set) {
        throw new Error(
          `extract_logic result has an accessor property "${String(key)}"; only plain data is allowed`,
        );
      }
      // Round-6 SEC-2: a shallow accessor check missed NESTED looping hooks —
      // `{date:{[Symbol.toPrimitive](){while(1){}}}}` has a plain `date` prop
      // whose VALUE hangs the host when a downstream reader string-coerces it
      // (formatSgtIso does `${result.date}`). A real extractor returns only
      // string|number|boolean|null values, so reject any non-null
      // object/function value (also covers an own toJSON/valueOf/then).
      const v = d.value;
      if (v !== null && (typeof v === "object" || typeof v === "function")) {
        throw new Error(
          `extract_logic result field "${String(key)}" is not a primitive; only plain data is allowed`,
        );
      }
    }
  }
  return result as T;
}

/**
 * Test a learned `regex_pattern` against untrusted scraped text with a hard
 * wall-clock bound (round-6 R6-H1). `isRegexPatternSafe` is a static pre-filter
 * whose heuristics cannot be complete against every catastrophic-backtracking
 * shape (rounds 3–6 each found a new bypass). Running `.test()` inside a
 * `node:vm` timeout makes that completeness non-load-bearing: V8 interrupts a
 * runaway regex, so a pattern slipping the static gate can no longer pin the
 * scraper's main thread — it returns `false` (no-match → skip the rule).
 * Pattern/text are context bindings, not string-interpolated, so there is no
 * injection surface. Returns false on timeout OR invalid pattern.
 */
export function safeRegexTest(pattern: string, text: string, flags = "i"): boolean {
  const context = vm.createContext(Object.create(null)) as Record<string, unknown>;
  context.__pattern = pattern;
  context.__text = text;
  context.__flags = flags;
  try {
    return (
      vm.runInContext("new RegExp(__pattern, __flags).test(__text)", context, {
        timeout: EXEC_TIMEOUT_MS,
      }) === true
    );
  } catch {
    // Timeout (catastrophic backtracking interrupted) or invalid pattern —
    // treat as no-match so the caller skips the rule rather than hanging.
    return false;
  }
}
