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

/** Decode entities and collapse whitespace, without stripping markup. */
function decodeRun(t: string): string {
  return t
    .replace(/&#160;|&nbsp;/g, " ")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, "&")
    .replace(/[　\s]+/g, " ");
}

/** One measurable piece of a `<text>` body: its glyphs and the face they use. */
export interface TextRun {
  text: string;
  fontSize: number;
  weight: number;
  letterSpacing: number;
}

/**
 * Split a `<text>` body into runs, each with the font it actually paints in.
 *
 * WHY NOT ONE FLAT STRING. A `<tspan>` may override `font-size`, `font-weight`
 * and `letter-spacing`, and the footer CTA on every slide does: `<text fs=35
 * w=700>Visit <tspan fs=41 w=900>sgtoday.sg</tspan> for more</text>`. Measured
 * as one run at the parent's 35/700 that row came to 478px against a true
 * composed 513px — a 35px under-report, and 17px of off-centre each side under
 * `text-anchor="middle"`. Axes B and C then test a box the renderer never
 * draws, which is the estimate-nobody-measured failure this module replaced.
 *
 * Nesting is one level deep in practice (the catalog emits no nested tspans),
 * so an override resolves against the parent and does not stack.
 */
export function splitRuns(body: string, parent: Omit<TextRun, "text">): TextRun[] {
  const runs: TextRun[] = [];
  const push = (text: string, face: Omit<TextRun, "text">): void => {
    const t = decodeRun(text);
    if (t !== "") runs.push({ ...face, text: t });
  };
  let at = 0;
  for (const m of body.matchAll(/<tspan\b([^>]*)>([\s\S]*?)<\/tspan>/g)) {
    push(body.slice(at, m.index).replace(/<[^>]*>/g, ""), parent);
    const tag = `<tspan${m[1]}>`;
    push(m[2].replace(/<[^>]*>/g, ""), {
      fontSize: num(tag, "font-size", parent.fontSize),
      weight: num(tag, "font-weight", parent.weight),
      letterSpacing: num(tag, "letter-spacing", parent.letterSpacing),
    });
    at = (m.index ?? 0) + m[0].length;
  }
  push(body.slice(at).replace(/<[^>]*>/g, ""), parent);
  // Leading/trailing space on the row as a whole is not painted; interior space
  // between runs is, so only the ends are trimmed.
  if (runs.length > 0) {
    runs[0] = { ...runs[0], text: runs[0].text.replace(/^\s+/, "") };
    const last = runs.length - 1;
    runs[last] = { ...runs[last], text: runs[last].text.replace(/\s+$/, "") };
  }
  return runs.filter((r) => r.text !== "");
}

/**
 * Mean of a gradient's stop colours, keyed by its `id`.
 *
 * WHY. A gradient fill is the literal string `url(#c03bg)`, which every hex
 * test rejects — so a canvas painted `R(…, p.ink)` then `R(…, "url(#c03bg)")`
 * resolved its ground to the hex UNDERNEATH the gradient, and rows were judged
 * against a colour the viewer never sees. The mean is an approximation of a
 * ramp, not a per-row sample, which is the honest answer for a box-level
 * check; it is read from `<defs>` before the strip below discards them.
 */
function gradientStops(svgIn: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const g of svgIn.matchAll(
    /<(?:linear|radial)Gradient\b([^>]*)>([\s\S]*?)<\/(?:linear|radial)Gradient>/g,
  )) {
    const id = attr(`<g${g[1]}>`, "id");
    if (id === undefined) continue;
    const stops = [...g[2].matchAll(/<stop\b([^>]*)\/?>/g)]
      .map((m) => attr(`<stop${m[1]}>`, "stop-color"))
      .filter((c): c is string => c !== undefined && /^#[0-9a-f]{6}$/i.test(c));
    if (stops.length === 0) continue;
    const ch = stops.map((c) => [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16)));
    const mean = [0, 1, 2].map((i) => Math.round(ch.reduce((a, c) => a + c[i], 0) / ch.length));
    out.set(id, `#${mean.map((v) => v.toString(16).padStart(2, "0")).join("")}`);
  }
  return out;
}

export async function parsePlacement(svgIn: string): Promise<Placement> {
  // Gradient stops live in `<defs>`, so read them before the strip below.
  const grads = gradientStops(svgIn);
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
  /** A fill, with `url(#id)` resolved to the gradient's mean colour. */
  const fillOf = (tag: string): string | undefined => {
    const raw = attr(tag, "fill");
    const ref = raw?.match(/^url\(#([^)]+)\)$/);
    return ref === null || ref === undefined ? raw : (grads.get(ref[1]) ?? raw);
  };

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
      fill: fillOf(tag),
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
    opacity: number;
    /** The row split by face, so a tspan is measured at its own size. */
    runs: TextRun[];
  }
  const raw: RawText[] = [];
  for (const m of svg.matchAll(/<text\b([^>]*)>([\s\S]*?)<\/text>/g)) {
    const tag = `<text${m[1]}>`;
    const text = visibleText(m[2]);
    if (text === "") continue;
    const parentFace = {
      fontSize: num(tag, "font-size", 16),
      weight: num(tag, "font-weight", 400),
      letterSpacing: num(tag, "letter-spacing", 0),
    };
    raw.push({
      tag,
      text,
      runs: splitRuns(m[2], parentFace),
      family: attr(tag, "font-family") ?? "sans-serif",
      weight: num(tag, "font-weight", 400),
      fontSize: num(tag, "font-size", 16),
      anchor: attr(tag, "text-anchor") ?? "start",
      letterSpacing: num(tag, "letter-spacing", 0),
      approximate: isApproximate(tag),
      // The row's own alpha. `opacity` and `fill-opacity` both dilute the glyph
      // against whatever is under it, and the contrast guard needs to see it:
      // a 96px title at 0.55 measures 1.90:1 solid and 1.40:1 composited, so
      // reading only the hex passed a row the viewer cannot read.
      opacity: num(tag, "opacity", 1) * num(tag, "fill-opacity", 1),
      // `writing-mode="tb"` / `vertical-rl` turns the row into a column, which
      // transposes the box. Measuring it as a row put a 3-glyph vertical label
      // 120px wide and 44px past the canvas edge on rednote/tech event-4.
      vertical: /^(tb|tb-rl|vertical-(rl|lr))$/.test(attr(tag, "writing-mode") ?? ""),
    });
  }

  const stacks = new Map<string, { family: string; weight: number }>();
  for (const t of raw) {
    stacks.set(`${t.family}|${t.weight}`, { family: t.family, weight: t.weight });
    // A tspan may promote the weight (the CTA's url goes 700 → 900), and an
    // uncalibrated face would measure on another face's metrics.
    for (const r of t.runs)
      stacks.set(`${t.family}|${r.weight}`, { family: t.family, weight: r.weight });
  }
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
        fill: fillOf(t.tag),
        opacity: t.opacity,
        isBackground: false,
        approximate: t.approximate,
      });
      continue;
    }

    // Sum of the runs, each at its own face — not the flattened string at the
    // parent's. `splitRuns` returns a single parent-faced run for a plain row,
    // so a row with no tspan measures exactly as it did.
    const w = t.runs.reduce(
      (acc, r) =>
        acc +
        measureTextExact(r.text, r.fontSize, {
          family: t.family,
          weight: r.weight,
          letterSpacing: r.letterSpacing,
        }),
      0,
    );
    const x = t.anchor === "middle" ? anchorX - w / 2 : t.anchor === "end" ? anchorX - w : anchorX;
    const rowFs = Math.max(t.fontSize, ...t.runs.map((r) => r.fontSize));
    elements.push({
      kind: "text",
      x,
      // The tallest run sets the line box: a promoted url is 6px larger than
      // the verb around it and pokes out of a parent-sized box.
      y: baseline - rowFs * ASCENDER,
      w,
      h: rowFs * LINE_BOX,
      baseline,
      fontSize: t.fontSize,
      text: t.text,
      fill: fillOf(t.tag),
      opacity: t.opacity,
      isBackground: false,
      approximate: t.approximate,
    });
  }

  return { width, height, elements };
}
