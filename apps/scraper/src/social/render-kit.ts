// Shared chrome primitives for the Phase B slide renderers.
//
// The weekly batch writes one bespoke renderer per post — twelve of them, with
// no shared chrome, so the layouts do not converge. That is deliberate. What is
// NOT deliberate is duplicating the load-bearing *arithmetic*: when a defect
// class turns out to be in the width fitting or the type floors, twelve copies
// means twelve fix agents and twelve re-audits for a change that should be one
// edit. Layout stays bespoke; measurement lives here.
//
// Colour contrast is the sibling of this module — see `contrast.ts`
// (`pickReadableFill`, `MIN_CONTRAST_*`). Do not hand-roll either one.
//
// ─── Width measurement moved. Read this before calling `textWidth`. ─────────
//
// `visualLen` / `textWidth` / `fitFontSize` below are ESTIMATORS, and the
// estimate is wrong on Latin by up to 30%: "BOYNEXTDOOR" at 108px rasterises
// 932px, `visualLen` says 653px. `LATIN_EM = 0.55` is a lowercase average, so
// bold caps run far wider than it predicts — which is how titles clipped off
// the right edge. The `WidthOptions` correction (`UPPER_EM`, `weightFactor`)
// narrows that but was fitted to a single string and is still an estimate.
//
// **New renderers measure instead of estimating: use `text-metrics.ts`**
// (`measureTextExact`, `fitFontSizeExact`), which splits the string into
// same-script runs, measures Latin through `@napi-rs/canvas`, prices CJK at
// 1.0em, and applies a per-stack Latin correction measured on this machine —
// +0.0% to +2.7% against the shipped raster, never short, where this estimator
// spans −29.9% to +1.0%. Call `await calibrateFamily(family, {weight})` once per
// stack first; measuring Latin without it throws rather than returning a
// plausible wrong number.
//
// What stays here: the type-size floors at the bottom of this file, and the
// estimator itself for the CJK-only callers where 1.0em/glyph is already exact
// (`visualLen` is within 1.6% of the raster on pure CJK).
// ────────────────────────────────────────────────────────────────────────────

/** Latin glyphs render at roughly this fraction of a CJK glyph's em-width. */
const LATIN_EM = 0.55;
/** ASCII punctuation and spaces are narrower still. */
const NARROW_EM = 0.3;
/**
 * Uppercase Latin, which `LATIN_EM` badly under-measures.
 *
 * 0.55 is a lowercase average; caps in a sans face run close to 0.72 em. Only
 * used on the options path (see `WidthOptions`) so the default behaviour of
 * `visualLen` is unchanged for existing callers.
 */
const UPPER_EM = 0.72;
const UPPER = /[A-Z]/;

const CJK = /[⺀-鿿豈-﫿＀-￯]/;
const NARROW = /[\s.,:;!|'"()\-–—/]/;

/**
 * Width of `text` in em units, where one CJK glyph is 1.0.
 *
 * Sizing a Latin string by the CJK maximum is what clipped "PICKS" to "PICK"
 * off the right edge of a cover: a size that fits four CJK glyphs fits about
 * seven Latin letters, so the same box holds very different strings.
 */
export function visualLen(text: string): number {
  let w = 0;
  for (const ch of text) {
    if (CJK.test(ch)) w += 1;
    else if (NARROW.test(ch)) w += NARROW_EM;
    else w += LATIN_EM;
  }
  return w;
}

/**
 * Typography a per-character class estimate cannot see.
 *
 * `visualLen` measures by character class alone, which misses two things a
 * renderer routinely sets on a `<text>` element:
 *
 * - **`letterSpacing`** — an SVG attribute worth `spacing × (chars − 1)` px.
 *   On a 16-character letter-spaced rail label at spacing 6 that is 90px the
 *   estimate simply does not know about.
 * - **`weight`** (and case) — `LATIN_EM` is a lowercase average, so bold
 *   all-caps measures far wider than the estimate predicts.
 *
 * Three renderers in the 2026-09-21 batch hit this independently: one measured
 * Latin-caps titles rendering ~35% wider than the estimate at large sizes, a
 * second found "the naive estimate said it fit at 920px but the real glyphs
 * clipped", and a third shipped a rotated rail where WORKSHOPS ran into STAY
 * SAFE ONLINE with zero gap because the computed padding did not survive the
 * rasterised bold, letter-spaced glyphs.
 *
 * **Opt-in on purpose.** Passing no options returns exactly what it always
 * did, so the twelve existing renderers are unaffected; pass options wherever
 * you set `letter-spacing` or a bold weight and the number becomes honest.
 */
export interface WidthOptions {
  /** SVG `letter-spacing`, px. Added once per inter-character gap. */
  letterSpacing?: number;
  /** Font weight. 400 is the baseline the em ratios were measured against. */
  weight?: number;
}

/** Em-width with case awareness — the options path only. */
function typedLen(text: string): number {
  let w = 0;
  for (const ch of text) {
    if (CJK.test(ch)) w += 1;
    else if (NARROW.test(ch)) w += NARROW_EM;
    else if (UPPER.test(ch)) w += UPPER_EM;
    else w += LATIN_EM;
  }
  return w;
}

/** Bold glyphs measure wider; a modest correction, not a doubling. */
function weightFactor(weight: number | undefined): number {
  if (weight === undefined) return 1;
  return 1 + ((Math.max(400, weight) - 400) / 500) * 0.08;
}

/**
 * Rendered width of `text` in px at `fontSize`.
 *
 * With no `opts` this is `visualLen(text) * fontSize`, unchanged. With `opts`
 * it additionally accounts for case, weight and letter-spacing — see
 * `WidthOptions` for why each matters.
 */
export function textWidth(text: string, fontSize: number, opts?: WidthOptions): number {
  if (opts === undefined) return visualLen(text) * fontSize;
  const glyphs = typedLen(text) * fontSize * weightFactor(opts.weight);
  const gaps = Math.max(0, [...text].length - 1) * (opts.letterSpacing ?? 0);
  return glyphs + gaps;
}

/**
 * Largest font size in `[minPx, startPx]` at which `text` fits `maxWidthPx`.
 *
 * **Shrink, never truncate.** `.slice(0, 8)` on a price printed "$188 - $28"
 * for "$188 - $288"; a pill width computed as `length * fontSize * 0.62` hid
 * "9月15日" completely. Both are the same mistake — guessing a width from a
 * character count. Measure instead and the string always stays whole.
 *
 * At the floor the text may still overflow. That is the caller's signal to wrap
 * to more lines or drop chrome — the rubric's remedy is never to shrink past
 * the floor and never to cut the string.
 */
export function fitFontSize(
  text: string,
  maxWidthPx: number,
  startPx: number,
  minPx: number,
  opts?: WidthOptions,
): number {
  if (text === "") return startPx;
  if (!(maxWidthPx > 0)) return minPx;
  if (opts !== undefined) {
    // letter-spacing is a fixed px cost that does NOT shrink with the font
    // size, so it has to come off the budget before dividing rather than being
    // folded into the em length.
    const gaps = Math.max(0, [...text].length - 1) * (opts.letterSpacing ?? 0);
    const budget = maxWidthPx - gaps;
    const len = typedLen(text) * weightFactor(opts.weight);
    if (len === 0) return startPx;
    if (budget <= 0) return minPx;
    return Math.max(minPx, Math.min(startPx, Math.floor(budget / len)));
  }
  const len = visualLen(text);
  if (len === 0) return startPx;
  const ideal = Math.floor(maxWidthPx / len);
  return Math.max(minPx, Math.min(startPx, ideal));
}

// ─────────────────────────────────────────────────────────────────────────────
// Type-size floors
//
// Specified for the 1080-wide production canvas. The table in
// `legacy/_shared/social-post-self-audit.md` is written for a 1200-wide canvas — these
// are the values that apply to what actually ships.
// ─────────────────────────────────────────────────────────────────────────────

/** CJK hero title floor, px. */
export const HERO_TITLE_MIN_PX = 72;
/** CJK hero title weight floor. */
export const HERO_TITLE_MIN_WEIGHT = 800;
/** Latin-caps hero title floor, px (Latin caps read larger at the same size). */
export const HERO_TITLE_LATIN_MIN_PX = 36;
/** Schedule / date line floor, px — absolute. */
export const SCHEDULE_MIN_PX = 40;
/** Schedule must also reach this fraction of the title's size. */
export const SCHEDULE_TITLE_RATIO = 0.62;
/** Body line-height floor, as a multiple of font size. */
export const MIN_LINE_HEIGHT = 1.4;

/**
 * Schedule font size for a given title size: 62% of the title, floored at 40px.
 *
 * Returned rather than described because a renderer once computed this exact
 * expression into a variable, never used it, and shipped a hardcoded 26px while
 * the code read as compliant. Call this and put the result in the
 * `<text font-size>`.
 */
export function schedulePxFor(titlePx: number): number {
  return Math.max(SCHEDULE_MIN_PX, Math.floor(titlePx * SCHEDULE_TITLE_RATIO));
}
