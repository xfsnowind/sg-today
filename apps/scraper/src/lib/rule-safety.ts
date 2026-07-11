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
  return vm.runInContext(wrapped, context, { timeout: EXEC_TIMEOUT_MS }) as T;
}
