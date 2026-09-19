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

// ─────────────────────────────────────────────────────────────────────────────
// textWidth / fitFontSize with explicit typography options.
//
// `visualLen` measures by character CLASS only — CJK vs narrow vs Latin at a
// 0.55 em average. It cannot see two things a renderer routinely sets:
//
//   * `letter-spacing`, an SVG attribute worth `spacing × (chars − 1)` px. On a
//     20-character letter-spaced rail label that is over 100px the estimator
//     simply does not know about.
//   * weight and case. 0.55 em is a lowercase average; bold all-caps runs far
//     wider.
//
// Three renderers in the 2026-09-21 batch hit this independently: one measured
// "Latin-caps titles render ~35% wider than the shared estimate at large
// sizes", a second found "the naive estimate said it fit at 920px but the real
// glyphs clipped", and a third rendered a rotated rail where WORKSHOPS ran into
// STAY SAFE ONLINE with zero gap because the computed padding did not survive
// the rasterised bold, letter-spaced glyphs.
//
// The options are OPT-IN: with none passed the result is byte-identical to
// before, so existing callers are untouched.
// ─────────────────────────────────────────────────────────────────────────────

describe("textWidth typography options", () => {
  it("is unchanged when no options are passed", () => {
    expect(textWidth("WORKSHOPS", 40)).toBe(visualLen("WORKSHOPS") * 40);
    expect(textWidth("本周精选", 72)).toBe(visualLen("本周精选") * 72);
  });

  it("adds letter-spacing once per gap, not per character", () => {
    const text = "STAY SAFE ONLINE"; // 16 chars -> 15 gaps
    // Compare like with like: both on the options path, so only the spacing
    // differs. (Against the no-options path the glyph measure also changes,
    // because that path is not case-aware.)
    const base = textWidth(text, 30, { letterSpacing: 0 });
    const spaced = textWidth(text, 30, { letterSpacing: 6 });
    expect(spaced - base).toBeCloseTo(6 * ([...text].length - 1), 5);
  });

  it("measures case-aware glyphs wider than the legacy class estimate", () => {
    // The options path is deliberately more pessimistic on caps — that is the
    // whole point, and it is why the two paths are not comparable directly.
    expect(textWidth("WORKSHOPS", 40, {})).toBeGreaterThan(textWidth("WORKSHOPS", 40));
  });

  it("measures bold wider than regular", () => {
    const regular = textWidth("WORKSHOPS", 40, { weight: 400 });
    const bold = textWidth("WORKSHOPS", 40, { weight: 800 });
    expect(bold).toBeGreaterThan(regular);
    // Sanity: the bold penalty is a modest correction, not a doubling.
    expect(bold / regular).toBeLessThan(1.2);
  });

  it("measures all-caps Latin wider than the same string lowercased", () => {
    const caps = textWidth("WORKSHOPS", 40, { weight: 400 });
    const lower = textWidth("workshops", 40, { weight: 400 });
    expect(caps).toBeGreaterThan(lower);
  });

  it("would have caught the rail collision: spaced caps overflow a box the plain estimate cleared", () => {
    // The real case: a rotated rail label the renderer believed fit.
    const label = "WORKSHOPS";
    const box = textWidth(label, 34) + 8; // what the naive estimate "proved" fit
    const real = textWidth(label, 34, { letterSpacing: 6, weight: 800 });
    expect(real).toBeGreaterThan(box);
  });

  // CALIBRATION against a real rasteriser. The rednote/live-music renderer
  // measured its own titles with `@napi-rs/canvas`, using the same font string
  // sharp/librsvg actually renders with, and recorded a hard number:
  //
  //   "BOYNEXTDOOR" at 108px, bold serif ALL-CAPS  ->  932px measured
  //
  // The old class estimate returned 653px — 29.9% short, which is exactly how
  // that title came to clip 13px from the canvas edge. The options path returns
  // ~910px, 2.3% short: still conservative, but close enough that an 80px
  // margin survives it.
  //
  // This test pins the calibration to measured reality rather than to a guess.
  // If someone retunes UPPER_EM or the weight factor, it must stay within 10%
  // of the rasteriser — and must never again fall 30% short.
  it("lands within 10% of a real rasteriser on bold all-caps", () => {
    const MEASURED = 932; // px, @napi-rs/canvas, bold serif caps at 108px
    const estimate = textWidth("BOYNEXTDOOR", 108, { weight: 800 });
    expect(Math.abs(estimate - MEASURED) / MEASURED).toBeLessThan(0.1);
    // And it must be a large correction over the legacy path, not a rounding.
    expect(estimate).toBeGreaterThan(textWidth("BOYNEXTDOOR", 108) * 1.25);
  });

  it("fitFontSize honours letter-spacing by shrinking further", () => {
    const plain = fitFontSize("STAY SAFE ONLINE", 400, 80, 20);
    const spaced = fitFontSize("STAY SAFE ONLINE", 400, 80, 20, { letterSpacing: 6 });
    expect(spaced).toBeLessThan(plain);
    expect(spaced).toBeGreaterThanOrEqual(20);
  });
});
