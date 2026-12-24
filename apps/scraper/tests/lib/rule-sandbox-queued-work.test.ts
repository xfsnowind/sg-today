/**
 * #329: work a learned rule QUEUES must not run on the host after the sandbox
 * returns.
 *
 * The 50 ms vm timeout bounds only the body's synchronous run. A body can get a
 * promise without the word `Promise` (`Atomics.waitAsync(...).value`,
 * `Array.fromAsync`, `WebAssembly.compile`) and leave a `.then` behind, which
 * ran on the host's microtask queue with no bound. Two intrinsics run rule code
 * from a host TASK instead: `WebAssembly.instantiate` calls an imported function
 * as the module's start function, and a `FinalizationRegistry` calls its
 * cleanup callback after a collection. A `while (true) {}` in any of them pinned
 * the scrape until the job's 90-minute timeout, with no digest. Every body below
 * passes the static gate and returns a correct date.
 *
 * #418: a promise a rule left rejected ended the whole scrape with exit code 1,
 * past any try/catch. So rule code can no longer make a promise at all.
 *
 * Each case runs in a child process with a hard timeout that SIGKILLs only that
 * child, so a hang fails the test instead of the runner. The child prints one
 * line when the sandbox call ends and one from a host timer 200 ms later; a
 * pinned host never prints the second.
 */
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import { describe, it, expect, vi } from "vitest";
import { isRegexPatternSafe } from "@sg-today/rule-safety";
import { isRuleBodySafe, runExtractSandboxed } from "../../src/lib/rules/rule-safety.js";

const SCRAPER_DIR = fileURLToPath(new URL("../..", import.meta.url));
const RULE_SAFETY = new URL("../../src/lib/rules/rule-safety.ts", import.meta.url).href;

/** Far above the sandbox timeout and a child's start-up, far below the 20 s test timeout. */
const CHILD_TIMEOUT_MS = 8000;

const TEXT = "Sat, 12 Dec 2026";
const DATE_REGEX = "Dec \\d{4}";
const PARSE_DATE =
  'var m = text.match(/(\\d{2}) Dec (\\d{4})/); return m ? { date: m[2] + "-12-" + m[1], start: null, end: null, endDate: null } : null;';
const SAB = "new Int32Array(new SharedArrayBuffer(4))";
/** `(import "m" "f" (func)) (start 0)`: instantiating it calls `m.f`. */
const WASM_WITH_START =
  "new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0, 1, 4, 1, 96, 0, 0, 2, 7, 1, 1, 109, 1, 102, 0, 0, 8, 1, 0])";
const LOOP = "function () { while (true) {} }";

const QUEUED = [
  ["a waitAsync promise", `Atomics.waitAsync(${SAB}, 0, 0, 1).value.then(${LOOP}); ${PARSE_DATE}`],
  ["an Array.fromAsync promise", `Array.fromAsync([0]).then(${LOOP}); ${PARSE_DATE}`],
  [
    "a WebAssembly.compile promise",
    `WebAssembly.compile(new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0])).then(${LOOP}); ${PARSE_DATE}`,
  ],
  [
    "a WebAssembly start function",
    `WebAssembly.instantiate(${WASM_WITH_START}, { m: { f: ${LOOP} } }); ${PARSE_DATE}`,
  ],
  [
    // The waitAsync never settles, so its pending callback keeps the registry
    // alive past the call; the cleanup callback then runs after the next GC.
    "a FinalizationRegistry callback",
    `var reg = new FinalizationRegistry(${LOOP}); reg.register({}, 0); Atomics.waitAsync(${SAB}, 0, 0).value.then(function () { return reg; }); ${PARSE_DATE}`,
  ],
  [
    "a callback queued by a thrown value's toString",
    `throw { toString: function () { Array.fromAsync([0]).then(${LOOP}); return "bad"; } };`,
  ],
] as const;

const REJECTED = [
  ["Array.fromAsync(null)", `Array.fromAsync(null); ${PARSE_DATE}`],
  [
    "a .then callback that throws",
    `Array.fromAsync([0]).then(function () { throw new RangeError("bad date"); }); ${PARSE_DATE}`,
  ],
  [
    "a thrown value's toString",
    `throw { toString: function () { Array.fromAsync(null); return "bad"; } };`,
  ],
  [
    "an AsyncDisposableStack",
    `var s = new AsyncDisposableStack(); s.defer(function () { throw new Error("bad"); }); s.disposeAsync(); ${PARSE_DATE}`,
  ],
  [
    "an async function compiled from a string",
    `var k = "constr" + "uctor", o = []; o[k][k]("return (as" + "ync function () { throw 1; })()")(); ${PARSE_DATE}`,
  ],
] as const;

interface ChildRun {
  status: number | null;
  signal: NodeJS.Signals | null;
  lines: Array<Record<string, unknown>>;
  stderr: string;
}

/** runExtractSandboxed(body, TEXT) in a child, then wait for the child's next host timer. */
function runInChild(body: string): ChildRun {
  const script = `
import { writeSync } from "node:fs";
const { runExtractSandboxed } = await import(${JSON.stringify(RULE_SAFETY)});
const say = (o) => writeSync(1, JSON.stringify(o) + "\\n");
let ended;
try {
  ended = { step: "returned", out: runExtractSandboxed(${JSON.stringify(body)}, ${JSON.stringify(TEXT)}) };
} catch (e) {
  ended = { step: "threw", error: e.message };
}
say(ended);
gc(); // a FinalizationRegistry callback runs only after a collection
setTimeout(() => say({ step: "host free" }), 200);
`;
  const r = spawnSync(
    process.execPath,
    ["--expose-gc", "--import", "tsx", "--input-type=module", "-e", script],
    {
      cwd: SCRAPER_DIR,
      timeout: CHILD_TIMEOUT_MS,
      killSignal: "SIGKILL",
      encoding: "utf8",
      env: { ...process.env, NODE_NO_WARNINGS: "1" },
    },
  );
  const lines = (r.stdout ?? "")
    .split("\n")
    .filter((l) => l.trim() !== "")
    .map((l) => JSON.parse(l) as Record<string, unknown>);
  return { status: r.status, signal: r.signal, lines, stderr: r.stderr ?? "" };
}

describe("work a learned rule queues on the host (#329)", () => {
  it.each(QUEUED)("passes the static gates that guard persist: %s", (_, body) => {
    expect(isRuleBodySafe(body)).toBe(true);
    expect(isRegexPatternSafe(DATE_REGEX)).toBe(true);
  });

  it.each(QUEUED)("leaves the host free once the sandbox call ends: %s", (_, body) => {
    const r = runInChild(body);

    expect(r.lines[0]?.step, r.stderr).toMatch(/^(returned|threw)$/);
    expect(r.signal, JSON.stringify(r.lines)).toBeNull();
    expect(r.lines[1]).toEqual({ step: "host free" });
  });

  it("fails visibly when the body asks for a promise", () => {
    expect(() => runExtractSandboxed(`Array.fromAsync([0]).then(${LOOP});`, TEXT)).toThrow(
      "Array.fromAsync is not a function",
    );
  });
});

describe("a promise a learned rule leaves rejected (#418)", () => {
  it.each(REJECTED)("passes the static gate that guards persist: %s", (_, body) => {
    expect(isRuleBodySafe(body)).toBe(true);
  });

  it.each(REJECTED)("does not end the scrape process: %s", (_, body) => {
    const r = runInChild(body);

    expect({ status: r.status, last: r.lines.at(-1) }, r.stderr).toEqual({
      status: 0,
      last: { step: "host free" },
    });
  });

  // By name only: one a newer Node adds as `fetchAsync` fails this, one named
  // like `WebAssembly.compile` passes.
  it("leaves no built-in within reach whose name says it makes one", () => {
    const walk = `
      var seen = new Set(), found = [], queue = [["", this]];
      while (queue.length) {
        var next = queue.shift(), path = next[0], value = next[1];
        if (value === null || (typeof value !== "object" && typeof value !== "function")) continue;
        if (seen.has(value)) continue;
        seen.add(value);
        Reflect.ownKeys(value).forEach(function (key) {
          var d = Object.getOwnPropertyDescriptor(value, key), name = path + "." + String(key);
          if (typeof key === "string" && /async|promise|wait/i.test(key)) found.push(name);
          queue.push([name, d.value], [name, d.get], [name, d.set]);
        });
        queue.push([path + ".__proto", Object.getPrototypeOf(value)]);
      }
      return { walked: seen.size > 500, found: found.join(" ") };`;

    // The walk is longer than any rule. A busy CI machine did not get through it in
    // the 50 ms that a rule has (2026-12-24).
    const run = vm.runInContext;
    const slow = vi
      .spyOn(vm, "runInContext")
      .mockImplementation((code, context, options) =>
        run(code, context, typeof options === "object" ? { ...options, timeout: 5000 } : options),
      );
    try {
      expect(runExtractSandboxed(walk, TEXT)).toEqual({
        walked: true,
        // The two symbols' keys: they name a method and make nothing.
        found: ".Symbol.asyncIterator .Symbol.asyncDispose",
      });
    } finally {
      slow.mockRestore();
    }
  });
});
