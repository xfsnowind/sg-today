// What a slide varies BY — the data half of the two-layer model.
//
// A photo treatment turns this plus a canvas into geometry; a style example
// turns that geometry plus this into drawing. Anything a renderer needs that is
// not here is a field this interface is missing, not a constant to hardcode.
//
// The per-combo library this replaced needed one file per `P×S` pairing — 69
// for the combinations one real week used, 210 for the cross product of the
// layers it drew from. Splitting the two layers apart needs 29 functions and
// covers all of them.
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
  /**
   * Which language the chrome speaks. RedNote is `zh`, Instagram / Facebook /
   * Threads are `en` — the slide's own copy arrives already in that language,
   * but the CTA verb and any style's fixed wording come from here. Hardcoding
   * 详情请访问 meant every Instagram slide would have shipped with a Chinese
   * call to action.
   */
  locale: "zh" | "en";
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
  /**
   * The photo is a programme poster or event card with its own title burned
   * in (NLB, Eventbrite, Meetup…). Treatments keep the type clear of its top
   * edge and refuse to crop it; styles set the headline smaller so the poster's
   * own title is not stamped twice. Audits found the double stamp on 9 of 14
   * slides of one post, under both the old and the new pipeline.
   */
  poster?: boolean;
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
