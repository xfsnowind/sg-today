/**
 * `sumReasoning` keeps "no side reported reasoning" apart from a measured 0.
 * A measured 0 is the evidence that `thinking: {type: "disabled"}` took effect
 * (CLAUDE.md), so the field is absent only when neither side reported one.
 */
import { describe, expect, it } from "vitest";
import { sumReasoning } from "../../src/lib/deepseek/reasoning-usage.js";

describe("sumReasoning", () => {
  it("leaves the field absent when neither side reported reasoning", () => {
    const sum = sumReasoning(undefined, undefined);
    expect(sum).toEqual({});
    expect("reasoning" in sum).toBe(false);
  });

  it("keeps the side that reported when the other did not", () => {
    expect(sumReasoning(120, undefined)).toEqual({ reasoning: 120 });
    expect(sumReasoning(undefined, 45)).toEqual({ reasoning: 45 });
  });

  it("keeps a measured 0 as 0, not as absent", () => {
    expect(sumReasoning(0, undefined)).toEqual({ reasoning: 0 });
    expect(sumReasoning(undefined, 0)).toEqual({ reasoning: 0 });
    expect(sumReasoning(0, 0)).toEqual({ reasoning: 0 });
  });

  it("adds two reported counts", () => {
    expect(sumReasoning(120, 45)).toEqual({ reasoning: 165 });
  });
});
