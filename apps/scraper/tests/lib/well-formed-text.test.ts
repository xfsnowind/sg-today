import { describe, it, expect } from "vitest";
import { truncateWellFormed, toWellFormedText } from "../../src/lib/store/well-formed-text.js";

const LONE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/;

describe("truncateWellFormed", () => {
  it("behaves like slice when the cut lands on a boundary", () => {
    expect(truncateWellFormed("X".repeat(800), 500)).toBe("X".repeat(500));
    expect(truncateWellFormed("short", 500)).toBe("short");
  });

  /**
   * Meetup 317218999 ("UX for AI SDLC Masterclass", 2026-11-05): `.slice(0, 500)`
   * cut "🎯" in half and left a lone \ud83c. Postgres rejected the whole meetup
   * batch with "invalid input syntax for type json" two runs running.
   */
  it("never ends on half of a surrogate pair", () => {
    const text = "X".repeat(499) + "🎯 more";
    const out = truncateWellFormed(text, 500);
    expect(LONE.test(out)).toBe(false);
    expect(out).toBe("X".repeat(499));
  });
});

describe("toWellFormedText", () => {
  it("replaces lone surrogates with U+FFFD and leaves valid pairs alone", () => {
    expect(toWellFormedText("a\ud83cb")).toBe("a�b");
    expect(toWellFormedText("a\udfafb")).toBe("a\uFFFDb");
    expect(toWellFormedText("ok 🎯")).toBe("ok 🎯");
  });
});
