// Layer 1 of the catalog: where the photo sits. Pure geometry, no drawing.
//
// This is the part of a P×S renderer that has one right answer. Each catalog
// entry states a "Frame ratio rule" — P01 matches the source's aspect so
// `contain` yields zero crop AND zero letterbox, P10 caps a centred frame at
// 70% of either axis, P07 bleeds at least two edges. Those are arithmetic, and
// the 2026-09 batch shows what happens when each renderer restates them: a
// 560x1440 bleed column given a 1.51 landscape source contain-fit to 560x371
// and left 1069px of the column empty, which the independent audit flagged as a
// dead band. The frame has to come from the source, never from the canvas.
//
// Layer 2 (the style) stays per-combo, because that is the half the catalog
// says must not be reducible to a palette swap.
import { containRect, type Rect, type Size } from "../render-harness.js";

/** P10's cap: a centred frame may not exceed this fraction of either axis. */
const CENTRED_MAX = 0.7;
/** Above this source aspect a bleed treatment takes the top; below it, a side. */
export const WIDE_ASPECT = 1.35;

export interface Canvas {
  w: number;
  h: number;
}

/**
 * P01 — Flat. One photo in an inset frame, generous space around it.
 *
 * `available` is the band the caller has left after its own type; the returned
 * rect is the largest zero-crop fit inside it, so a wide source yields a short
 * frame and a square one a tall narrow frame. The leftover is the caller's to
 * fill deliberately, not a gap to leave blank.
 */
export function p01Flat(available: Rect, source: Size): Rect {
  return containRect(available, source);
}

/**
 * P10 — Centered. Contain-fit inside a frame capped at 70% of the canvas,
 * horizontally centred, with the caller's bands above and below.
 */
export function p10Centered(available: Rect, source: Size, canvas: Canvas): Rect {
  const box: Rect = {
    x: available.x,
    y: available.y,
    w: Math.min(available.w, canvas.w * CENTRED_MAX),
    h: Math.min(available.h, canvas.h * CENTRED_MAX),
  };
  box.x = (canvas.w - box.w) / 2;
  return containRect(box, source);
}

export interface BleedResult {
  /** The band the photo covers, edge to edge — draw with `slice`. */
  band: Rect;
  /** What is left for type, already inset by `pad`. */
  typeZone: Rect;
  /** Whether the photo took the top (wide source) or a side (tall/square). */
  orientation: "top" | "side";
}

/**
 * P02 / P07 — Edge-bleed. The photo touches at least two canvas edges.
 *
 * **Which edges is decided by the source**, because that is the one structural
 * fork a bleed offers: a wide banner takes the top and leaves a bottom block,
 * a square or tall source takes a side and leaves a column. A fixed choice here
 * is what turns a treatment into a chassis.
 */
export function edgeBleed(source: Size, canvas: Canvas, pad = 56, share = 0.56): BleedResult {
  const wide = source.w / source.h >= WIDE_ASPECT;
  if (wide) {
    const h = Math.round(canvas.h * share);
    return {
      band: { x: 0, y: 0, w: canvas.w, h },
      typeZone: { x: pad, y: h + pad, w: canvas.w - pad * 2, h: canvas.h - h - pad * 2 },
      orientation: "top",
    };
  }
  const w = Math.round(canvas.w * (1 - share) + 60);
  return {
    band: { x: canvas.w - w, y: 0, w, h: canvas.h },
    typeZone: { x: pad, y: pad, w: canvas.w - w - pad * 2, h: canvas.h - pad * 2 },
    orientation: "side",
  };
}

/**
 * P14 — Encircled. Type wraps a small centred photo; used for events whose
 * image is weak, where the catalog routes image-unusable slides.
 *
 * The circle's diameter is a fraction of the canvas rather than of the source,
 * because the treatment's point is a uniform medallion — but the photo inside
 * is still contain-fit, so a non-square source letterboxes inside the circle
 * instead of being cropped to it.
 */
export function p14Encircled(
  canvas: Canvas,
  source: Size,
  diameterFrac = 0.42,
): {
  circle: { cx: number; cy: number; r: number };
  photo: Rect;
} {
  const d = Math.round(Math.min(canvas.w, canvas.h) * diameterFrac);
  const cx = canvas.w / 2;
  const cy = Math.round(canvas.h * 0.46);
  const photo = containRect({ x: cx - d / 2, y: cy - d / 2, w: d, h: d }, source);
  return { circle: { cx, cy, r: d / 2 }, photo };
}
