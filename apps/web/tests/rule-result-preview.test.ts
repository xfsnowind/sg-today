import { describe, it, expect } from "vitest";
import { evaluate } from "@/app/admin/rule-result-preview";

// L1 (round-3): the admin preview compiled `new RegExp(regexPattern).test()`
// WITHOUT the shared isRegexPatternSafe gate — the only execute-side path that
// skipped it. Combined with the H2 ReDoS family, a crafted pattern could hang
// the admin browser tab. evaluate() must refuse an unsafe pattern up front.
describe("rule-result-preview evaluate() — L1 regex gate", async () => {
  it("refuses an unsafe (ReDoS) regex_pattern instead of compiling and running it", async () => {
    const r = await evaluate("(a{1,})+$", "return { start: '00:00' };", "aaaaaaaa!");
    expect(r.kind).toBe("error");
    expect(r.kind === "error" && r.message).toMatch(/unsafe regex/i);
  });

  it("still evaluates a safe regex + safe body normally", async () => {
    const r = await evaluate("\\d{2}:\\d{2}", "return { start: '10:30' };", "meet at 10:30");
    expect(r).toEqual({ kind: "result", value: { start: "10:30" } });
  });

  it("reports nomatch when a safe regex does not match the example", async () => {
    const r = await evaluate("\\d{2}:\\d{2}", "return { start: '10:30' };", "no time here");
    expect(r.kind).toBe("nomatch");
  });
});
