// The contract between a committed P×S renderer and the weekly data.
//
// **What this is and is not.** The deprecated `LAYOUTS` module failed because
// it was 17 fixed chassis: each slide dropped its content into the same
// element positions, and the carousels came out visibly templated. The bet here
// is different in two ways, and both have to hold or this is LAYOUTS again:
//
//  1. **The space is larger.** 16 photo treatments × 14 style examples = 224
//     combinations, of which one real week used 69. A carousel drawing from 69
//     structures does not read as one template the way 17 did.
//  2. **Structure is derived, not fixed.** A combo that only substitutes
//     strings into constant coordinates IS a chassis. Every renderer here must
//     let the DATA move the geometry — the source photo's aspect decides its
//     frame, the title's line count decides where the next block starts, the
//     bullet count decides the lower band. `__tests__/combos.test.ts` asserts
//     this per combo, because it is the property that separates this from the
//     thing that already failed once.
//
// What stays variable per run is the choice of combo and the data. What stops
// being rewritten weekly is the drawing.
import type { MeasureOptions } from "../text-metrics.js";

export interface ComboPalette {
  paper: string;
  ink: string;
  brand: string;
  accent: string;
}

export interface ComboPhoto {
  /** `data:` URI, ready for `<image href>`. */
  href: string;
  /** Source pixel dimensions — the frame is derived from these, never guessed. */
  w: number;
  h: number;
}

/**
 * Everything a slide varies by. A combo renderer receives this and nothing
 * else; anything it needs that is not here is a field this interface is missing,
 * not a constant to hardcode.
 */
export interface SlideData {
  index: number;
  total: number;
  /** Chinese display title. */
  titleZh: string;
  /** Latin title, for the bilingual pairing every slide must carry. */
  titleLatin: string;
  /** Category / theme word for the kicker. */
  kicker: string;
  /** e.g. `周三 · 下午7:30`. */
  schedule: string;
  /** Chinese venue, or `详情见官网` when the source has none. */
  venue: string;
  /** Price string from Phase A's `price_fact`, never re-derived. */
  price: string;
  /** Editorial body lines — the slide must carry event-specific copy. */
  bullets: string[];
  photo: ComboPhoto | null;
  palette: ComboPalette;
  canvas: { w: number; h: number };
}

/** Font stacks the caller must pass to `calibrateFamily` before rendering. */
export interface ComboStack extends MeasureOptions {
  family: string;
  weight: number;
}

export interface Combo {
  /** Catalog slug, e.g. `P10-centered|S13-industrial-top-text`. */
  slug: string;
  /**
   * Stacks this renderer measures in. Declared rather than discovered because
   * `calibrateFamily` is async and the renderer is not — the caller calibrates
   * up front, once per process, and the renderer then measures synchronously.
   */
  stacks: ComboStack[];
  render: (d: SlideData) => string;
}
