/**
 * #330: a value a learned rule RETURNS must not run rule code on the host.
 *
 * The 50 ms vm timeout bounds only the call. The value it returned was then
 * read on the host with no bound: `runExtractSandboxed`'s own checks read
 * `result.then`, which runs a `then` getter or a Proxy's `get` trap, and listed
 * its keys, which runs a Proxy's `ownKeys` trap. A getter on the prototype, or
 * on a returned function, passed those checks and ran when `tryRules` read
 * `result.date` or `runExtract` read `raw.min`. A `while (true) {}` in any of
 * them pinned the scrape until the job's 90-minute timeout, with no digest.
 * Every body below passes the static gate.
 *
 * Each case runs in a child process with a hard timeout that SIGKILLs only that
 * child, so a hang fails the test instead of the runner. A resolve hook swaps
 * `lib/store/supabase.js` for a stub that answers from `globalThis.__rows`: no
 * client, no network. The child prints one line when the call ends, with the
 * rule failures recorded for the digest; a pinned child prints nothing.
 */
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { describe, it, expect } from "vitest";
import { isRegexPatternSafe } from "@sg-today/rule-safety";
import { isRuleBodySafe, runExtractSandboxed } from "../../src/lib/rules/rule-safety.js";

const SCRAPER_DIR = fileURLToPath(new URL("../..", import.meta.url));
const RULE_ENGINE = new URL("../../src/lib/rules/rule-engine.ts", import.meta.url).href;
const LEARNED_RULES = new URL("../../src/lib/rules/learned-rules.ts", import.meta.url).href;
const PRICE_RUNNER = new URL("../../src/lib/price/price-runner.ts", import.meta.url).href;

/** Far above the sandbox timeout and a child's start-up, far below the 20 s test timeout. */
const CHILD_TIMEOUT_MS = 8000;

const SUPABASE_STUB = `export const supabase = { from(table) {
  const res = { data: (globalThis.__rows && globalThis.__rows[table]) || [], error: null };
  const chain = new Proxy(function () {}, { get(t, p) {
    if (p === "then") return (ok, ko) => Promise.resolve(res).then(ok, ko);
    return () => chain;
  } });
  return chain;
} };`;
const RESOLVE_HOOK = `export async function resolve(s, c, next) {
  if (s.endsWith("/supabase.js")) return { url: ${JSON.stringify("data:text/javascript," + encodeURIComponent(SUPABASE_STUB))}, shortCircuit: true };
  return next(s, c);
}`;

const LOOP = "while (true) {}";
const TEXT = "Sat, 12 Dec 2026";
const DATE_REGEX = "Dec \\d{4}";
const PRICE_TEXT = "Tickets $25";
const PRICE_REGEX = "\\$\\d+";
/** What `runExtractSandboxed` records when the value cannot be copied out in time. */
const UNREADABLE =
  "extract_logic returned a value that could not be turned into plain data within the sandbox timeout";

const DATE_CASES = [
  ["a then getter", `return { get then() { ${LOOP} } };`, [UNREADABLE]],
  [
    "a Proxy whose get trap loops",
    `return new Proxy({}, { get: function () { ${LOOP} } });`,
    [UNREADABLE],
  ],
  [
    "a Proxy whose ownKeys trap loops",
    `return new Proxy({}, { ownKeys: function () { ${LOOP} return []; } });`,
    [UNREADABLE],
  ],
  // Own properties only are copied, so the getter never runs: no date, no failure.
  [
    "a date getter on the prototype",
    `return Object.create({ get date() { ${LOOP} return "2026-12-12"; } });`,
    [],
  ],
  [
    "a function with a date getter",
    `return Object.defineProperty(function () {}, "date", { get: function () { ${LOOP} } });`,
    [],
  ],
] as const;
const PRICE_BODY = `return Object.create({ get min() { ${LOOP} return 1; } });`;

interface ChildRun {
  signal: NodeJS.Signals | null;
  lines: Array<Record<string, unknown>>;
  stderr: string;
}

/** Run `script` in a child whose `say` prints one JSON line and whose `lib/store/supabase.js` is the stub. */
function runInChild(script: string): ChildRun {
  const prelude = `
import { register } from "node:module";
import { writeSync } from "node:fs";
register(${JSON.stringify("data:text/javascript," + encodeURIComponent(RESOLVE_HOOK))});
const say = (o) => writeSync(1, JSON.stringify(o) + "\\n");
console.warn = () => {};
`;
  const r = spawnSync(
    process.execPath,
    ["--import", "tsx", "--input-type=module", "-e", prelude + script],
    {
      cwd: SCRAPER_DIR,
      timeout: CHILD_TIMEOUT_MS,
      killSignal: "SIGKILL",
      encoding: "utf8",
      env: { ...process.env, DEEPSEEK_API_KEY: "", NODE_NO_WARNINGS: "1" },
    },
  );
  const lines = (r.stdout ?? "")
    .split("\n")
    .filter((l) => l.trim() !== "")
    .map((l) => JSON.parse(l) as Record<string, unknown>);
  return { signal: r.signal, lines, stderr: r.stderr ?? "" };
}

/** `tryRules([rule], TEXT)` for one date rule with this body. */
function tryDateRule(body: string): ChildRun {
  const rule = {
    id: "r1",
    source: "sistic",
    pattern_name: "returned-value",
    regex_pattern: DATE_REGEX,
    extract_logic: body,
    priority: 5,
    is_active: true,
  };
  return runInChild(`
const { tryRules } = await import(${JSON.stringify(RULE_ENGINE)});
const { drainRuleFailures } = await import(${JSON.stringify(LEARNED_RULES)});
const out = tryRules([${JSON.stringify(rule)}], ${JSON.stringify(TEXT)});
say({ out, failures: drainRuleFailures().map((f) => f.error) });
`);
}

/** `tryPricePatterns("visitsg", PRICE_TEXT)` with one stored price rule with this body. */
function tryPriceRule(body: string): ChildRun {
  const row = {
    id: "p1",
    source: "visitsg",
    pattern_name: "returned-value",
    regex_pattern: PRICE_REGEX,
    extract_logic: body,
    priority: 5,
    is_active: true,
  };
  return runInChild(`
globalThis.__rows = { price_patterns: [${JSON.stringify(row)}] };
const { tryPricePatterns } = await import(${JSON.stringify(PRICE_RUNNER)});
const { drainRuleFailures } = await import(${JSON.stringify(LEARNED_RULES)});
const out = await tryPricePatterns("visitsg", ${JSON.stringify(PRICE_TEXT)});
say({ out, failures: drainRuleFailures().map((f) => f.error) });
`);
}

describe("a value a learned rule returns (#330)", () => {
  it("passes the static gates that guard persist", () => {
    for (const body of [...DATE_CASES.map(([, b]) => b), PRICE_BODY]) {
      expect(isRuleBodySafe(body), body).toBe(true);
    }
    expect(isRegexPatternSafe(DATE_REGEX)).toBe(true);
    expect(isRegexPatternSafe(PRICE_REGEX)).toBe(true);
  });

  it.each(DATE_CASES)("date rule returning %s: tryRules returns", (_, body, failures) => {
    const r = tryDateRule(body);

    expect(r.signal, r.stderr).toBeNull();
    expect(r.lines).toEqual([{ out: null, failures }]);
  });

  it("price rule returning a min getter on the prototype: tryPricePatterns resolves", () => {
    const r = tryPriceRule(PRICE_BODY);

    expect(r.signal, r.stderr).toBeNull();
    expect(r.lines).toEqual([{ out: null, failures: [] }]);
  });

  it("still returns what a plain date rule and a plain price rule extract", () => {
    const date = tryDateRule(
      'var m = text.match(/(\\d{2}) Dec (\\d{4})/); return { date: m[2] + "-12-" + m[1], start: null, end: null, endDate: null };',
    );
    const price = tryPriceRule(
      "var n = Number(text.match(/\\$(\\d+)/)[1]); return { min: n, max: n };",
    );

    expect(date.lines, date.stderr).toEqual([
      { out: { date: "2026-12-12", start: null, end: null, endDate: null }, failures: [] },
    ]);
    expect(price.lines, price.stderr).toEqual([
      { out: { min: 25, max: 25, currency: "SGD" }, failures: [] },
    ]);
  });
});

/**
 * The copy script must be out of the rule's reach, and the copy must be only
 * what the checks saw. Nothing here can hang, so it runs in process.
 */
describe("copying a returned value out of the sandbox (#330 review)", () => {
  // A sloppy-mode copy script is `arguments.callee.caller` of a trap it calls,
  // and its prototype chain leads to the copy context's Object.prototype.
  const CALLER_TRAP = (guard: string) =>
    `var done = false; return new Proxy({ x: 1 }, { get: function (t, k) {
      if (!done) { done = true; var f = arguments.callee.caller; ${guard}
        Object.getPrototypeOf(Object.getPrototypeOf(f)).toJSON = function () { return null; }; }
      return t[k]; } });`;

  it("a Proxy trap cannot reach the copy script through arguments.callee.caller", () => {
    const unguarded = CALLER_TRAP("");
    const guarded = CALLER_TRAP("if (!f) return t[k];");
    expect(isRuleBodySafe(unguarded)).toBe(true);
    expect(isRuleBodySafe(guarded)).toBe(true);

    expect(() => runExtractSandboxed(unguarded, TEXT)).toThrow(new Error(UNREADABLE));
    expect(runExtractSandboxed(guarded, TEXT)).toEqual({ x: 1 });
  });

  it("only primitive fields come back, whatever toJSON or a get trap says", () => {
    const bodies = {
      inheritedToJSON:
        "return Object.create({ toJSON: function () { return { date: { a: [1, 2] }, start: [3] }; } });",
      functionToJSON:
        "var f = function () {}; Object.getPrototypeOf(f).toJSON = function () { return { date: { a: 1 } }; }; return f;",
      getTrapDisagrees:
        'return new Proxy({ date: "2026-12-12" }, { get: function (t, k) { return k === "date" ? { a: [1] } : t[k]; } });',
    };
    for (const body of Object.values(bodies)) expect(isRuleBodySafe(body), body).toBe(true);

    expect(runExtractSandboxed(bodies.inheritedToJSON, TEXT)).toEqual({});
    expect(runExtractSandboxed(bodies.functionToJSON, TEXT)).toBeUndefined();
    expect(runExtractSandboxed(bodies.getTrapDisagrees, TEXT)).toEqual({ date: "2026-12-12" });
  });
});
