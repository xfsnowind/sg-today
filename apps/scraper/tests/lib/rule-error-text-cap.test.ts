/**
 * #331: the text recorded when a learned rule fails must have a length cap.
 *
 * A rule controls that text. `recordRuleFailure` keeps the failure's message as
 * the rule's `error`, logs it, and the digest prints it in the summary line and
 * again in the details, in both the text and the HTML part. `"x".repeat(n)`
 * builds the string in well under the 50 ms vm timeout (a rope, no copy), so
 * the body pays nothing for it; the host pays when it concatenates it.
 *
 * - 8,000,000 characters: recorded and mailed in full, several copies.
 * - The longest string V8 allows (2^29 - 24): any concatenation throws
 *   `RangeError: Invalid string length`, first in `recordRuleFailure`'s
 *   `console.warn` (so `tryRules` throws out of its own catch), then in the
 *   digest, so `sendScrapeDigest` rejects and no digest is sent.
 * - The same text can come from the sandbox's own message: a returned object
 *   whose long property name holds an object is rejected with
 *   `extract_logic result field "<name>" is not a primitive`. So the cap
 *   belongs where the text is recorded, not only where a thrown value is
 *   turned into text.
 *
 * Every case runs in a child process with a heap cap and a hard timeout, so the
 * memory they use is bounded and cannot reach the test runner.
 */
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { describe, it, expect } from "vitest";
import { isRegexPatternSafe, isRuleBodySafe } from "@sg-today/rule-safety";

const SCRAPER_DIR = fileURLToPath(new URL("../..", import.meta.url));
const RULE_ENGINE = new URL("../../src/lib/rules/rule-engine.ts", import.meta.url).href;
const LEARNED_RULES = new URL("../../src/lib/rules/learned-rules.ts", import.meta.url).href;
const EMAIL = new URL("../../src/lib/digest/send.ts", import.meta.url).href;

/** A bound for the child, below the 20 s test timeout. No case loops; this only caps a runaway. */
const CHILD_TIMEOUT_MS = 15000;

/** `lib/store/supabase.js` for the child: every query answers `{ data: [], error: null }`. */
const SUPABASE_STUB = `export const supabase = { from() {
  const res = { data: [], error: null };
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
const PRELUDE = `
import { register } from "node:module";
import { writeSync } from "node:fs";
register(${JSON.stringify("data:text/javascript," + encodeURIComponent(RESOLVE_HOOK))});
const say = (o) => writeSync(1, JSON.stringify(o) + "\\n");
console.warn = () => {};
console.log = () => {};
const { tryRules } = await import(${JSON.stringify(RULE_ENGINE)});
const { drainRuleFailures } = await import(${JSON.stringify(LEARNED_RULES)});
const ruleOf = (body) => ({ id: "r1", source: "sistic", pattern_name: "huge-text",
  regex_pattern: ${JSON.stringify("Dec \\d{4}")}, extract_logic: body, priority: 5, is_active: true });
const TEXT = "Sat, 12 Dec 2026";
`;

interface ChildRun {
  signal: NodeJS.Signals | null;
  lines: Array<Record<string, unknown>>;
  stderr: string;
}

function runChild(script: string): ChildRun {
  const r = spawnSync(
    process.execPath,
    [
      "--max-old-space-size=2048",
      "--expose-gc",
      "--import",
      "tsx",
      "--input-type=module",
      "-e",
      PRELUDE + script,
    ],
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

const V8_MAX_STRING_LENGTH = 2 ** 29 - 24;
const throwOf = (n: number) => `throw "x".repeat(${n});`;
/**
 * No throw in the body: the sandbox's own check names the key in its host
 * Error. 100,000 characters is far past the cap and far inside the copy
 * script's 50 ms timeout. At 8,000,000 the copy ran past the timeout on a busy
 * CI runner, and the rule then failed with the fixed "could not be turned into
 * plain data" text instead.
 */
const HUGE_KEY_BODY = 'var k = "x".repeat(100000); var o = {}; o[k] = {}; return o;';

/** Run the rule once, then send a digest holding the drained failures through a recording fetch. */
const ruleThenDigestScript = (body: string) => `
const { sendScrapeDigest } = await import(${JSON.stringify(EMAIL)});
let tryRulesOut;
try { tryRulesOut = { returned: tryRules([ruleOf(${JSON.stringify(body)})], TEXT) }; }
catch (e) { tryRulesOut = { threw: String(e && e.message).slice(0, 80) }; }
const failures = drainRuleFailures();
const error = failures[0] ? failures[0].error : "";
say({ step: "tryRules", ...tryRulesOut, recorded: failures.length, errorLength: error.length,
  errorHead: error.slice(0, 40), errorTail: error.slice(-60), wellFormed: error.isWellFormed() });
const sent = [];
globalThis.fetch = async (_url, init) => { sent.push(init.body.length); return { ok: true }; };
process.env.RESEND_API_KEY = "re_test_key";
process.env.ADMIN_EMAIL = "admin@example.com";
let digestOut;
try {
  await sendScrapeDigest({ totalProcessed: 0, date: { autoResolved: [], needsReview: [], rulesSaved: 0 },
    category: { fixed: [], rulesSaved: 0 }, price: { fixed: [], rulesSaved: 0 }, ruleSaveFailures: [],
    health: { failedSources: [], zeroFoundSources: [], zeroStreaks: {}, occurrenceFallbackHits: 0, ruleFailures: failures } });
  digestOut = { sends: sent.length, bodyLength: sent[0] ?? null };
} catch (e) { digestOut = { rejected: String(e && e.message).slice(0, 80), sends: sent.length }; }
say({ step: "digest", ...digestOut });
`;

/** Far above any real error message, far below anything that strains memory or the mail. */
const MAX_ERROR_TEXT = 1000;
/** A digest with one short rule failure is a few kB; 8,000,000 characters uncut made it 32 MB. */
const MAX_DIGEST_BODY = 200_000;

/** The child's two lines: the rule's run and record, then the digest built from the record. */
function ruleThenDigest(body: string) {
  const r = runChild(ruleThenDigestScript(body));
  expect(r.signal, r.stderr).toBeNull();
  const [rule, digest] = r.lines;
  const seen = JSON.stringify(r.lines);
  return { rule, digest, seen };
}

describe("#331: the recorded text of a failed learned rule", () => {
  it("passes the static gate that guards persist (evidence: no gate stops it)", () => {
    expect(isRuleBodySafe(throwOf(8_000_000))).toBe(true);
    expect(isRuleBodySafe(throwOf(V8_MAX_STRING_LENGTH))).toBe(true);
    expect(isRuleBodySafe(HUGE_KEY_BODY)).toBe(true);
    expect(isRegexPatternSafe("Dec \\d{4}")).toBe(true);
  });

  it("an 8,000,000-character throw is recorded and mailed with its text cut, and says so", () => {
    const { rule, digest, seen } = ruleThenDigest(throwOf(8_000_000));
    expect(rule, seen).toMatchObject({ step: "tryRules", returned: null, recorded: 1 });
    expect(rule.errorLength as number, seen).toBeLessThanOrEqual(MAX_ERROR_TEXT);
    expect(rule.errorHead, seen).toBe("x".repeat(40));
    expect(rule.errorTail, seen).toMatch(/\[cut from 8000000 characters\]$/);
    expect(digest, seen).toMatchObject({ step: "digest", sends: 1 });
    expect(digest.bodyLength as number, seen).toBeLessThan(MAX_DIGEST_BODY);
  });

  it("a throw of the longest string V8 allows does not break tryRules or the digest", () => {
    const { rule, digest, seen } = ruleThenDigest(throwOf(V8_MAX_STRING_LENGTH));
    expect(rule, seen).toMatchObject({ step: "tryRules", returned: null, recorded: 1 });
    expect(rule.errorLength as number, seen).toBeLessThanOrEqual(MAX_ERROR_TEXT);
    expect(rule.errorTail, seen).toMatch(/\[cut from 536870888 characters\]$/);
    expect(digest, seen).toMatchObject({ step: "digest", sends: 1 });
    expect(digest.bodyLength as number, seen).toBeLessThan(MAX_DIGEST_BODY);
  });

  it("a 100,000-character property name in the sandbox's own message is cut too", () => {
    const { rule, digest, seen } = ruleThenDigest(HUGE_KEY_BODY);
    expect(rule, seen).toMatchObject({ step: "tryRules", returned: null, recorded: 1 });
    expect(rule.errorLength as number, seen).toBeLessThanOrEqual(MAX_ERROR_TEXT);
    expect(rule.errorHead, seen).toBe('extract_logic result field "xxxxxxxxxxxx');
    // #400: the sandbox quotes only the first 100 characters of a field name,
    // so the message reaches the host already short and the host cut is idle.
    expect(rule.errorTail, seen).toMatch(
      /x\.\.\." is not a primitive; only plain data is allowed$/,
    );
    expect(digest, seen).toMatchObject({ step: "digest", sends: 1 });
    expect(digest.bodyLength as number, seen).toBeLessThan(MAX_DIGEST_BODY);
  });

  it("a cut through a surrogate pair leaves no lone surrogate before the mark", () => {
    // 1,200 two-unit emoji: the cut point falls inside a pair unless it steps back.
    const { rule, seen } = ruleThenDigest('throw "\\u{1F600}".repeat(600);');
    expect(rule, seen).toMatchObject({ step: "tryRules", returned: null, recorded: 1 });
    expect(rule.errorLength as number, seen).toBeLessThanOrEqual(MAX_ERROR_TEXT);
    expect(rule.errorTail, seen).toMatch(/\u{1F600} … \[cut from 1200 characters\]$/u);
    expect(rule.wellFormed, seen).toBe(true);
  });

  it("the record of a cut text does not keep the whole thrown text in memory", () => {
    // A slice of a string can point into it, so a record holding only the
    // first 1,000 characters would still keep all 512 MB alive until the
    // digest is sent. Passes before the fix too: nothing flattened the rope.
    const r = runChild(`
const heap = () => { gc(); gc(); return process.memoryUsage().heapUsed; };
const before = heap();
try { tryRules([ruleOf(${JSON.stringify(throwOf(V8_MAX_STRING_LENGTH))})], TEXT); } catch {}
const failures = drainRuleFailures();
const keptMB = Math.round((heap() - before) / 2 ** 20);
say({ recorded: failures.length, keptMB });
`);
    expect(r.signal, r.stderr).toBeNull();
    expect(r.lines, r.stderr).toEqual([{ recorded: 1, keptMB: expect.any(Number) }]);
    expect(r.lines[0].keptMB as number).toBeLessThan(64);
  });
});
