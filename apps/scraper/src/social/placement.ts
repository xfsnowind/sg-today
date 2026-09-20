// Recover where every element was drawn, from the SVG the renderer produces.
//
// **Why parse the SVG instead of having the renderer register placements.** The
// obvious design is a `place()` helper the renderer calls per element, building
// a manifest as it goes. That manifest only ever contains what the renderer
// remembered to register, so an element it forgot is invisible to every check
// downstream — the exact opposite of what a gate is for. The SVG string is the
// artefact that gets rasterised and shipped, so it is the only description that
// cannot be incomplete.
//
// **Why this is worth having at all.** Four of the six audit axes are geometry:
// font-size floors (A), collisions (B), empty space (C) and line-height (F).
// Today they are judged by an agent looking at a JPG, which cannot see a
// sub-pixel line-height violation and — as the 2026-09 batch showed — cannot
// reliably see a dead half-column either: `image-lint`'s `maxFlatBand` scans
// full-canvas-width rows, so a 437x661 empty right column on
// rednote/live-music event-3 passed the gate and survived three fix rounds.
// Computed from placement, that column is arithmetic.
//
// **What this pipeline's SVG looks like**, measured across 23 shipped slides
// (rednote/tech and rednote/live-music): 76 `<text>`, 38 `<rect>`, 6 `<image>`,
// 13 `<tspan>`, 2 `<line>`, and — importantly — zero `<g>` nesting, zero
// translate, zero scale, and a handful of `rotate` on photo strips. Coordinates
// are absolute, which is what makes a regex-level parse sound here rather than
// a full SVG engine. Rotated elements are flagged `approximate` instead of
// being given a box this parser did not actually compute.
import { measureTextExact, calibrateFamily } from "./text-metrics.js";

export type ElementKind = "text" | "rect" | "image" | "line" | "other";

export interface PlacedElement {
  kind: ElementKind;
  /** Bounding-box left edge, with `text-anchor` already resolved. */
  x: number;
  /** Bounding-box top edge. For text this is the baseline minus the ascender. */
  y: number;
  w: number;
  h: number;
  /**
   * Text baseline, kept separately because line-height is a baseline-to-
   * baseline measure. Deriving it from box tops folds in the font-size
   * difference between adjacent rows and misreports the spacing — it put the
   * `slide-short-body` bullets at 1.29x when their real stride is 1.40x.
   */
  baseline?: number;
  fontSize?: number;
  text?: string;
  fill?: string;
  opacity?: number;
  /** A rect covering ~the whole canvas: paper, not content. */
  isBackground: boolean;
  /** A transform this parser does not resolve, so the box is not exact. */
  approximate: boolean;
}

export interface Placement {
  width: number;
  height: number;
  elements: PlacedElement[];
}

/** Fraction of the canvas a rect must cover to count as the background. */
const BACKGROUND_COVERAGE = 0.9;
/** Ascender fraction of the font size, for turning a baseline into a box top. */
const ASCENDER = 0.85;
/** Box height as a multiple of font size — one line, ascender to descender. */
const LINE_BOX = 1.2;

/**
 * Whether this element's box is not what it draws.
 *
 * `transform` moves or rotates it; `clip-path` hides part of it. Either way the
 * attributes no longer describe the visible geometry, and a wrong box in a gate
 * is worse than a missing one — S06-crossing-type draws its title twice at one
 * baseline, clipped to opposite sides of a seam, and without this the collision
 * axis reports a 936x86px overlap of that title with itself.
 */
function isApproximate(tag: string): boolean {
  return attr(tag, "transform") !== undefined || attr(tag, "clip-path") !== undefined;
}

function attr(tag: string, name: string): string | undefined {
  const m = tag.match(new RegExp(`\\b${name}\\s*=\\s*("([^"]*)"|'([^']*)')`));
  if (m === null) return undefined;
  return m[2] ?? m[3];
}

function num(tag: string, name: string, fallback: number): number {
  const raw = attr(tag, name);
  if (raw === undefined) return fallback;
  const v = Number.parseFloat(raw);
  return Number.isFinite(v) ? v : fallback;
}

/** Visible text of a `<text>` body, with tspans flattened and entities decoded. */
function visibleText(body: string): string {
  return body
    .replace(/<[^>]*>/g, "")
    .replace(/&#160;|&nbsp;/g, " ")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, "&")
    .replace(/[　\s]+/g, " ")
    .trim();
}

export async function parsePlacement(svgIn: string): Promise<Placement> {
  // Nothing inside `<defs>` is painted. A clipPath's `<rect>` was being
  // measured as a full-width content rect, and one covering the canvas top
  // hid a 580px void from the C axis on a shipped-quality slide.
  const svg = svgIn.replace(/<defs\b[\s\S]*?<\/defs>/g, "");
  const root = svg.match(/<svg\b[^>]*>/);
  if (root === null) throw new Error("placement: no <svg> root element");
  const width = num(root[0], "width", 0);
  const height = num(root[0], "height", 0);
  if (!(width > 0) || !(height > 0)) {
    throw new Error(`placement: <svg> has no usable width/height (${width}x${height})`);
  }

  const elements: PlacedElement[] = [];

  for (const m of svg.matchAll(/<(rect|image|line)\b([^>]*?)\/?>/g)) {
    const kind = m[1] as "rect" | "image" | "line";
    const tag = m[0];
    const approximate = isApproximate(tag);
    if (kind === "line") {
      const x1 = num(tag, "x1", 0);
      const y1 = num(tag, "y1", 0);
      const x2 = num(tag, "x2", 0);
      const y2 = num(tag, "y2", 0);
      elements.push({
        kind,
        x: Math.min(x1, x2),
        y: Math.min(y1, y2),
        // A hairline still occupies a row; zero would make it vanish from any
        // coverage test.
        w: Math.max(1, Math.abs(x2 - x1)),
        h: Math.max(1, Math.abs(y2 - y1)),
        isBackground: false,
        approximate,
      });
      continue;
    }
    const w = num(tag, "width", 0);
    const h = num(tag, "height", 0);
    elements.push({
      kind,
      x: num(tag, "x", 0),
      y: num(tag, "y", 0),
      w,
      h,
      fill: attr(tag, "fill"),
      opacity: num(tag, "opacity", 1),
      isBackground: kind === "rect" && w * h >= BACKGROUND_COVERAGE * width * height,
      approximate,
    });
  }

  // Text needs a width, and a width needs the measurement — so every font stack
  // on the slide gets calibrated first. `calibrateFamily` caches per process, so
  // a whole post costs one set of probes per distinct stack.
  interface RawText {
    tag: string;
    text: string;
    family: string;
    weight: number;
    fontSize: number;
    anchor: string;
    letterSpacing: number;
    approximate: boolean;
    vertical: boolean;
  }
  const raw: RawText[] = [];
  for (const m of svg.matchAll(/<text\b([^>]*)>([\s\S]*?)<\/text>/g)) {
    const tag = `<text${m[1]}>`;
    const text = visibleText(m[2]);
    if (text === "") continue;
    raw.push({
      tag,
      text,
      family: attr(tag, "font-family") ?? "sans-serif",
      weight: num(tag, "font-weight", 400),
      fontSize: num(tag, "font-size", 16),
      anchor: attr(tag, "text-anchor") ?? "start",
      letterSpacing: num(tag, "letter-spacing", 0),
      approximate: isApproximate(tag),
      // `writing-mode="tb"` / `vertical-rl` turns the row into a column, which
      // transposes the box. Measuring it as a row put a 3-glyph vertical label
      // 120px wide and 44px past the canvas edge on rednote/tech event-4.
      vertical: /^(tb|tb-rl|vertical-(rl|lr))$/.test(attr(tag, "writing-mode") ?? ""),
    });
  }

  const stacks = new Map<string, { family: string; weight: number }>();
  for (const t of raw)
    stacks.set(`${t.family}|${t.weight}`, { family: t.family, weight: t.weight });
  for (const { family, weight } of stacks.values()) {
    await calibrateFamily(family, { weight });
  }

  for (const t of raw) {
    const baseline = num(t.tag, "y", 0);
    const anchorX = num(t.tag, "x", 0);

    if (t.vertical) {
      // A column: one glyph wide, one advance per glyph tall, and the letter-
      // spacing accumulates DOWN rather than across.
      const glyphs = [...t.text].length;
      const h = glyphs * t.fontSize + Math.max(0, glyphs - 1) * t.letterSpacing;
      const w = t.fontSize;
      const top =
        t.anchor === "middle"
          ? baseline - h / 2
          : t.anchor === "end"
            ? baseline - h
            : baseline - t.fontSize * ASCENDER;
      elements.push({
        kind: "text",
        // `x` is the column's centre line for vertical text.
        x: anchorX - w / 2,
        y: top,
        w,
        h,
        baseline,
        fontSize: t.fontSize,
        text: t.text,
        fill: attr(t.tag, "fill"),
        isBackground: false,
        approximate: t.approximate,
      });
      continue;
    }

    const w = measureTextExact(t.text, t.fontSize, {
      family: t.family,
      weight: t.weight,
      letterSpacing: t.letterSpacing,
    });
    const x = t.anchor === "middle" ? anchorX - w / 2 : t.anchor === "end" ? anchorX - w : anchorX;
    elements.push({
      kind: "text",
      x,
      y: baseline - t.fontSize * ASCENDER,
      w,
      h: t.fontSize * LINE_BOX,
      baseline,
      fontSize: t.fontSize,
      text: t.text,
      fill: attr(t.tag, "fill"),
      isBackground: false,
      approximate: t.approximate,
    });
  }

  return { width, height, elements };
}
