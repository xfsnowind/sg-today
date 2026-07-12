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
 *      that has the ECMAScript intrinsics (Date, RegExp, JSON, Math, parseInt,
 *      String, Number, …) a legitimate parser needs, but NONE of the Node
 *      globals a malicious/hallucinated body could abuse (process, require,
 *      fetch, Buffer, globalThis-with-host-refs). A wall-clock `timeout`
 *      interrupts runaway loops. Even a body that tries to break out of the
 *      wrapper stays confined to the sandbox realm.
 *   2. isRuleBodySafe() — a cheap static reject-list applied BEFORE a learned
 *      body is persisted, so obviously dangerous bodies never reach the DB.
 *      Loops are intentionally allowed (the sandbox timeout handles runaways);
 *      only host-escape tokens are rejected. It now lives in the shared
 *      @sg-today/rule-safety leaf package so the admin panel's edge route can
 *      apply the SAME gate before it writes a rule (H2) — re-exported here so
 *      existing scraper call sites keep working.
 */

import vm from "node:vm";

// Single source of truth for the static reject-list. Kept in a shared leaf
// package so both the scraper and the edge-runtime admin routes gate writes
// against identical rules.
export { isRuleBodySafe } from "@sg-today/rule-safety";

const EXEC_TIMEOUT_MS = 50;

/**
 * Execute a learned extract_logic body `(function(text){<body>})(text)` inside
 * an isolated vm context. Returns the body's return value (a plain data object
 * for our rules). Throws if the body throws, times out, or touches an absent
 * global — callers already wrap this in try/catch and skip on failure.
 */
export function runExtractSandboxed<T = unknown>(body: string, text: string): T {
  // Fresh context per call: no shared state, no host globals. Intrinsics
  // (Date/RegExp/JSON/Math/parseInt/String/Number/Array/Object) are provided
  // by the new V8 realm automatically; process/require/fetch are not.
  const context = vm.createContext(Object.create(null));
  const wrapped = `(function(text){${body}})(${JSON.stringify(text)})`;
  const result = vm.runInContext(wrapped, context, { timeout: EXEC_TIMEOUT_MS });
  // Round-4 M1: the `timeout` only bounds SYNCHRONOUS execution. A body that
  // returns a thenable (e.g. `return Promise.resolve().then(()=>{while(true){}})`)
  // returns synchronously — passing the timeout — but its continuation would
  // then run on the HOST microtask queue with no timeout and pin the process.
  // A real date/price extractor returns a plain data object, never a promise;
  // reject any thenable so it can never reach the caller's event loop.
  if (result != null && typeof (result as { then?: unknown }).then === "function") {
    throw new Error("extract_logic returned a thenable; async bodies are not allowed");
  }
  // Round-5 SEC-2: the timeout also does NOT cover work triggered when the HOST
  // later reads a property of the returned object. A body returning an object
  // with a looping getter (`return {get date(){while(true){}}}`) or a looping
  // `toJSON`/`valueOf` returns in ~1ms but hangs the process at the caller's
  // first `result.date` / `JSON.stringify(result)` — OUTSIDE the vm timeout.
  // A legitimate extractor returns a plain DATA object (start/end/date/min/max…),
  // so reject any accessor property (read WITHOUT invoking it via the descriptor)
  // and any object carrying a serialization/coercion function.
  if (result != null && typeof result === "object") {
    const obj = result as Record<string, unknown>;
    // OWN properties only — reading the descriptor never invokes a getter, and
    // checking own-ness avoids matching the inherited Object.prototype.toString
    // / valueOf that every plain object legitimately has.
    for (const key of Object.getOwnPropertyNames(obj)) {
      const d = Object.getOwnPropertyDescriptor(obj, key);
      if (!d) continue;
      if (d.get || d.set) {
        throw new Error(
          `extract_logic result has an accessor property "${key}"; only plain data is allowed`,
        );
      }
      if (
        (key === "toJSON" || key === "valueOf" || key === "toString" || key === "then") &&
        typeof d.value === "function"
      ) {
        throw new Error(`extract_logic result overrides ${key}(); only plain data is allowed`);
      }
    }
  }
  return result as T;
}
