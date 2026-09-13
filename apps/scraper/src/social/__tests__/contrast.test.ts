import { describe, it, expect } from "vitest";
import { relativeLuminance, contrastRatio, pickReadableFill } from "../contrast.js";

// ─────────────────────────────────────────────────────────────────────────────
// WHY THIS EXISTS. `derivePaletteFromImage` picks brand/surface/text colours
// from an event photo and carries no contrast guarantee. Renderers then paired
// `palette.surface` fills with `palette.text` / `palette.brand` text and shipped
// whatever came out.
//
// Measured on the 2026-09-13 weekly batch, after two rounds of independent
// visual audit had already passed the posts: three renderers wired to a
// contrast check corrected 37, 39 and 73 failing text-on-fill pairings — 149 in
// total. On one post EVERY ONE of the 17 derived palettes had a real failure,
// with ratios as low as 1.06:1, and a hero TITLE shipped at 1.58:1. The human
// audits between them had spotted 5.
//
// So the check belongs in code: it is pure arithmetic over two hex values, the
// same reason `maxFlatBand` lives in `image-lint.ts` rather than in a prompt.
// ─────────────────────────────────────────────────────────────────────────────
describe("relativeLuminance", () => {
  it("puts black at 0 and white at 1", () => {
    expect(relativeLuminance("#000000")).toBeCloseTo(0, 5);
    expect(relativeLuminance("#ffffff")).toBeCloseTo(1, 5);
  });

  it("accepts shorthand and un-prefixed hex", () => {
    expect(relativeLuminance("#fff")).toBeCloseTo(1, 5);
    expect(relativeLuminance("ffffff")).toBeCloseTo(1, 5);
  });

  // sRGB is gamma-encoded: mid-grey #808080 sits near 0.216, not 0.5.
  it("applies the sRGB transfer curve rather than treating channels as linear", () => {
    expect(relativeLuminance("#808080")).toBeCloseTo(0.2159, 3);
  });
});

describe("contrastRatio", () => {
  it("gives black on white the maximum 21:1", () => {
    expect(contrastRatio("#000000", "#ffffff")).toBeCloseTo(21, 1);
  });

  it("gives a colour against itself 1:1", () => {
    expect(contrastRatio("#3a7bd5", "#3a7bd5")).toBeCloseTo(1, 5);
  });

  it("is symmetric — argument order does not matter", () => {
    expect(contrastRatio("#123456", "#eeddcc")).toBeCloseTo(contrastRatio("#eeddcc", "#123456"), 5);
  });
});

describe("pickReadableFill", () => {
  const paper = "#f5f0e6";
  const ink = "#221f1a";

  it("keeps the preferred fill when it already clears the floor", () => {
    expect(pickReadableFill("#ffffff", "#221f1a", [paper, ink])).toBe("#ffffff");
  });

  // The exact defect this batch shipped six times: an accent a hair away from
  // the surface it sits on.
  it("replaces a fill that is nearly the same colour as its background", () => {
    const picked = pickReadableFill("#fffbe8", paper, [paper, ink]);
    expect(picked).toBe(ink);
    expect(contrastRatio(picked, paper)).toBeGreaterThanOrEqual(4.5);
  });

  it("picks the highest-contrast candidate when several clear the floor", () => {
    expect(pickReadableFill("#777777", "#ffffff", ["#666666", "#000000"])).toBe("#000000");
  });

  // Fails safe: with no candidate above the floor it still returns the best
  // available rather than throwing, so a renderer degrades instead of crashing.
  it("returns the best candidate even when none reaches the floor", () => {
    const picked = pickReadableFill("#808080", "#7f7f7f", ["#888888", "#777777"]);
    expect(["#888888", "#777777"]).toContain(picked);
  });

  // REGRESSION. A fill can clear the floor as a solid colour and still render
  // unreadable, because SVG `opacity` on the text node (or an ancestor `<g>`)
  // blends it toward the background. An audit found a *guarded* CTA tspan on 4
  // slides diluted to 3.40:1 by an inherited `opacity=".7"` the guard could not
  // see — the check passed and the pixels did not.
  it("accounts for an opacity that blends the fill toward its background", () => {
    const solid = contrastRatio("#221f1a", "#f5f0e6");
    expect(solid).toBeGreaterThan(7);
    const faded = contrastRatio("#221f1a", "#f5f0e6", 0.35);
    expect(faded).toBeLessThan(solid);
    expect(faded).toBeLessThan(4.5);
  });

  it("treats opacity 1 and an omitted opacity as identical", () => {
    expect(contrastRatio("#3a7bd5", "#ffffff", 1)).toBeCloseTo(
      contrastRatio("#3a7bd5", "#ffffff"),
      10,
    );
  });

  it("rejects a fill whose opacity drops it below the floor", () => {
    // Solid ink passes on paper; at 0.3 alpha it does not, so the guard must
    // swap it rather than trusting the nominal colour.
    const paper2 = "#f5f0e6";
    expect(pickReadableFill("#221f1a", paper2, ["#000000"], 4.5, 1)).toBe("#221f1a");
    expect(pickReadableFill("#221f1a", paper2, ["#000000"], 4.5, 0.3)).toBe("#000000");
  });

  // REGRESSION. Satisfying contrast by collapsing a distinction is not a fix.
  // Axis E.3 wants the `sgtoday.sg` token readable against its background AND
  // visibly distinct from the verb phrase beside it. An audit found 8 of 17
  // slides where the URL "passed" 7:1 only because the fallback had resolved it
  // to the exact same colour as the verb — contrast met, hierarchy destroyed.
  it("skips a candidate that collapses into a colour it must stay distinct from", () => {
    const bg = "#1b2f4b"; // navy card
    const verb = "#f5f0e6"; // verb phrase, near-paper
    // Paper clears 7:1 on navy, but it is the verb's own colour.
    const picked = pickReadableFill("#2a2a2a", bg, ["#f5f0e6", "#e8b53a"], 7, 1, [verb]);
    expect(picked).toBe("#e8b53a");
    expect(contrastRatio(picked, bg)).toBeGreaterThanOrEqual(7);
  });

  // REGRESSION (found in review by a renderer author, not by these tests).
  // The fast path returned `preferred` the moment it cleared `minRatio`,
  // without consulting `avoid` — so a preferred fill that was readable but
  // identical to its neighbour was handed back unchanged. Two slides shipped a
  // URL the same colour as its verb phrase for exactly this reason, and the
  // renderer had to work around the helper instead of relying on it.
  it("does not short-circuit on a readable preferred fill that collides with an avoided colour", () => {
    const bg = "#ffffff";
    const verb = "#221f1a";
    // #221f1a clears 4.5:1 on white easily, but it IS the verb's colour.
    const picked = pickReadableFill("#221f1a", bg, ["#7a4a00"], 4.5, 1, [verb]);
    expect(picked).not.toBe(verb);
    expect(picked).toBe("#7a4a00");
    expect(contrastRatio(picked, bg)).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(picked, verb)).toBeGreaterThanOrEqual(1.5);
  });

  it("keeps the preferred fill when it is both readable and already distinct", () => {
    expect(pickReadableFill("#7a4a00", "#ffffff", ["#000000"], 4.5, 1, ["#221f1a"])).toBe(
      "#7a4a00",
    );
  });

  it("still returns the best readable candidate when every option is a colour to avoid", () => {
    const bg = "#1b2f4b";
    const picked = pickReadableFill("#2a2a2a", bg, ["#f5f0e6"], 7, 1, ["#f5f0e6"]);
    expect(picked).toBe("#f5f0e6");
  });

  // REGRESSION. When nothing DISTINCT clears the caller's floor, the fail-safe
  // used to drop `avoid` entirely and return whatever was most readable — which
  // on five frames of one post meant a URL in the verb's exact ink. Both runs
  // measured 8.65 and 8.79 against the background: highly readable, and
  // indistinguishable from each other.
  //
  // A distinct fill that still clears the BODY floor beats a collision that
  // clears the caller's stricter floor: the reader can read both, and only one
  // of them preserves the hierarchy the floor exists to serve.
  it("prefers a distinct fill that clears the body floor over a readable collision", () => {
    const bg = "#ffffff";
    const verb = "#221f1a"; // ~15.9:1 on white
    // Ask for the CTA floor (7). The only distinct option clears 4.5 but not 7.
    const picked = pickReadableFill(verb, bg, ["#8a6a1f"], 7, 1, [verb]);
    expect(picked).toBe("#8a6a1f");
    expect(contrastRatio(picked, bg)).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(picked, verb)).toBeGreaterThanOrEqual(1.5);
  });

  // But legibility still wins over distinctness: a distinct option that cannot
  // even clear the body floor is not an improvement on a readable collision.
  it("keeps the readable collision when the only distinct option is illegible", () => {
    const bg = "#ffffff";
    const verb = "#221f1a";
    const picked = pickReadableFill(verb, bg, ["#f2f2f2"], 7, 1, [verb]);
    expect(picked).toBe(verb);
  });

  it("ignores an empty avoid list", () => {
    expect(pickReadableFill("#fffbe8", "#f5f0e6", ["#221f1a"], 4.5, 1, [])).toBe("#221f1a");
  });

  it("honours a caller-supplied minimum ratio", () => {
    // 3:1 is the large-text floor; a fill that clears 3 but not 4.5 is kept.
    const bg = "#ffffff";
    const mid = "#949494";
    expect(contrastRatio(mid, bg)).toBeLessThan(4.5);
    expect(contrastRatio(mid, bg)).toBeGreaterThan(3);
    expect(pickReadableFill(mid, bg, [ink], 3)).toBe(mid);
    expect(pickReadableFill(mid, bg, [ink], 4.5)).toBe(ink);
  });
});
