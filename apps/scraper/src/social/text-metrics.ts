// Exact text measurement for the Phase B slide renderers.
//
// `render-kit.ts` holds the *estimator* (`visualLen`, `textWidth`) and the type
// floors. This module holds the measurement, and it exists because every
// estimate in this pipeline has been wrong in a direction nobody measured:
//
// - `visualLen` prices all Latin at one 0.55em ratio — a LOWERCASE average. Bold
//   caps run far wider, so titles clipped off the right edge. Measured against
//   the shipped raster: "BOYNEXTDOOR" at 108px is 932px, the estimate said 653
//   (−29.9%); "WEEKEND ESSENTIALS 周末必去" at 64px is 1092px, estimate 893
//   (−18.2%).
// - The `UPPER_EM` / `weightFactor` correction added on 2026-09-19 was fitted to
//   a single string and never checked against a second.
// - Neither could see `letter-spacing` at all. A rotated rail shipped reading
//   "…HOPSSTAY SAFE ONLINE" because 8 gaps × 6px were invisible to the caller.
//
// **How this is exact rather than merely better.** The renderers rasterise with
// `sharp(Buffer.from(svg))`, i.e. librsvg. Two measured facts about that stack:
//
//  1. For a family fontconfig resolves (Georgia and friends), `@napi-rs/canvas`
//     `measureText` agrees with the librsvg ink extent to within 0.5%.
//  2. For CJK, librsvg resolves NO declared family — 'Smiley Sans',
//     'LXGW WenKai', 'PingFang SC' and 'Hiragino Sans GB' all produced a
//     byte-identical 567px for the same six glyphs at 96px. It falls back to one
//     full-width face, so a CJK glyph is 1.0em and `measureText` (which DOES
//     resolve those families, at −12% to −19%) is the wrong instrument there.
//
// So: split into runs, measure Latin with canvas, price CJK at 1.0em, and apply
// the per-stack Latin correction that `calibrateFamily` measures (see "Run-time
// calibration" below — canvas and librsvg disagree by up to 12.8% on ASCII
// inside a CJK stack, in the direction that CLIPS).
//
// Measured across the strings this pipeline actually ships, spanning Georgia
// titles and FONT_ZH schedule/venue/footer rows: **+0.0% to +2.7%, never short**.
// The estimator it replaces spans −29.9% to +1.0%. Direction is the whole point:
// an over-estimate wraps a line, an under-estimate clips a glyph.
//
// (An earlier draft of this comment claimed "errs high in every case" on the
// strength of nine Latin-dominant samples. It did not hold — mixed CJK+ASCII
// rows came out 4.7% SHORT, because the `scripts: ["cjk"]` declaration passed
// calibration and the ASCII run then went through the uncalibrated canvas path
// anyway. That hole is what `latinScale` closes.)
//
// The instrument that proves all of the above is committed as
// `__tests__/helpers/glyph-truth.ts`. Re-run it whenever the type stack changes;
// do not re-derive these ratios by eye.
import { createCanvas } from "@napi-rs/canvas";
import { rasterInkWidth } from "./glyph-raster.js";
// Side-effect import: registers the macOS-bundled CJK faces with canvas's
// GlobalFonts. Not needed for the 1.0em CJK rule, but a renderer that draws
// through `layouts/` has them registered, so the calibration probe must see the
// same resolution the renderer will — otherwise it certifies a stack the
// renderer then resolves differently.
import "./layouts/register-fonts.js";

const CJK = /[⺀-鿿豈-﫿＀-￯]/;

// 8×8 is enough: only the text metrics are read, nothing is ever drawn.
const measureCtx = createCanvas(8, 8).getContext("2d");

export interface MeasureOptions {
  /**
   * The font-family string EXACTLY as the SVG writes it.
   *
   * Required, and not defaulted on purpose: a default would silently measure a
   * different face than the slide draws, which is the failure mode this module
   * was written to end.
   */
  family: string;
  /** Font weight as written in the SVG. Defaults to 400. */
  weight?: number;
  /** SVG `letter-spacing`, px. Costs `spacing × (codepoints − 1)`. */
  letterSpacing?: number;
}

/**
 * Reject an options object an untyped caller could have got wrong.
 *
 * The renderers are `.mjs`, so `MeasureOptions` is documentation, not
 * enforcement. Measured before this guard existed: a missing `family` returned
 * 630.8px for "WEEKEND ESSENTIALS" at 64px against a correct 821.5px — 23%
 * short, silently. That is the same failure mode as the estimator this module
 * replaces, which makes a silent fallback the single worst outcome here. Fail
 * loudly instead, and name the fix, because the caller has no types to read.
 */
function requireFamily(opts: MeasureOptions | undefined): asserts opts is MeasureOptions {
  const family = (opts as { family?: unknown } | undefined)?.family;
  if (typeof family !== "string" || family.trim() === "") {
    throw new Error(
      "text-metrics: `family` is required and must be a non-empty string — " +
        `got ${JSON.stringify(family)}. Pass the font-family EXACTLY as the ` +
        `<text> element writes it, e.g. { family: "Georgia, serif", weight: 800 }. ` +
        "Without it canvas silently resolves a fallback face and returns a width " +
        "~23% short, which is the clipping bug this module exists to end.",
    );
  }
}

/** Split into maximal same-script runs so each is measured by the right rule. */
function runs(text: string): Array<{ text: string; cjk: boolean }> {
  const out: Array<{ text: string; cjk: boolean }> = [];
  for (const ch of text) {
    const cjk = CJK.test(ch);
    const last = out[out.length - 1];
    if (last !== undefined && last.cjk === cjk) last.text += ch;
    else out.push({ text: ch, cjk });
  }
  return out;
}

/** Raw canvas advance for a Latin run, before any per-stack correction. */
function canvasWidth(
  text: string,
  fontSize: number,
  family: string,
  weight: number | undefined,
): number {
  measureCtx.font = `${weight ?? 400} ${fontSize}px ${family}`;
  return measureCtx.measureText(text).width;
}

/**
 * The calibrated Latin correction for this stack, or a hard error.
 *
 * Refusing to guess is the whole point. Before this existed, measuring a mixed
 * string like `周六10:30 · $25-40` on `FONT_ZH` came out 4.7% SHORT — the
 * `scripts: ["cjk"]` declaration passed calibration and the ASCII run then went
 * through the uncalibrated canvas path anyway, straight past the guard.
 */
function latinScaleFor(opts: MeasureOptions): number {
  const key = scaleKey(opts.family, opts.weight ?? 400);
  const scale = latinScales.get(key);
  if (scale === undefined) {
    throw new Error(
      `text-metrics: no Latin calibration for family ${JSON.stringify(opts.family)} at ` +
        `weight ${opts.weight ?? 400}, and this string contains Latin characters. ` +
        `Call \`await calibrateFamily(${JSON.stringify(opts.family)}, { weight: ${opts.weight ?? 400} })\` ` +
        `once before measuring. Pure-CJK strings need no calibration (1.0 em per glyph is ` +
        `exact), which is why this only fires on Latin, digits or ASCII punctuation.`,
    );
  }
  return scale;
}

function scaleKey(family: string, weight: number): string {
  return `${family}|${weight}`;
}

/** Glyph advance only — no letter-spacing. */
function glyphWidth(text: string, fontSize: number, opts: MeasureOptions): number {
  let w = 0;
  for (const run of runs(text)) {
    if (run.cjk) {
      w += [...run.text].length * fontSize;
      continue;
    }
    // canvas throws on a malformed shorthand by itself — let that propagate.
    // The dangerous case is a shorthand that PARSES but resolves to a face
    // librsvg will not use, because then the number looks perfectly reasonable
    // and is wrong. That is what `latinScale` corrects and what
    // `calibrateFamily` has to have measured first.
    w += canvasWidth(run.text, fontSize, opts.family, opts.weight) * latinScaleFor(opts);
  }
  return w;
}

/**
 * Rendered width of `text` in px at `fontSize`, as the shipped raster draws it.
 *
 * Measured +0.0% to +2.7% against the shipped raster across the strings pinned
 * in `__tests__/text-metrics.test.ts` — never short, which is the direction that
 * matters. Requires `calibrateFamily` to have run for this (family, weight) when
 * the string contains any Latin, digits or ASCII punctuation; pure CJK needs no
 * calibration.
 */
export function measureTextExact(text: string, fontSize: number, opts: MeasureOptions): number {
  // A zero-width answer needs no font, and returning early keeps callers from
  // special-casing empty copy just to satisfy the guard.
  if (text === "") return 0;
  requireFamily(opts);
  const gaps = Math.max(0, [...text].length - 1) * (opts.letterSpacing ?? 0);
  return glyphWidth(text, fontSize, opts) + gaps;
}

/**
 * Largest font size in `[minPx, startPx]` at which `text` measures within
 * `maxWidthPx`.
 *
 * **Shrink, never truncate.** The contract is a size, so the caller can never be
 * handed a shortened string — `.slice(0, 8)` on a price printed "$188 - $28" for
 * "$188 - $288", and a pill width guessed as `length * fontSize * 0.62` hid
 * "9月15日" completely.
 *
 * At the floor the text may still overflow. That is the caller's signal to wrap
 * to more lines or drop chrome; the rubric's remedy is never to shrink past the
 * floor and never to cut the string.
 */
export function fitFontSizeExact(
  text: string,
  maxWidthPx: number,
  startPx: number,
  minPx: number,
  opts: MeasureOptions,
): number {
  if (text === "") return startPx;
  requireFamily(opts);
  if (!(maxWidthPx > 0)) return minPx;

  // letter-spacing is a fixed px cost that does NOT shrink with the font size,
  // so it comes off the budget before dividing rather than being folded into
  // the per-px advance.
  const gaps = Math.max(0, [...text].length - 1) * (opts.letterSpacing ?? 0);
  const budget = maxWidthPx - gaps;
  if (budget <= 0) return minPx;

  // Glyph advances scale linearly with font size, so one measurement at a
  // reference size gives the slope. REF is large enough that integer hinting
  // noise is a rounding error rather than the signal.
  const REF = 100;
  const perPx = glyphWidth(text, REF, opts) / REF;
  if (!(perPx > 0)) return startPx;

  let fs = Math.max(minPx, Math.min(startPx, Math.floor(budget / perPx)));
  // Hinting can make the real advance a hair wider than the linear model, so
  // settle the postcondition by measurement rather than trusting the division.
  for (let i = 0; i < 8 && fs > minPx && measureTextExact(text, fs, opts) > maxWidthPx; i += 1) {
    fs -= 1;
  }
  return fs;
}

// ─────────────────────────────────────────────────────────────────────────────
// Run-time calibration
//
// Everything above rests on one assumption: the face `@napi-rs/canvas` resolves
// for a family is the face librsvg draws. The two stacks resolve fonts
// independently — canvas through `GlobalFonts`, librsvg through fontconfig — so
// they routinely land on different faces, and the disagreement is not small.
// Measured librsvg/canvas ratios for ASCII at 100px, weight 700:
//
//   FONT_ZH          1.046 (digits) … 1.128 (hyphen)   canvas UNDER-reports
//   FONT_ZH_SERIF    0.895 … 0.992                     canvas over-reports
//   Georgia          0.940 … 0.999                     canvas over-reports
//
// `FONT_ZH` prefers "Hiragino Sans GB": canvas resolves it and measures its
// Latin glyphs, librsvg does not and falls back to a face whose ASCII is wider.
//
// **Why this yields a scale and not a verdict.** The first cut threw on any
// drift over 5%, which made every CJK-first stack unmeasurable for Latin — and
// `FONT_ZH` is precisely where RedNote's schedule, venue and footer rows live.
// Throwing there does not protect the slide; it blocks the renderer and sends it
// back to a hand-rolled guess. This week's scripts carry four mutually
// inconsistent ones (×1.15 "a 6% safety factor left 日 spilling", ×1.08, ×0.95,
// ×0.92 "the BOYNEXTDOOR slide"), which is what an unmeasurable stack produces.
//
// So carry the ratio instead, and take the WORST probe rather than the average:
// an over-estimate wraps a line, an under-estimate clips a glyph, and only one
// of those ships a broken slide. The scale is measured on THIS machine against
// THIS font environment, so it follows a macOS upgrade or a CI image change
// instead of going stale like a hard-coded table would.
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Latin probes, chosen to cover the character classes whose ratios diverge
 * most: digits and `$` (0.688em raster vs 0.657em canvas in FONT_ZH), the
 * colon and hyphen that pack schedule rows, mixed case, and the interpunct —
 * which goes the OTHER way (0.905, canvas over-reports) and so must not be
 * allowed to drag the maximum down.
 */
const LATIN_PROBES = [
  "HAMBURGEFONTSIV",
  "Hamburgefontsiv",
  "19:00 · $25-40",
  "1234567890",
] as const;

/** CJK probes — verifying the 1.0em rule the measurement path assumes. */
const CJK_PROBES = ["周末活动演唱会", "新加坡精选"] as const;

/** A family no font environment can resolve, used to detect canvas fallback. */
const SENTINEL_FAMILY = "'__sgtoday_no_such_family__'";

/**
 * CSS generic font keywords.
 *
 * A stack ending in one of these is ASKING to fall back, and librsvg falls back
 * the same way, so canvas landing on its default is correct behaviour rather
 * than a lookup failure. Without this distinction the fallback probe rejected
 * `sans-serif` itself — identical to the sentinel, because the sentinel's own
 * fallback IS sans-serif. `parsePlacement` hit it immediately: a `<text>` with
 * no `font-family` defaults to exactly that.
 */
const GENERIC_FAMILIES = new Set([
  "serif",
  "sans-serif",
  "monospace",
  "cursive",
  "fantasy",
  "system-ui",
  "ui-serif",
  "ui-sans-serif",
  "ui-monospace",
  "ui-rounded",
  "math",
  "emoji",
  "fangsong",
]);

/** Whether the stack declares a generic fallback, making canvas's default valid. */
function declaresGenericFallback(family: string): boolean {
  return family.split(",").some((part) =>
    GENERIC_FAMILIES.has(
      part
        .trim()
        .replace(/^['"]|['"]$/g, "")
        .toLowerCase(),
    ),
  );
}

export type CalibrationScript = "latin" | "cjk";

export interface CalibrationOptions {
  /** Font weight as written in the SVG. Defaults to 400. */
  weight?: number;
  /**
   * Which paths to verify strictly. Defaults to both.
   *
   * `latinScale` is measured regardless — the measurement path needs it — but
   * narrowing `scripts` skips the CJK 1.0em assertion for a stack that never
   * sets CJK text.
   */
  scripts?: readonly CalibrationScript[];
}

export interface ProbeResult {
  sample: string;
  /** librsvg ink width ÷ canvas advance. >1 means canvas under-reports. */
  ratio: number;
}

export interface FamilyCalibration {
  family: string;
  weight: number;
  /**
   * Multiplier applied to every Latin run measured in this stack. Never below
   * 1 — scaling down would reintroduce the clipping this exists to prevent.
   */
  latinScale: number;
  probes: ProbeResult[];
}

const latinScales = new Map<string, number>();
const calibrations = new Map<string, Promise<FamilyCalibration>>();

/**
 * Measure how this font stack's Latin differs between canvas and librsvg, and
 * register the correction so `measureTextExact` can use it.
 *
 * Call once per (family, weight) a renderer draws Latin in, before drawing.
 * Cached per process, so calling it per slide costs one set of rasters total.
 * Pure-CJK text needs no calibration — 1.0em per glyph is already exact.
 *
 * Throws when the two engines are not measuring comparable faces at all, which
 * a scale cannot rescue: librsvg drew nothing, canvas could not resolve the
 * family and silently used its own fallback, or the ratio is so far from 1 that
 * the faces are unrelated.
 */
export async function calibrateFamily(
  family: string,
  opts: CalibrationOptions = {},
): Promise<FamilyCalibration> {
  const weight = opts.weight ?? 400;
  const key = scaleKey(family, weight);
  const existing = calibrations.get(key);
  if (existing !== undefined) return existing;

  const run = probeFamily(family, weight, opts.scripts ?? (["latin", "cjk"] as const));
  calibrations.set(key, run);
  // A rejected probe is NOT cached: a transient sharp failure should not poison
  // the stack for the rest of the process.
  run.catch(() => calibrations.delete(key));
  return run;
}

/** Ratio beyond which a scale is papering over two unrelated faces. */
const MAX_PLAUSIBLE_RATIO = 1.5;
const MIN_PLAUSIBLE_RATIO = 0.6;

async function probeFamily(
  family: string,
  weight: number,
  scripts: readonly CalibrationScript[],
): Promise<FamilyCalibration> {
  const FS = 100;

  // Canvas silently falls back for a family it cannot resolve, and the
  // resulting ratio is indistinguishable from a legitimate drift —
  // 'NoSuchFamily-QQQ7' measured 1.132, FONT_ZH measures 1.128. The only way to
  // tell them apart is to ask whether canvas resolved the family at all.
  const probe = LATIN_PROBES[0];
  if (
    !declaresGenericFallback(family) &&
    canvasWidth(probe, FS, family, weight) === canvasWidth(probe, FS, SENTINEL_FAMILY, weight)
  ) {
    throw new Error(
      `text-metrics: canvas cannot resolve any face in family ${JSON.stringify(family)} — ` +
        `it is measuring its own fallback, so no correction factor is meaningful. ` +
        `Register the font with GlobalFonts (see layouts/register-fonts.ts) or name a ` +
        `family this machine has.`,
    );
  }

  const probes: ProbeResult[] = [];
  for (const sample of LATIN_PROBES) {
    const truth = await rasterInkWidth(sample, FS, family, weight);
    if (truth === 0) {
      throw new Error(
        `text-metrics: librsvg drew nothing for family ${JSON.stringify(family)} — ` +
          `the slide will render this text in a fallback face, or not at all.`,
      );
    }
    const ratio = truth / canvasWidth(sample, FS, family, weight);
    if (ratio > MAX_PLAUSIBLE_RATIO || ratio < MIN_PLAUSIBLE_RATIO) {
      throw new Error(
        `text-metrics: ${JSON.stringify(family)} weight ${weight} cannot be calibrated — ` +
          `librsvg draws "${sample}" ${ratio.toFixed(2)}× the width canvas reports, so the two ` +
          `engines are using unrelated faces and a scale factor would be fiction. ` +
          `Set this text in a stack both engines resolve, or measure it with rasterInkWidth.`,
      );
    }
    probes.push({ sample, ratio });
  }

  // Worst probe, floored at 1: the result must never come out short.
  const latinScale = Math.max(1, ...probes.map((pr) => pr.ratio));

  if (scripts.includes("cjk")) {
    for (const sample of CJK_PROBES) {
      const truth = await rasterInkWidth(sample, FS, family, weight);
      const assumed = [...sample].length * FS;
      const err = Math.abs(assumed - truth) / truth;
      if (err > 0.05) {
        throw new Error(
          `text-metrics: ${JSON.stringify(family)} weight ${weight} does not render CJK at 1.0 em — ` +
            `librsvg draws "${sample}" at ${truth}px where the rule assumes ${assumed}px ` +
            `(${(err * 100).toFixed(1)}% off). The CJK measurement rule does not hold for this ` +
            `stack; measure it with rasterInkWidth.`,
        );
      }
    }
  }

  latinScales.set(scaleKey(family, weight), latinScale);
  return { family, weight, latinScale, probes };
}
