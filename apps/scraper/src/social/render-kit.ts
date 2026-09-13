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

/** Latin glyphs render at roughly this fraction of a CJK glyph's em-width. */
const LATIN_EM = 0.55;
/** ASCII punctuation and spaces are narrower still. */
const NARROW_EM = 0.3;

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

/** Rendered width of `text` in px at `fontSize`. */
export function textWidth(text: string, fontSize: number): number {
  return visualLen(text) * fontSize;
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
): number {
  if (text === "") return startPx;
  if (!(maxWidthPx > 0)) return minPx;
  const len = visualLen(text);
  if (len === 0) return startPx;
  const ideal = Math.floor(maxWidthPx / len);
  return Math.max(minPx, Math.min(startPx, ideal));
}

// ─────────────────────────────────────────────────────────────────────────────
// Type-size floors
//
// Specified for the 1080-wide production canvas. The table in
// `_shared/social-post-self-audit.md` is written for a 1200-wide canvas — these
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
