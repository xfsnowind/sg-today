/**
 * Safety layer for DeepSeek-learned extract_logic bodies.
 *
 * `date_format_rules.extract_logic` and `price_patterns.extract_logic` hold
 * JavaScript function *bodies* that are executed on every scrape. These bodies
 * are authored by DeepSeek (see date-rule-learning.ts / price-auto-fix.ts), NOT by a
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
 * Options for running rule code. `displayErrors: false` (#276): by default node
 * reads a thrown object's `stack` to decorate it, on the host, after the
 * timeout has ended, so `throw { get stack() { while (true) {} } }` hung inside
 * `vm.runInContext` itself.
 */
const RULE_RUN: vm.RunningScriptOptions = { timeout: EXEC_TIMEOUT_MS, displayErrors: false };

/**
 * A fresh context for rule code, with no host globals, in which the body can
 * leave nothing behind for the host to run or report after the call.
 *
 * No promises: one left rejected ends the whole scrape with exit code 1, past
 * any try/catch (#418), and `timeout` bounds only the synchronous run, not a
 * callback on a promise (#329). The static gate bans the words `Promise`,
 * `async` and `await`, but built-ins make promises too, so those are deleted,
 * and no code can be compiled from a string, where the words can be hidden.
 * The context's own microtask queue is the second line: a callback due at once
 * runs inside `runInContext`, a later one waits in a queue nothing drains.
 *
 * Two more built-ins call rule code from a host task: `WebAssembly.instantiate`
 * runs an imported function as the module's start function, and a
 * `FinalizationRegistry` its callback after a collection.
 */
function ruleContext(): vm.Context {
  const context = vm.createContext(Object.create(null), {
    microtaskMode: "afterEvaluate",
    codeGeneration: { strings: false, wasm: false },
  });
  vm.runInContext(
    "delete globalThis.Promise; delete Array.fromAsync; delete globalThis.Atomics;" +
      "delete globalThis.AsyncDisposableStack;" +
      "delete globalThis.FinalizationRegistry; delete globalThis.WebAssembly;",
    context,
  );
  return context;
}

/**
 * Run `script` on `value` in a fresh context under the same timeout, and return
 * what it made if that is a string; null if it is not, or the script timed out
 * or threw.
 *
 * The host must not read a value rule code made (#276, #330). Even `instanceof`
 * or `typeof value.then` runs a Proxy's traps, and a property read runs a
 * getter, on the main thread with no timeout. A string is the one thing that
 * comes back. A FRESH context runs the script: the body may have replaced
 * `String` or `JSON`, or planted a setter, on its own global. Every script
 * starts with "use strict": a trap or getter the script calls would otherwise
 * get it as `arguments.callee.caller`, and through its prototype chain the
 * fresh context's `Object.prototype`.
 */
function stringFrom(value: unknown, script: string): string | null {
  const context = ruleContext();
  context.value = value;
  try {
    const out: unknown = vm.runInContext(script, context, RULE_RUN);
    return typeof out === "string" ? out : null;
  } catch {
    // Timed out, or the script threw. Whatever it threw stays untouched.
    return null;
  }
}

/** The recorded text of a thrown value whose own text could not be had safely. */
const UNDESCRIBABLE_THROW =
  "extract_logic threw a value that could not be turned into text within the sandbox timeout";

/** `String(thrown)` for a value the body threw (#276), or a fixed text. */
function describeThrown(thrown: unknown): string {
  return stringFrom(thrown, '"use strict"; String(value)') ?? UNDESCRIBABLE_THROW;
}

/** The recorded text of a returned value that could not be copied out safely. */
const UNREADABLE_RESULT =
  "extract_logic returned a value that could not be turned into plain data within the sandbox timeout";

/**
 * Characters of field names and string values a copied result may hold in all
 * (#400). A date rule's result is about 40 and a price rule's about 30, while
 * a body can return millions, which the copy would hand the host whole.
 */
export const MAX_RESULT_TEXT = 1000;

/**
 * Checks the value a body returned and writes it as JSON, `{"value":…}`, or
 * `{"rejected":"<why>"}`. Run by `stringFrom`, so every getter or Proxy trap it
 * reaches runs under the timeout, and the host parses the text into data of its
 * own (#330). An object is copied field by field from the descriptors the
 * checks read: own enumerable string-keyed fields only, each a primitive, into
 * an object with no prototype. So no getter on the prototype, no `toJSON` and
 * no second Proxy `get` runs, and the copy is exactly what was checked. A
 * returned function has no value.
 *
 * Round-4 M1: a real extractor never returns a promise, so a thenable is
 * rejected. Round-5/6 SEC-2: a real extractor returns plain data whose fields
 * are string|number|boolean|null, so an accessor property or a non-null
 * object or function field is rejected. Reading a descriptor never invokes a
 * getter, and own-ness avoids matching the inherited toString/valueOf every
 * plain object has. Symbol keys count, for a Symbol.toPrimitive accessor.
 *
 * #400: what is copied stops at MAX_RESULT_TEXT characters, so an oversized
 * value is rejected here and never reaches the host; a reason quotes at most
 * the first 100 characters of a field name.
 */
const TO_PLAIN_DATA = `"use strict"; (function (r) {
  var MAX = ${MAX_RESULT_TEXT};
  function reject(why) { return JSON.stringify({ rejected: why }); }
  function name(key) { var s = String(key); return s.length > 100 ? s.slice(0, 100) + "..." : s; }
  function tooLong(what) { return reject("extract_logic " + what + " over the " + MAX + "-character cap on a result"); }
  if (r != null && typeof r.then === "function") {
    return reject("extract_logic returned a thenable; async bodies are not allowed");
  }
  if (typeof r === "function") return "{}";
  if (r === null || typeof r !== "object") {
    if (typeof r === "string" && r.length > MAX) return tooLong("returned a string of " + r.length + " characters,");
    return JSON.stringify({ value: r });
  }
  var copy = Object.create(null);
  var left = MAX;
  var keys = Object.getOwnPropertyNames(r).concat(Object.getOwnPropertySymbols(r));
  for (var i = 0; i < keys.length; i++) {
    var d = Object.getOwnPropertyDescriptor(r, keys[i]);
    if (!d) continue;
    if (d.get || d.set) {
      return reject('extract_logic result has an accessor property "' + name(keys[i]) + '"; only plain data is allowed');
    }
    var v = d.value;
    if (v !== null && (typeof v === "object" || typeof v === "function")) {
      return reject('extract_logic result field "' + name(keys[i]) + '" is not a primitive; only plain data is allowed');
    }
    if (d.enumerable && typeof keys[i] === "string") {
      left -= keys[i].length + (typeof v === "string" ? v.length : 0);
      if (left < 0) return tooLong('result field "' + name(keys[i]) + '" takes it');
      copy[keys[i]] = v;
    }
  }
  return JSON.stringify({ value: copy });
})(value)`;

/**
 * Execute a learned extract_logic body `(function(text){<body>})(text)` inside
 * an isolated vm context. Returns a copy of the body's return value made of the
 * host's own plain data (JSON's: `undefined` fields dropped, NaN and Infinity
 * become null). Throws a host Error if the body throws, times out, or touches
 * an absent global, its message `String()` of what the body threw; and if the
 * value is rejected or cannot be copied in time. Callers already wrap this in
 * try/catch and skip on failure.
 */
export function runExtractSandboxed<T = unknown>(body: string, text: string): T {
  // Fresh context per call: no shared state, no host globals. The new V8 realm
  // provides intrinsics automatically; process/require/fetch it does not.
  const context = ruleContext();
  const wrapped = `${buildCallable(body)}(${JSON.stringify(text)})`;
  let result: unknown;
  try {
    result = vm.runInContext(wrapped, context, RULE_RUN);
  } catch (thrown) {
    throw new Error(describeThrown(thrown));
  }
  const json = stringFrom(result, TO_PLAIN_DATA);
  if (json === null) throw new Error(UNREADABLE_RESULT);
  const copied = JSON.parse(json) as { value?: T; rejected?: string };
  if (copied.rejected !== undefined) throw new Error(copied.rejected);
  return copied.value as T;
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
