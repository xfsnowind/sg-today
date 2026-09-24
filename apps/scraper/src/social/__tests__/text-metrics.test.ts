import { describe, it, expect } from "vitest";
import { createCanvas } from "@napi-rs/canvas";
import { measureTextExact, fitFontSizeExact, calibrateFamily } from "../text-metrics.js";
import { visualLen } from "../render-kit.js";
import { rasterInkWidth, familyResolvesInRaster } from "../glyph-raster.js";

const LATIN = "Georgia, serif";
const CJK_FAMILY = "'PingFang SC', sans-serif";

// Probed once, at module scope, so an unavailable font shows up as a SKIPPED
// suite in the reporter. An early `return` inside each test would let the
// load-bearing calibration assertions pass while asserting nothing — which is
// exactly how a measurement test stops being a measurement test.
const FONTS_AVAILABLE = await familyResolvesInRaster(LATIN);

// Calibrate the Latin stack the cases below measure in, at every weight they
// use. Measuring Latin without this THROWS by design — the alternative was a
// silent per-stack error of up to 13%, so the cost of one await per stack is
// the cheap half of that trade.
//
// UNCONDITIONAL, unlike the suites below. Calibration needs a face, not THE
// face: the stack ends in a generic keyword, so off macOS it calibrates
// whatever `serif` resolves to, and every assertion in the always-on suites
// compares against canvas's own measurement of that same face or against
// arithmetic. Gating this on `FONTS_AVAILABLE` is what broke CI — Georgia is
// absent there, so the loop was skipped and six tests that only ever needed
// *a* calibration threw "no Latin calibration" instead of running.
let LATIN_CALIBRATED = true;
for (const weight of [400, 700, 800, 900]) {
  try {
    await calibrateFamily(LATIN, { weight, scripts: ["latin"] });
  } catch {
    LATIN_CALIBRATED = false;
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// Always-on unit behaviour — needs A calibrated face, not the shipped one, so
// these run in CI too.
// ─────────────────────────────────────────────────────────────────────────────
describe.skipIf(!LATIN_CALIBRATED)("measureTextExact — run splitting", () => {
  it("measures a CJK glyph as exactly one em", () => {
    // Proven by raster: librsvg draws CJK at ~1.0em regardless of the declared
    // family (four different families produced a byte-identical 567px for the
    // same six glyphs — it resolves none of them and falls back to one face).
    expect(measureTextExact("周末活动", 100, { family: CJK_FAMILY })).toBeCloseTo(400, 5);
    expect(measureTextExact("演唱会控狂喜", 96, { family: CJK_FAMILY })).toBeCloseTo(576, 5);
  });

  it("delegates Latin runs to the canvas text metrics, not an em estimate", async () => {
    const cx = createCanvas(8, 8).getContext("2d");
    cx.font = `800 108px ${LATIN}`;
    const direct = cx.measureText("BOYNEXTDOOR").width;
    // Canvas's own width, carrying the calibration factor — which is 1.0 where
    // both engines resolve the same face and 1.18 where they do not, so the
    // factor has to be in the expectation rather than assumed away. The two
    // sides come from independent sources: `direct` from canvas, the scale
    // from the raster. An em estimate would land near 0.55 * 11 * 108 = 653.
    const { latinScale } = await calibrateFamily(LATIN, { weight: 800 });
    expect(measureTextExact("BOYNEXTDOOR", 108, { family: LATIN, weight: 800 })).toBeCloseTo(
      direct * latinScale,
      5,
    );
  });

  it("splits a mixed string into runs and sums them", async () => {
    const cx = createCanvas(8, 8).getContext("2d");
    cx.font = `700 96px ${LATIN}`;
    const { latinScale } = await calibrateFamily(LATIN, { weight: 700 });
    const latinPart = cx.measureText("BOYNEXTDOOR ").width * latinScale;
    // The CJK run is exactly one em per glyph and takes no correction.
    const cjkPart = 3 * 96;
    expect(measureTextExact("BOYNEXTDOOR 演唱会", 96, { family: LATIN, weight: 700 })).toBeCloseTo(
      latinPart + cjkPart,
      4,
    );
  });

  it("is zero for an empty string", () => {
    expect(measureTextExact("", 96, { family: LATIN })).toBe(0);
  });

  it("scales linearly with font size for CJK", () => {
    const a = measureTextExact("周末活动", 100, { family: CJK_FAMILY });
    const b = measureTextExact("周末活动", 50, { family: CJK_FAMILY });
    expect(a).toBeCloseTo(b * 2, 5);
  });
});

describe.skipIf(!LATIN_CALIBRATED)("measureTextExact — letter-spacing", () => {
  it("adds the spacing once per inter-character gap", () => {
    const base = measureTextExact("WORKSHOPS", 40, { family: LATIN, weight: 900 });
    const spaced = measureTextExact("WORKSHOPS", 40, {
      family: LATIN,
      weight: 900,
      letterSpacing: 6,
    });
    // 9 characters → 8 gaps. A rotated rail label shipped reading
    // "…HOPSSTAY SAFE ONLINE" because this 48px was invisible to the estimator.
    expect(spaced - base).toBeCloseTo(8 * 6, 5);
  });

  it("counts gaps by code point, not UTF-16 unit", () => {
    const base = measureTextExact("周末活动", 40, { family: CJK_FAMILY });
    const spaced = measureTextExact("周末活动", 40, { family: CJK_FAMILY, letterSpacing: 5 });
    expect(spaced - base).toBeCloseTo(3 * 5, 5);
  });
});

describe.skipIf(!LATIN_CALIBRATED)("fitFontSizeExact", () => {
  it("returns a size whose measured width fits the budget", () => {
    const opts = { family: LATIN, weight: 800 };
    const fs = fitFontSizeExact("WEEKEND ESSENTIALS", 700, 120, 24, opts);
    expect(measureTextExact("WEEKEND ESSENTIALS", fs, opts)).toBeLessThanOrEqual(700);
  });

  it("does not shrink when the text already fits at the start size", () => {
    expect(fitFontSizeExact("周末", 900, 96, 24, { family: CJK_FAMILY })).toBe(96);
  });

  it("floors at minPx rather than shrinking without limit", () => {
    // Overflow at the floor is the caller's signal to wrap or drop chrome. The
    // rubric's remedy is never to shrink past the floor and never to cut the
    // string — `.slice(0, 8)` on a price printed "$188 - $28" for "$188 - $288".
    expect(
      fitFontSizeExact("WEEKEND ESSENTIALS 周末必去清单", 120, 96, 40, {
        family: LATIN,
        weight: 800,
      }),
    ).toBe(40);
  });

  it("keeps the string whole — never truncates to make it fit", () => {
    const opts = { family: LATIN, weight: 800 };
    const text = "Muzikal Tari: M3kar M3wangi";
    const fs = fitFontSizeExact(text, 400, 96, 20, opts);
    // The contract is a SIZE, so the caller cannot be handed a shortened string.
    expect(typeof fs).toBe("number");
    expect(fs).toBeGreaterThanOrEqual(20);
  });

  it("subtracts letter-spacing from the budget before dividing", () => {
    // Spacing is a fixed px cost that does NOT shrink with the font size, so
    // folding it into the em length lets the result overflow.
    const opts = { family: LATIN, weight: 900, letterSpacing: 8 };
    const fs = fitFontSizeExact("STAY SAFE ONLINE", 520, 64, 18, opts);
    expect(measureTextExact("STAY SAFE ONLINE", fs, opts)).toBeLessThanOrEqual(520);
  });

  it("returns the start size for an empty string", () => {
    expect(fitFontSizeExact("", 100, 72, 24, { family: LATIN })).toBe(72);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// Calibration against the raster librsvg actually produces.
//
// Gated on fontconfig resolving the family: on a bare Linux container Georgia
// is absent and librsvg silently falls back, so the comparison would measure
// the fallback rather than the shipped type.
// ─────────────────────────────────────────────────────────────────────────────
describe.skipIf(!FONTS_AVAILABLE)("measureTextExact — agreement with the shipped raster", () => {
  // Every string here is one that actually shipped in a 2026-09 batch.
  const CASES: Array<{ text: string; fontSize: number; weight: number }> = [
    { text: "BOYNEXTDOOR", fontSize: 108, weight: 800 },
    { text: "WEEKEND ESSENTIALS", fontSize: 64, weight: 800 },
    { text: "Stray Kids dominATE", fontSize: 72, weight: 800 },
    { text: "Muzikal Tari: M3kar M3wangi", fontSize: 60, weight: 800 },
    { text: "$138-328 起 · 免费入场", fontSize: 48, weight: 700 },
    { text: "BOYNEXTDOOR 演唱会", fontSize: 96, weight: 800 },
    { text: "WEEKEND ESSENTIALS 周末必去", fontSize: 64, weight: 800 },
    { text: "详情请访问 sgtoday.sg", fontSize: 40, weight: 700 },
    { text: "周六20:00 · 室内体育馆", fontSize: 56, weight: 700 },
  ];

  it("lands within 3% of the inked width on every shipped string", async () => {
    for (const c of CASES) {
      const truth = await rasterInkWidth(c.text, c.fontSize, LATIN, c.weight);
      const got = measureTextExact(c.text, c.fontSize, { family: LATIN, weight: c.weight });
      const err = Math.abs(got - truth) / truth;
      expect(err, `${c.text} @${c.fontSize}: got ${got}, raster ${truth}`).toBeLessThan(0.03);
    }
  }, 60_000);

  it("never under-reports — an over-estimate wraps, an under-estimate clips", async () => {
    for (const c of CASES) {
      const truth = await rasterInkWidth(c.text, c.fontSize, LATIN, c.weight);
      const got = measureTextExact(c.text, c.fontSize, { family: LATIN, weight: c.weight });
      // 1% slack for antialiased edge columns falling below the ink threshold.
      expect(got, `${c.text} @${c.fontSize}`).toBeGreaterThanOrEqual(truth * 0.99);
    }
  }, 60_000);

  it("beats the visualLen estimator it replaces on Latin caps", async () => {
    // The reason this module exists. `visualLen` uses a single 0.55em ratio for
    // all Latin — a lowercase average — so bold caps run far wider than it
    // predicts and titles clipped off the right edge.
    const text = "WEEKEND ESSENTIALS 周末必去";
    const truth = await rasterInkWidth(text, 64, LATIN, 800);
    const oldErr = Math.abs(visualLen(text) * 64 - truth) / truth;
    const newErr =
      Math.abs(measureTextExact(text, 64, { family: LATIN, weight: 800 }) - truth) / truth;
    expect(oldErr).toBeGreaterThan(0.15);
    expect(newErr).toBeLessThan(0.03);
  }, 60_000);
});

// ─────────────────────────────────────────────────────────────────────────────
// Guarding the untyped caller.
//
// The renderers are `.mjs` — no type checking — so every type in this module is
// invisible to its actual callers. Measured before the guard existed: a missing
// `family` returned 630.8px for "WEEKEND ESSENTIALS" at 64px against a correct
// 821.5px. That is 23% short, silently, which is the SAME failure mode as the
// estimator this module replaces — only now wearing a precision label. An
// untyped caller must fail loudly instead.
// ─────────────────────────────────────────────────────────────────────────────
describe("measureTextExact — rejects an unusable options object", () => {
  const BAD: Array<[string, unknown]> = [
    ["family missing", { weight: 800 }],
    ["family undefined", { family: undefined, weight: 800 }],
    ["family null", { family: null, weight: 800 }],
    ["family misspelled as fontFamily", { fontFamily: "Georgia, serif", weight: 800 }],
    ["family empty", { family: "" }],
    ["family blank", { family: "   " }],
    ["family not a string", { family: 42 }],
    ["opts missing entirely", undefined],
  ];

  for (const [label, opts] of BAD) {
    it(`throws when ${label}`, () => {
      expect(() => measureTextExact("WEEKEND ESSENTIALS", 64, opts as never)).toThrow(
        /text-metrics: `family` is required/,
      );
    });

    it(`throws from fitFontSizeExact too when ${label}`, () => {
      expect(() => fitFontSizeExact("WEEKEND ESSENTIALS", 900, 64, 24, opts as never)).toThrow(
        /text-metrics: `family` is required/,
      );
    });
  }

  it("says what a valid family looks like, since the caller has no types", () => {
    expect(() => measureTextExact("X", 64, {} as never)).toThrow(/font-family/);
  });

  it("still measures an empty string without demanding a family", () => {
    // A zero-width answer needs no font, and an early return here keeps callers
    // from having to special-case empty copy.
    expect(measureTextExact("", 64, {} as never)).toBe(0);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// Calibration yields a SCALE, not a verdict.
//
// The first cut of this threw on any drift over 5%, which made every CJK-first
// stack unmeasurable for Latin — and `FONT_ZH` is exactly where RedNote's
// schedule / venue / footer rows live. Throwing there does not protect the
// slide, it just blocks the renderer and sends it back to a hand-rolled guess
// (this week's scripts carry four mutually inconsistent ones: ×1.15, ×1.08,
// ×0.95, ×0.92).
//
// Measured librsvg/canvas ratios for ASCII inside each stack:
//
//   FONT_ZH          1.046 (digits) … 1.128 (hyphen)   canvas UNDER-reports
//   FONT_ZH_SERIF    0.895 … 0.992                     canvas over-reports
//   Georgia          0.940 … 0.999                     canvas over-reports
//
// `FONT_ZH` prefers "Hiragino Sans GB": canvas resolves it and measures its
// Latin glyphs, librsvg does not and falls back to a face whose ASCII is wider.
// So the fix is to carry that ratio, taking the WORST probe so the result can
// never come out short — an over-estimate wraps a line, an under-estimate clips
// a glyph, and only one of those ships a broken slide.
// ─────────────────────────────────────────────────────────────────────────────
describe.skipIf(!FONTS_AVAILABLE)("calibrateFamily", () => {
  const ZH = '"Hiragino Sans GB", "Heiti TC", "Noto Sans CJK SC", sans-serif';
  const ZH_SERIF = '"Songti SC", "STSong", "Noto Serif CJK SC", Georgia, "Hiragino Sans GB", serif';

  it("reports a scale of 1 for a stack where canvas already over-reports", async () => {
    const { latinScale } = await calibrateFamily(LATIN, { weight: 800 });
    // Never below 1: scaling DOWN would reintroduce the clipping this prevents.
    expect(latinScale).toBeGreaterThanOrEqual(1);
    expect(latinScale).toBeLessThan(1.05);
  }, 30_000);

  it("reports a scale above 1 for a stack where librsvg draws ASCII wider", async () => {
    const { latinScale } = await calibrateFamily(ZH, { weight: 700 });
    expect(latinScale).toBeGreaterThan(1.05);
  }, 30_000);

  it("takes the worst probe, not the average", async () => {
    const { latinScale, probes } = await calibrateFamily(ZH, { weight: 700 });
    const worst = Math.max(...probes.map((p) => p.ratio));
    expect(latinScale).toBeCloseTo(Math.max(1, worst), 5);
  }, 30_000);

  it("still refuses a family librsvg and canvas resolve to unrelated faces", async () => {
    await expect(calibrateFamily("'NoSuchFamily-QQQ7'", { weight: 400 })).rejects.toThrow(
      /text-metrics:/,
    );
  }, 30_000);

  it("verifies the CJK path sits at 1.0 em as the measurement rule assumes", async () => {
    await expect(calibrateFamily(ZH, { weight: 700, scripts: ["cjk"] })).resolves.toMatchObject({
      latinScale: expect.any(Number),
    });
  }, 30_000);

  it("is cached per family and weight", async () => {
    const a = await calibrateFamily(ZH_SERIF, { weight: 700 });
    const b = await calibrateFamily(ZH_SERIF, { weight: 700 });
    expect(a).toBe(b);
  }, 30_000);
});

describe.skipIf(!FONTS_AVAILABLE)(
  "measureTextExact — requires calibration before measuring Latin",
  () => {
    const ZH = '"Hiragino Sans GB", "Heiti TC", "Noto Sans CJK SC", sans-serif';
    const UNSEEN = '"Heiti TC", "Noto Sans CJK SC", sans-serif';

    it("throws for a string containing Latin on an uncalibrated stack", () => {
      expect(() => measureTextExact("周六10:30", 56, { family: UNSEEN, weight: 700 })).toThrow(
        /calibrateFamily/,
      );
    });

    it("measures pure CJK without any calibration — 1.0 em needs no font", () => {
      expect(() => measureTextExact("周末活动", 56, { family: UNSEEN, weight: 700 })).not.toThrow();
      expect(measureTextExact("周末活动", 56, { family: UNSEEN, weight: 700 })).toBeCloseTo(224, 5);
    });

    it("names the stack and the weight so the caller can copy the fix", () => {
      expect(() => measureTextExact("abc", 56, { family: UNSEEN, weight: 700 })).toThrow(/700/);
    });

    it("never comes out short on the mixed rows RedNote actually ships", async () => {
      await calibrateFamily(ZH, { weight: 700 });
      // These three are the schedule / price / footer shapes that carry ASCII
      // inside a CJK stack. Pre-scale they measured 1.9%-4.7% SHORT.
      for (const text of ["周四19:00 · 免费", "周六10:30 · $25-40", "详情请访问　sgtoday.sg"]) {
        const truth = await rasterInkWidth(text, 56, ZH, 700);
        const got = measureTextExact(text, 56, { family: ZH, weight: 700 });
        expect(got, `${text}: got ${got.toFixed(1)}, raster ${truth}`).toBeGreaterThanOrEqual(
          truth,
        );
      }
    }, 60_000);

    it("does not overshoot so far that type is needlessly shrunk", async () => {
      await calibrateFamily(ZH, { weight: 700 });
      for (const text of ["周四19:00 · 免费", "周六10:30 · $25-40"]) {
        const truth = await rasterInkWidth(text, 56, ZH, 700);
        const got = measureTextExact(text, 56, { family: ZH, weight: 700 });
        expect(got / truth).toBeLessThan(1.15);
      }
    }, 60_000);
  },
);

// ─────────────────────────────────────────────────────────────────────────────
// Generic font keywords.
//
// The canvas-fallback probe compares the requested family against a sentinel no
// environment can resolve; identical widths mean canvas never found the family
// and is measuring its own default. That inference breaks for a GENERIC keyword,
// because the default IS what `sans-serif` asks for — so the probe rejected
// `sans-serif` as unresolvable. Found when `parsePlacement` hit a `<text>` with
// no `font-family`, whose documented default is exactly that.
//
// A stack ending in a generic keyword is asking to fall back, and librsvg falls
// back the same way, so the ratio check alone is the right test there.
// ─────────────────────────────────────────────────────────────────────────────
describe.skipIf(!FONTS_AVAILABLE)("calibrateFamily — generic keywords", () => {
  for (const generic of ["sans-serif", "serif", "monospace"]) {
    it(`accepts the bare generic keyword "${generic}"`, async () => {
      await expect(calibrateFamily(generic, { weight: 400 })).resolves.toMatchObject({
        latinScale: expect.any(Number),
      });
    }, 30_000);
  }

  it("accepts a named stack that ends in a generic keyword", async () => {
    await expect(
      calibrateFamily("'NoSuchFamily-QQQ7', sans-serif", { weight: 400 }),
    ).resolves.toMatchObject({ latinScale: expect.any(Number) });
  }, 30_000);

  it("still rejects a named family with no generic fallback", async () => {
    // Nothing to fall back to by declaration, yet canvas fell back anyway —
    // that is a family name this machine does not have, and a scale factor
    // would be measuring an unrelated face.
    await expect(calibrateFamily("'NoSuchFamily-ZZZ8'", { weight: 400 })).rejects.toThrow(
      /cannot resolve any face/,
    );
  }, 30_000);
});
