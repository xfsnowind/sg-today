import { describe, it, expect } from "vitest";
import { isRuleBodySafe, runExtractSandboxed } from "../../src/lib/rule-safety.js";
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
});
