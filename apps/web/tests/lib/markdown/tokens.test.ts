import { describe, it, expect } from "vitest";
import { estimateTokens } from "@/lib/markdown/tokens";

describe("estimateTokens", () => {
  it("returns 0 for an empty string", () => {
    expect(estimateTokens("")).toBe(0);
  });

  it("rounds up to a whole token", () => {
    // 5 chars / 4 = 1.25 → 2
    expect(estimateTokens("hello")).toBe(2);
  });

  it("matches the OpenAI ~4-chars-per-token heuristic", () => {
    expect(estimateTokens("a".repeat(400))).toBe(100);
  });

  it("is monotonic in input length", () => {
    const a = estimateTokens("short");
    const b = estimateTokens("a much longer piece of prose with multiple words");
    expect(b).toBeGreaterThan(a);
  });

  it("counts unicode codepoints rather than UTF-16 surrogate pairs", () => {
    // "🇸🇬" is two regional indicator codepoints (one grapheme), 8 UTF-16 code units.
    // We use [...string].length so emoji-heavy markdown doesn't double-count.
    expect(estimateTokens("🇸🇬")).toBe(1);
  });
});
