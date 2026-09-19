// The two-layer catalog, as two layers of code.
//
// `_shared/single-image-templates.md` is explicit that a slide is `P0n × S0m`
// — "two independent layers that you combine, not pick one of". One real week
// used **69 distinct combinations across 199 slides, drawn from 15 photo
// treatments and 14 style examples**. Writing a file per combination needs 69
// of them (224 for the full catalog); writing a function per LAYER needs 29 and
// covers every combination, including the ones that week did not happen to use.
//
// The split follows the catalog's own division of labour:
//
//   Photo treatment (P) — "How does the source photo sit in the canvas? Whole?
//   Sliced? Bleeding off-edge? Mirrored?" It owns geometry and nothing else,
//   and each entry states a "Frame ratio rule" that is pure arithmetic.
//
//   Style example (S) — "What's the look — typography, palette, decorative
//   stickers, footer style?" It owns drawing, and the catalog warns that a slide
//   re-skinnable "from S04 to S13 by only changing colour values" has not
//   honoured its style example. So S receives slots, not a canvas.
import type { Rect, Size } from "../render-harness.js";
import type { SlideData } from "./slide-data.js";

export type { Rect, Size };
export type { SlideData };

export interface PlacedPhoto {
  rect: Rect;
  /**
   * `meet` is the zero-crop rule and the default. `slice` is legitimate ONLY
   * where the treatment's definition requires the photo to reach a canvas edge
   * (P02, P07) — there the crop is the instruction, not a violation.
   */
  fit: "meet" | "slice";
  /** SVG transform, e.g. a tilt. Kept separate so the box stays readable. */
  transform?: string;
  /** `clip-path` attribute value, for strips, circles and curves. */
  clip?: string;
  /** Opacity, for the stacked/duotone treatments that fade one copy. */
  opacity?: number;
}

/** Where the style example may put type, given what the treatment did. */
export interface TypeBands {
  /** The headline zone. */
  title: Rect;
  /** Editorial body / schedule / meta. */
  body: Rect;
  /** The footer strip's zone. */
  footer: Rect;
}

export interface Slots {
  photos: PlacedPhoto[];
  bands: TypeBands;
  /**
   * True when the type bands overlap a photo, so the style must reverse its
   * colours or lay a scrim. Bleed and full-canvas treatments set it.
   */
  overPhoto: boolean;
  /** `<defs>` the treatment needs (clip paths). Emitted before the photos. */
  defs: string;
}

/**
 * A photo treatment: canvas + source dimensions -> geometry.
 *
 * `source` is null when the event has no usable image. A treatment that cannot
 * exist without one (P07 IS the bleed) returns no photos and leaves the bands
 * covering the canvas, so the style can carry the slide typographically.
 */
export type PhotoTreatment = (canvas: Size, source: Size | null, d: SlideData) => Slots;

/**
 * A style example: slots + data -> drawing, split by z-order.
 *
 * `under` is painted beneath the photos (colour blocks, tints, paper), `over`
 * on top (type, stickers, footer). Two layers rather than one because S04's
 * saturated block sits behind its photo while its reversed type sits in front.
 */
export type StyleExample = (slots: Slots, d: SlideData) => { under: string; over: string };

function photoSvg(p: PlacedPhoto, href: string): string {
  const attrs = [
    `x="${p.rect.x.toFixed(1)}"`,
    `y="${p.rect.y.toFixed(1)}"`,
    `width="${p.rect.w.toFixed(1)}"`,
    `height="${p.rect.h.toFixed(1)}"`,
    `href="${href}"`,
    `preserveAspectRatio="xMidYMid ${p.fit}"`,
  ];
  if (p.clip !== undefined) attrs.push(`clip-path="${p.clip}"`);
  if (p.opacity !== undefined) attrs.push(`opacity="${p.opacity}"`);
  const img = `<image ${attrs.join(" ")}/>`;
  return p.transform === undefined ? img : `<g transform="${p.transform}">${img}</g>`;
}

/**
 * Compose one slide from a treatment and a style.
 *
 * Z-order is fixed here rather than left to either layer: paper, the style's
 * `under`, the photos, then the style's `over`. A layer that needed to break
 * that order would be reaching into the other one's job.
 */
export function composeSlide(treatment: PhotoTreatment, style: StyleExample, d: SlideData): string {
  const { w: W, h: H } = d.canvas;
  const source = d.photo === null ? null : { w: d.photo.w, h: d.photo.h };
  const slots = treatment({ w: W, h: H }, source, d);
  const { under, over } = style(slots, d);
  const photos =
    d.photo === null
      ? ""
      : slots.photos.map((p) => photoSvg(p, (d.photo as { href: string }).href)).join("");
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">` +
    `<rect x="0" y="0" width="${W}" height="${H}" fill="${d.palette.paper}"/>` +
    slots.defs +
    under +
    photos +
    over +
    `</svg>`
  );
}
