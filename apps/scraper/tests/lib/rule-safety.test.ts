import { describe, it, expect } from "vitest";
import {
  isRuleBodySafe,
  runExtractSandboxed,
  safeRegexTest,
} from "../../src/lib/rules/rule-safety.js";
import { isRegexPatternSafe } from "@sg-today/rule-safety";

describe("isRuleBodySafe", () => {
  it("accepts a legitimate date-parser body (uses parseInt/match/String)", () => {
    const body = `const m = text.match(/(\\d{1,2}):(\\d{2})/); if(!m) return null;
      return { start: String(parseInt(m[1])).padStart(2,'0')+':'+m[2], end:null, date:'2026-01-01', endDate:null };`;
    expect(isRuleBodySafe(body)).toBe(true);
  });

  it("accepts a body that uses a for-loop (loops are allowed; timeout guards runaways)", () => {
    expect(isRuleBodySafe("let s=0; for (let i=0;i<3;i++) s+=i; return null;")).toBe(true);
  });

  it("rejects process / require / fetch / Function / constructor escape tokens", () => {
    expect(isRuleBodySafe("return process.env.SUPABASE_SERVICE_ROLE_KEY;")).toBe(false);
    expect(isRuleBodySafe("require('child_process'); return null;")).toBe(false);
    expect(isRuleBodySafe("fetch('https://evil'); return null;")).toBe(false);
    expect(isRuleBodySafe("return ({}).constructor.constructor('return 1')();")).toBe(false);
  });

  it("rejects the string-concat computed-member bypass of the token blacklist (H2)", () => {
    // `["con"+"structor"]` reassembles `constructor` so the \b word-boundary
    // list misses it; the bracket-string-access rule must catch it.
    expect(isRuleBodySafe(`return ({})["con"+"structor"]["con"+"structor"]("return 1")()`)).toBe(
      false,
    );
    expect(isRuleBodySafe(`return window["doc"+"ument"].cookie;`)).toBe(false);
    // Plain quoted-key access is also rejected (learned parsers don't need it).
    expect(isRuleBodySafe(`return obj["constructor"];`)).toBe(false);
  });

  it("rejects codepoint / decode reassembly primitives (round-3 H1 bypass)", () => {
    // String.fromCharCode reconstructs "constructor" at runtime, dodging the
    // \b token list AND the bracket-string rule (the bracket index is a
    // variable, not a quoted literal). node-confirmed to reach Function and
    // read host process.env under the browser preview's new Function.
    const payload =
      "var k=String.fromCharCode(99,111,110,115,116,114,117,99,116,111,114);" +
      'return ({})[k][k]("return 1")()';
    expect(isRuleBodySafe(payload)).toBe(false);
    expect(isRuleBodySafe("return String.fromCodePoint(97);")).toBe(false);
    expect(isRuleBodySafe("return atob('Y29uc3RydWN0b3I=');")).toBe(false);
    expect(isRuleBodySafe("return decodeURIComponent('%63');")).toBe(false);
    expect(isRuleBodySafe("return unescape('%63');")).toBe(false);
  });

  it("reads a name written with escapes as the name it is", () => {
    // JavaScript decodes a \u escape in an identifier, and \u and \x in a string.
    for (const name of ["\\u0063onstructor", "\\u{63}onstructor", "\\u{000063}onstructor"]) {
      expect(isRuleBodySafe(`return text.${name};`)).toBe(false);
    }
    expect(isRuleBodySafe("return \\u0070rocess;")).toBe(false);
    expect(isRuleBodySafe('var k = "\\x63onstructor"; return text[k];')).toBe(false);
  });

  it("still accepts escapes that spell a dash, a space or a quote", () => {
    expect(
      isRuleBodySafe("const m = text.match(/(\\d+)\\s*[\\u2013\\u2014-]\\s*(\\d+)/); return m[1];"),
    ).toBe(true);
    expect(isRuleBodySafe("return text.replace(/\\u{a0}/gu, ' ').split('\\x2d')[0];")).toBe(true);
    // Decoded, this class holds a quote in brackets, which is no member access.
    expect(isRuleBodySafe("return text.replace(/[\\u0022\\u201c]/g, '');")).toBe(true);
    // An escape for no character is a syntax error, not a crash in the gate.
    expect(isRuleBodySafe("return /\\u{ffffffff}/.test(text);")).toBe(true);
  });

  it("rejects async primitives that dodge the vm timeout (round-4 M1)", () => {
    // The vm timeout only bounds synchronous execution; a returned Promise whose
    // continuation loops runs on the host event loop with no timeout. Block the
    // async primitives a sync parser never needs.
    expect(isRuleBodySafe("return Promise.resolve().then(()=>{while(true){}});")).toBe(false);
    expect(isRuleBodySafe("return (async () => 1)();")).toBe(false);
    expect(isRuleBodySafe("await something(); return null;")).toBe(false);
  });

  it("still accepts numeric / identifier index access used by real parsers", () => {
    expect(isRuleBodySafe("const m = text.match(/x/); return m[1];")).toBe(true);
    expect(isRuleBodySafe("return arr[i + 1];")).toBe(true);
  });

  it("rejects non-strings and over-long bodies", () => {
    expect(isRuleBodySafe(null)).toBe(false);
    expect(isRuleBodySafe(123)).toBe(false);
    expect(isRuleBodySafe("x".repeat(5000))).toBe(false);
  });
});

describe("isRegexPatternSafe (M2)", () => {
  it("accepts ordinary format-detector patterns", () => {
    expect(isRegexPatternSafe("\\d{1,2}:\\d{2}\\s*(AM|PM)")).toBe(true);
    expect(isRegexPatternSafe("S\\$\\d+")).toBe(true);
    expect(isRegexPatternSafe(".*")).toBe(true);
  });

  it("rejects catastrophic-backtracking nested quantifiers", () => {
    expect(isRegexPatternSafe("(a+)+$")).toBe(false);
    expect(isRegexPatternSafe("(\\d+\\s*)+")).toBe(false);
    expect(isRegexPatternSafe("(a*)*")).toBe(false);
    expect(isRegexPatternSafe("(.*,)*$")).toBe(false);
    expect(isRegexPatternSafe("(a+){10}")).toBe(false); // counting repetition on group
  });

  it("rejects alternation-under-quantifier with overlapping branches (H1)", () => {
    expect(isRegexPatternSafe("(a|a)*$")).toBe(false);
    expect(isRegexPatternSafe("(\\d+|\\d+)*")).toBe(false);
    expect(isRegexPatternSafe("(a|ab)+c")).toBe(false);
  });

  it("rejects adjacent identical starred atoms (H1)", () => {
    expect(isRegexPatternSafe("a*a*a*b")).toBe(false);
    expect(isRegexPatternSafe(".*.*x")).toBe(false);
    expect(isRegexPatternSafe("\\d*\\d*")).toBe(false);
  });

  it("rejects open-ended brace-quantifier nested backtracking (round-3 H2 bypass)", () => {
    // The prior heuristic only looked for a literal [+*] inside the group, so an
    // open-ended brace quantifier {n,} as the inner repetition slipped through.
    // (a{1,})+ hung regex.test() >55s on a crafted input in the round-3 audit.
    expect(isRegexPatternSafe("(a{1,})+$")).toBe(false);
    expect(isRegexPatternSafe("(\\d{1,}){1,}")).toBe(false);
    expect(isRegexPatternSafe("([a-z]{2,})+")).toBe(false);
    expect(isRegexPatternSafe("(a{2,})*")).toBe(false);
  });

  it("rejects nested-group amplification the [^()] span missed (round-4 H2)", () => {
    // Rule 1's inner span couldn't cross a paren, so an extra group layer around
    // the inner quantifier bypassed it. All node-confirmed to hang .test().
    expect(isRegexPatternSafe("((a+))+")).toBe(false);
    expect(isRegexPatternSafe("(((a+)))+")).toBe(false);
    expect(isRegexPatternSafe("((\\d+))*")).toBe(false);
    expect(isRegexPatternSafe("(?:(a+))+")).toBe(false);
    expect(isRegexPatternSafe("(([a-z]+)*)+")).toBe(false);
  });

  it("rejects VARIABLE-WIDTH brace ranges under an outer quantifier (round-5 SEC-1)", () => {
    // A bounded RANGE {n,m} (n≠m) is NOT linear — the group can still match the
    // same input many ways, so `(\d{2,4})+` catastrophically backtracks. The
    // prior heuristic + a prior test wrongly blessed these as safe. Node-confirmed:
    // (\d{2,4})+$ on a 55-char digit run + "!" ran ~20s.
    expect(isRegexPatternSafe("(\\d{2,4})+")).toBe(false);
    expect(isRegexPatternSafe("(\\w{1,5})+")).toBe(false);
    expect(isRegexPatternSafe("(a{1,50})+")).toBe(false);
    expect(isRegexPatternSafe("(\\d{2,4})+ \\w+")).toBe(false);
    expect(isRegexPatternSafe("((\\d{2,4}))+")).toBe(false); // nested variant (rule 4)
  });

  it("does not false-positive on FIXED-width braces, bounded outer, or non-re-quantified groups", () => {
    // A fixed width {n} (no comma) IS linear; a range under a BOUNDED outer
    // quantifier has only finite blow-up; and a group carrying only an outer
    // quantifier (no variable inner repetition) does not amplify. Over-blocking
    // these would reject legitimate learned date/price rules.
    expect(isRegexPatternSafe("(\\d{4})+")).toBe(true); // fixed inner width
    expect(isRegexPatternSafe("(ab){1,3}")).toBe(true); // outer {1,3}, inner has no quantifier
    expect(isRegexPatternSafe("(\\d{2,4})")).toBe(true); // not re-quantified
    expect(isRegexPatternSafe("(\\d{1,2}/){2}")).toBe(true); // range under BOUNDED outer {2}
    expect(isRegexPatternSafe("(\\d{2,4}){3}")).toBe(true); // range under bounded outer {3}
  });

  it("does not over-block a range anchored by a mandatory separator before the close (round-6 SEC-2)", () => {
    // These are LINEAR: the mandatory separator/atom between the range and the
    // group close anchors each iteration, so there is no overlap. The round-5
    // rules 5/6 wrongly flagged them; refined to require the range brace
    // IMMEDIATELY before the close. Over-blocking would reject legit learned
    // multi-session date/time rules.
    expect(isRegexPatternSafe("(\\d{1,2}[:.]\\d{2})+")).toBe(true); // "9:30 14:00 18:45" list
    expect(isRegexPatternSafe("(\\w{2,3}\\s)+\\d{4}")).toBe(true);
  });

  it("does not false-positive on legitimate multi-atom patterns", () => {
    expect(isRegexPatternSafe("\\d{1,2}\\s+\\w+\\s+\\d{4}")).toBe(true);
    expect(isRegexPatternSafe("(Jan|Feb|Mar)\\s+\\d{4}")).toBe(true); // alternation, not quantified
    expect(isRegexPatternSafe("\\d{4}-\\d{2}-\\d{2}")).toBe(true);
    expect(isRegexPatternSafe("a*b*")).toBe(true); // different atoms, not ReDoS
  });

  it("rejects non-strings and over-long patterns", () => {
    expect(isRegexPatternSafe(null)).toBe(false);
    expect(isRegexPatternSafe(123)).toBe(false);
    expect(isRegexPatternSafe("a".repeat(500))).toBe(false);
  });
});

describe("runExtractSandboxed", () => {
  it("runs a legitimate body and returns its value", () => {
    const body = `return { start: '10:30', end: null, date: '2026-01-01', endDate: null };`;
    expect(runExtractSandboxed(body, "anything")).toEqual({
      start: "10:30",
      end: null,
      date: "2026-01-01",
      endDate: null,
    });
  });

  it("exposes ECMAScript intrinsics (parseInt/RegExp/String) to the body", () => {
    const body = `const m = text.match(/(\\d+):(\\d+)/);
      return { start: String(parseInt(m[1])).padStart(2,'0')+':'+m[2] };`;
    expect(runExtractSandboxed<{ start: string }>(body, "at 9:05").start).toBe("09:05");
  });

  it("does NOT expose process/fetch — a host-escape body throws (caught by caller)", () => {
    expect(() => runExtractSandboxed("return process.env.X;", "x")).toThrow();
    expect(() =>
      runExtractSandboxed("return typeof fetch === 'function' ? fetch() : 1;", "x"),
    ).not.toThrow(); // typeof of an absent global is 'undefined', not a throw
    // but actually calling an absent global throws:
    expect(() => runExtractSandboxed("return fetch('x');", "x")).toThrow();
  });

  it("interrupts an infinite loop via the wall-clock timeout", () => {
    expect(() => runExtractSandboxed("while(true){}", "x")).toThrow();
  });

  it("rejects a thenable return value (round-4 M1 async-timeout bypass)", () => {
    // A body constructing a promise via an intrinsic would return synchronously
    // and dodge the timeout; the thenable-return guard throws before the
    // continuation can reach the host event loop.
    expect(() => runExtractSandboxed("return { then: function(){ while(true){} } };", "x")).toThrow(
      /thenable|then\(\)/,
    );
  });

  it("rejects a result with an accessor property or coercion hook (round-5 SEC-2)", () => {
    // The vm timeout only bounds sync work INSIDE runInContext. A looping getter
    // / toJSON returns in ~1ms but hangs the host when it later reads result.date
    // / JSON.stringify(result). Reject accessors + serialization hooks up front
    // (the descriptor is read without invoking the getter).
    expect(() => runExtractSandboxed("return { get date(){ while(true){} } };", "x")).toThrow(
      /accessor/,
    );
    expect(() =>
      runExtractSandboxed(
        "return { date:'2026-01-01', toJSON: function(){ while(true){} } };",
        "x",
      ),
    ).toThrow(/primitive|toJSON/);
  });

  it("rejects a result whose field VALUE hides a looping coercion hook (round-6 SEC-2 escalation)", () => {
    // A shallow accessor check missed a NESTED looping Symbol.toPrimitive: the
    // top-level field is plain data but its object value hangs the host when a
    // downstream reader string-coerces it (formatSgtIso does `${result.date}`).
    // Reject non-primitive field values.
    expect(() =>
      runExtractSandboxed(
        "return { date: { [Symbol.toPrimitive](){ while(true){} } }, start:null, end:null, endDate:null };",
        "x",
      ),
    ).toThrow(/primitive/);
    expect(() =>
      runExtractSandboxed("return { date: { get v(){ while(true){} } } };", "x"),
    ).toThrow(/primitive/);
    expect(() => runExtractSandboxed("return { date: [1,2,3] };", "x")).toThrow(/primitive/);
  });

  it("still accepts a legitimate plain-data result (no false positive)", () => {
    expect(
      runExtractSandboxed(
        "return { start:'10:30', end:null, date:'2026-01-01', endDate:null };",
        "x",
      ),
    ).toEqual({ start: "10:30", end: null, date: "2026-01-01", endDate: null });
  });
});

describe("safeRegexTest (round-6 R6-H1 bounded execution)", () => {
  it("matches / does not match ordinary patterns", () => {
    expect(safeRegexTest("\\d{2}:\\d{2}", "meet at 10:30")).toBe(true);
    expect(safeRegexTest("\\d{2}:\\d{2}", "no time here")).toBe(false);
  });

  it("returns false (interrupted) for a catastrophic regex that slips the static gate", () => {
    // (\\d{2,4}(?:x)?)+ hides the range behind an inner group so isRegexPatternSafe
    // misses it (round-6 R6-H1) — but the vm timeout interrupts the .test() so it
    // returns false within the deadline instead of hanging the scraper.
    const t = Date.now();
    const result = safeRegexTest("(\\d{2,4}(?:x)?)+$", "1".repeat(60) + "!");
    expect(result).toBe(false);
    expect(Date.now() - t).toBeLessThan(2000); // interrupted, not a multi-second hang
  });

  it("returns false for an invalid pattern instead of throwing", () => {
    expect(safeRegexTest("(unclosed", "text")).toBe(false);
  });
});
