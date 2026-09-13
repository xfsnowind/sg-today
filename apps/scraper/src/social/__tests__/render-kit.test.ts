import { describe, it, expect } from "vitest";
import {
  visualLen,
  textWidth,
  fitFontSize,
  HERO_TITLE_MIN_PX,
  HERO_TITLE_MIN_WEIGHT,
  schedulePxFor,
} from "../render-kit.js";

// ─────────────────────────────────────────────────────────────────────────────
// visualLen / textWidth — CJK glyphs are ~1em wide, Latin ~0.55em.
//
// Sizing a Latin string by the CJK maximum is what clipped "PICKS" to "PICK"
// off the right edge of a cover.
// ─────────────────────────────────────────────────────────────────────────────
describe("visualLen", () => {
  it("counts a CJK glyph as one full width unit", () => {
    expect(visualLen("周末活动")).toBeCloseTo(4, 5);
  });

  it("counts a Latin letter as a fraction of a CJK glyph", () => {
    expect(visualLen("PICKS")).toBeLessThan(4);
    expect(visualLen("PICKS")).toBeGreaterThan(2);
  });

  it("measures a mixed string as the sum of its parts", () => {
    expect(visualLen("周末 PICKS")).toBeCloseTo(visualLen("周末") + visualLen(" PICKS"), 5);
  });

  it("is zero for an empty string", () => {
    expect(visualLen("")).toBe(0);
  });
});

describe("textWidth", () => {
  it("scales linearly with font size", () => {
    expect(textWidth("周末活动", 100)).toBeCloseTo(4 * 100, 5);
    expect(textWidth("周末活动", 50)).toBeCloseTo(4 * 50, 5);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// fitFontSize — shrink to fit, never truncate.
//
// `.slice(0, 8)` on a price printed "$188 - $28" for "$188 - $288" and cut a
// venue mid-word. The same class came back as a pill width computed from
// `length * fontSize * 0.62`, which hid "9月15日" entirely. Fit the size to the
// measured width instead; the string always stays whole.
// ─────────────────────────────────────────────────────────────────────────────
describe("fitFontSize", () => {
  it("keeps the preferred size when the text already fits", () => {
    expect(fitFontSize("周末", 920, 72, 40)).toBe(72);
  });

  it("shrinks until the text fits the available width", () => {
    const px = fitFontSize("新加坡本周末十七件必做的事", 920, 96, 24);
    expect(px).toBeLessThan(96);
    expect(textWidth("新加坡本周末十七件必做的事", px)).toBeLessThanOrEqual(920);
  });

  it("never returns below the floor, even when the text cannot fit", () => {
    // The caller's remedy at the floor is to wrap or drop chrome — never to
    // truncate, and never to shrink past legibility.
    expect(fitFontSize("一".repeat(200), 100, 96, 40)).toBe(40);
  });

  it("sizes a Latin string larger than a CJK string of the same length", () => {
    expect(fitFontSize("PICKS", 300, 200, 20)).toBeGreaterThan(
      fitFontSize("周末精选", 300, 200, 20),
    );
  });

  it("returns the floor for a zero or negative width rather than NaN", () => {
    expect(fitFontSize("周末", 0, 72, 40)).toBe(40);
  });

  it("handles an empty string at the preferred size", () => {
    expect(fitFontSize("", 920, 72, 40)).toBe(72);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// Type-size floors — structural, not per-slide tuning.
// ─────────────────────────────────────────────────────────────────────────────
describe("type-size floors", () => {
  it("pins the CJK hero title floor for the 1080 production canvas", () => {
    expect(HERO_TITLE_MIN_PX).toBe(72);
    expect(HERO_TITLE_MIN_WEIGHT).toBe(800);
  });

  // The schedule must clear 40px absolute AND 60% of the title. A renderer
  // once computed exactly this and never used the result, shipping 26px while
  // the code read as compliant — so the value is returned, not described.
  it("derives the schedule size as the larger of 40px and 60% of the title", () => {
    expect(schedulePxFor(72)).toBe(44); // 0.62 * 72 = 44.6 -> 44, above 40
    expect(schedulePxFor(96)).toBe(59); // 0.62 * 96 = 59.52 -> 59, ratio 0.62
    expect(schedulePxFor(50)).toBe(40); // 0.62 * 50 = 31 -> clamped to 40
  });

  it("never returns under 40 for any title size", () => {
    for (const t of [20, 40, 60, 72, 90, 120]) {
      expect(schedulePxFor(t)).toBeGreaterThanOrEqual(40);
    }
  });

  it("keeps the ratio at or above 60% of the title wherever 40px allows", () => {
    for (const t of [72, 90, 120]) {
      expect(schedulePxFor(t) / t).toBeGreaterThanOrEqual(0.6);
    }
  });
});
