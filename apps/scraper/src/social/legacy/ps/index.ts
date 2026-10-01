// The two-layer renderer: 15 photo treatments x 14 style examples = 210
// combinations from 29 functions.
//
// One real week drew 69 distinct combinations across 199 slides. Writing a file
// per combination needed 69 of them and would need 224 for the whole catalog;
// this covers all 210 of the used layers' cross product, including the ones
// that week did not reach for.
import { composeSlide } from "../../ps/contract.js";
import { TREATMENTS } from "./photo-treatments.js";
import { STYLES } from "./style-examples.js";
import type { SlideData } from "../../ps/contract.js";
import {
  FONT_ZH,
  FONT_ZH_BRUSH,
  FONT_ZH_DISPLAY,
  FONT_ZH_ROUND,
  FONT_ZH_SERIF,
} from "../../layouts/types.js";

export { TREATMENTS } from "./photo-treatments.js";
export { STYLES } from "./style-examples.js";
export { composeSlide } from "../../ps/contract.js";
export type {
  SlideData,
  Slots,
  PhotoTreatment,
  StyleExample,
  PlacedPhoto,
} from "../../ps/contract.js";

/**
 * Font stacks any combination may measure in.
 *
 * Declared rather than discovered because `calibrateFamily` is async and the
 * renderers are not: the caller calibrates this list up front, once per
 * process, and every style then measures synchronously.
 */
export const PS_STACKS: Array<{ family: string; weight: number }> = (() => {
  const families = [FONT_ZH, FONT_ZH_SERIF, FONT_ZH_BRUSH, FONT_ZH_DISPLAY, FONT_ZH_ROUND];
  const weights = [600, 700, 800, 900];
  return families.flatMap((family) => weights.map((weight) => ({ family, weight })));
})();

/**
 * Render `P0n-slug|S0m-slug`.
 *
 * Throws on an unknown slug rather than falling back to a default, because a
 * silent substitution is how a carousel ends up with the same treatment on
 * every slide.
 */
/**
 * Combinations the catalog's own "avoid when" logic rules out.
 *
 * S05-mega-letter-frame is four oversize glyphs anchoring the corners, and the
 * catalog is explicit that it is for tone "where the slogan IS the visual" —
 * the middle is meant to be sparse. Paired with a treatment that also claims a
 * band (P06 stacks two, P07 bleeds one, P11 takes a column), what is left is a
 * 320-504px void that axis C correctly rejects at the H/6 ceiling. That is a
 * real conflict between a style and a treatment, not a bug to tune away, so the
 * pairing is refused rather than shipped under-filled.
 */
const INCOMPATIBLE: Record<string, string> = {
  "P06-stacked-dual-tone|S05-mega-letter-frame":
    "P06 already claims two full-width bands; S05's corner frame leaves the middle empty.",
  "P07-full-bleed-text|S05-mega-letter-frame":
    "P07 bleeds a band and S05 frames the corners; neither fills what the other leaves.",
  "P11-left-right|S05-mega-letter-frame":
    "P11 takes a column and S05 the corners, leaving a void down the middle.",
  "P06-stacked-dual-tone|S06-crossing-type":
    "S06's title straddles the edge of a photo BELOW it; P06's only lower photo is the footer strip, so the title would sit on the body.",
};

export function renderPS(slug: string, d: SlideData): string {
  const why = INCOMPATIBLE[slug];
  if (why !== undefined) {
    throw new Error(
      `ps: ${slug} is not a usable pairing — ${why} Pick another style for this treatment.`,
    );
  }
  const [p, s] = slug.split("|");
  const treatment = TREATMENTS[p];
  const style = STYLES[s];
  if (treatment === undefined) {
    throw new Error(
      `ps: unknown photo treatment ${JSON.stringify(p)} (from ${JSON.stringify(slug)})`,
    );
  }
  if (style === undefined) {
    throw new Error(
      `ps: unknown style example ${JSON.stringify(s)} (from ${JSON.stringify(slug)})`,
    );
  }
  return composeSlide(treatment, style, d);
}

/** Every combination the two layers can express and the catalog allows. */
export function allCombos(): string[] {
  const out: string[] = [];
  for (const p of Object.keys(TREATMENTS)) {
    for (const s of Object.keys(STYLES)) {
      const slug = `${p}|${s}`;
      if (INCOMPATIBLE[slug] === undefined) out.push(slug);
    }
  }
  return out;
}

/**
 * What a treatment needs from its SOURCE, for whoever picks the treatment.
 *
 * P11 splits the canvas into two columns and contain-fits the photo to one of
 * them, so a landscape source lands as a short strip in a tall column and the
 * type opposite it cannot fill the rest — every style opens a 300-400px void
 * there. The catalog's own examples for it are portrait ("editorial-style
 * instagram squares", "the artist + the work"). The gate will refuse the
 * landscape case; this says so before the render.
 */
export const TREATMENT_HINTS: Record<string, { portraitOnly?: boolean; photoOnly?: boolean }> = {
  "P11-left-right": { portraitOnly: true },
  // These crop or bleed: fine for key art, a violation on a poster whose own
  // title, date or venue then loses its edge (P07 lost a price line, P15 a
  // caption, P14 a headline's first letters in the audited week).
  "P02-edge-bleed": { photoOnly: true },
  "P07-full-bleed-text": { photoOnly: true },
  "P14-encircled": { photoOnly: true },
  "P15-diagonal": { photoOnly: true },
  "P16-curve": { photoOnly: true },
  // These repeat the source: P12 clips four windows through one image and cuts
  // a poster's headline mid-word at the seams; P06 lays a darkened copy under
  // the title band, so a poster's burned-in title prints twice (2026-09-28
  // batch audit, 7 slides across 4 posts).
  "P06-stacked-dual-tone": { photoOnly: true },
  "P12-grid-split": { photoOnly: true },
};

export interface SuitsOptions {
  /** The source is a poster / event card with its own burned-in text. */
  poster?: boolean;
}

/**
 * Styles that carry a slide TYPOGRAPHICALLY when the event has no usable
 * photo — the catalog's own answer for image-unusable events is a photo-light
 * pairing (`P14 × S05`, `P10 × S13`), not any style over an empty band. The
 * others centre a title and four rows in 1440px of paper and open a void the
 * gate rejects; the picker should not offer them here.
 */
export const NO_PHOTO_STYLES: ReadonlySet<string> = new Set([
  "S04-color-block",
  "S05-mega-letter-frame",
  "S06-crossing-type",
  "S13-industrial-top-text",
  "S14-dual-tone-stack",
]);

/** True when `source` is a shape this treatment is written for. */
export function treatmentSuits(
  slug: string,
  source: { w: number; h: number } | null,
  opts: SuitsOptions = {},
): boolean {
  const hint = TREATMENT_HINTS[slug];
  if (hint?.photoOnly && opts.poster === true && source !== null) return false;
  // 0.8, not 1.0: at 0.85 the column's photo still ended 263px above the
  // footer, and a square one 413px.
  if (hint?.portraitOnly && source !== null && source.w / source.h > 0.8) return false;
  return true;
}

/** True when this pairing is one the catalog would offer for `source`. */
export function comboSuits(
  slug: string,
  source: { w: number; h: number } | null,
  opts: SuitsOptions = {},
): boolean {
  const [p, st] = slug.split("|");
  if (!treatmentSuits(p, source, opts)) return false;
  if (source === null && !NO_PHOTO_STYLES.has(st)) return false;
  return true;
}

/** The pairings the catalog's own guidance rules out, with the reason. */
export function incompatibleCombos(): Record<string, string> {
  return { ...INCOMPATIBLE };
}
