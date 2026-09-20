// Measurement the style examples share. NOT chrome.
//
// The catalog's line is that two slides "can both satisfy 'footer carries
// sgtoday.sg' while one renders the footer as a dark pill in the bottom-left
// and the other as a typographic strip running the full canvas bottom" — the
// constraint is shared, the FORM is not. So what lives here is arithmetic and
// the one hard colour rule; every visual decision stays in the style.
import { escapeXml, wrapByWidth, lineGap } from "../render-harness.js";
import { fitFontSizeExact, measureTextExact } from "../text-metrics.js";
import {
  accentedReadableFill,
  contrastRatio,
  pickReadableFill,
  MIN_CONTRAST_LARGE,
  MIN_CONTRAST_CTA_URL,
} from "../contrast.js";
import { HERO_TITLE_MIN_PX } from "../render-kit.js";
import type { Rect, SlideData } from "./contract.js";

export interface FittedText {
  lines: string[];
  fontSize: number;
  /** Baselines, already inside the band. */
  baselines: number[];
  /** Where the block ends, for whatever follows it. */
  bottom: number;
}

/**
 * Largest size at which `text` fits `band`, wrapped, with baselines.
 *
 * Shrinks to fit and never truncates; if the band cannot hold the wrapped text
 * even at the floor, the caller gets more lines than the band is tall and must
 * decide what to drop — which is the rubric's remedy ("drop chrome, not type").
 */
export function fitBlock(
  text: string,
  band: Rect,
  opts: { family: string; weight: number; letterSpacing?: number },
  startPx: number,
  minPx: number = HERO_TITLE_MIN_PX,
  leading = 1.4,
): FittedText {
  const fontSize = fitFontSizeExact(text, band.w, startPx, minPx, opts);
  const lines = wrapByWidth(text, fontSize, band.w, opts);
  const baselines: number[] = [];
  let y = band.y + fontSize * 0.84;
  for (let i = 0; i < lines.length; i += 1) {
    baselines.push(y);
    if (i < lines.length - 1) y += lineGap(fontSize, leading);
  }
  return { lines, fontSize, baselines, bottom: y + fontSize * 0.3 };
}

/** Baselines for a stack of same-size rows starting at `top`. */
export function stackRows(top: number, fontSize: number, count: number, leading = 1.4): number[] {
  const out: number[] = [];
  let y = top + fontSize;
  for (let i = 0; i < count; i += 1) {
    out.push(y);
    y += lineGap(fontSize, leading);
  }
  return out;
}

/** Readable fill for `fg` over `bg`, from the slide's own palette. */
export function fill(d: SlideData, fg: string, bg: string, min = MIN_CONTRAST_LARGE): string {
  const p = d.palette;
  return pickReadableFill(fg, bg, [p.ink, p.brand, p.accent, p.paper], min);
}

/**
 * The `sgtoday.sg` accent.
 *
 * A HARD structural rule, not a stylistic option: the URL token must differ in
 * colour from the verb around it and clear 7:1 against the footer's background.
 * The style owns the footer's SHAPE; it does not get to opt out of this.
 */
export function urlFill(d: SlideData, bg: string): string {
  const p = d.palette;
  // `accentedReadableFill`, NOT `pickReadableFill`. The latter can only return a
  // candidate from the list it was given, so when the accent cannot clear 7:1
  // the best distinct option is flat ink — the same colour as the verb beside
  // it, which silently voids the rule. An independent audit found 14 of 17
  // slides in one post with `fill="#2a1a3a"` on both the verb and the URL.
  // `accentedReadableFill` blends toward the extreme until it clears the floor,
  // so the accent hue survives. It was written for this in September and this
  // module simply was not calling it.
  // The extreme to blend toward is whichever of ink and paper reads better on
  // THIS background: S02's ribbon and S14's graded block set the CTA on brand
  // or ink, where blending toward ink converges on an unreadable colour.
  const extreme = contrastRatio(p.ink, bg) >= contrastRatio(p.paper, bg) ? p.ink : p.paper;
  return accentedReadableFill(p.accent, extreme, bg, MIN_CONTRAST_CTA_URL);
}

/** The three body rows every slide carries, as strings. */
export function metaRows(d: SlideData): string[] {
  // Both fall back to the same placeholder when the source has neither, and
  // joining them blindly printed "详情见官网 · 详情见官网" on a shipped slide.
  const meta = d.venue === d.price ? d.venue : `${d.venue} · ${d.price}`;
  return [d.schedule, meta, ...d.bullets];
}

export { escapeXml, wrapByWidth, lineGap, measureTextExact, fitFontSizeExact };

/**
 * A downward cursor through a band.
 *
 * The bands a treatment hands over are FIXED regions, while what a style puts
 * in them is data-sized: a two-bullet event fills far less than a four-bullet
 * one, and a kicker above a title needs the title to start lower. Laying either
 * out against a constant y is what produced, across the first cut of these
 * styles, a kicker overlapping its own title on 15 combinations and a body row
 * overlapping the footer on 16.
 *
 * This is arithmetic only — it hands back baselines and knows nothing about
 * what gets drawn at them, so two styles using it still look nothing alike.
 */
export class Flow {
  private y: number;
  readonly x: number;
  readonly w: number;
  private readonly limit: number;

  constructor(band: Rect, limit?: number) {
    this.y = band.y;
    this.x = band.x;
    this.w = band.w;
    this.limit = limit ?? band.y + band.h;
  }

  /** Baseline for one row of `fontSize`, then advance past it. */
  row(fontSize: number, leading = 1.4): number {
    const baseline = this.y + fontSize * 0.84;
    this.y = baseline + lineGap(fontSize, leading) - fontSize * 0.84;
    return baseline;
  }

  /** Baselines for a fitted block, then advance past the whole block. */
  block(f: FittedText, leading = 1.4): number[] {
    const out: number[] = [];
    for (let i = 0; i < f.lines.length; i += 1) out.push(this.row(f.fontSize, leading));
    return out;
  }

  /** Insert bare space. */
  gap(px: number): void {
    this.y += px;
  }

  /** Jump to `y` if that is further down; never backwards. */
  advanceTo(y: number): void {
    if (y > this.y) this.y = y;
  }

  get cursor(): number {
    return this.y;
  }

  /** How much of the band is still unused — negative means it overflowed. */
  get remaining(): number {
    return this.limit - this.y;
  }
}

/**
 * Fit a block to a width without placing it; the caller's `Flow` places it.
 *
 * Separate from `fitBlock` because a style that flows its content cannot know
 * the block's y until the rows above it have been laid out.
 */
export function measureBlock(
  text: string,
  width: number,
  opts: { family: string; weight: number; letterSpacing?: number },
  startPx: number,
  minPx: number = HERO_TITLE_MIN_PX,
): FittedText {
  const fontSize = fitFontSizeExact(text, width, startPx, minPx, opts);
  return { lines: wrapByWidth(text, fontSize, width, opts), fontSize, baselines: [], bottom: 0 };
}
