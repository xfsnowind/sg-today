// Geometric self-check for one rendered slide, runnable BEFORE the JPG is kept.
//
// Four of the six audit axes are geometry, and today they are judged by an agent
// looking at a finished JPG. That works for some of them and not for others:
//
// - It cannot see a sub-pixel line-height violation at all. Three shipped slides
//   are set at 1.37-1.38x against a 1.40x floor — under a pixel of difference
//   per line, invisible to any eye, and a one-line fix at render time.
// - It could not see a dead half-column. `image-lint`'s `maxFlatBand` scans
//   full-canvas-width rows, so the 437x661 empty right column on
//   rednote/live-music event-3 passed every gate and survived three fix rounds.
// - It caught collisions only after the fact, once an agent had already spent a
//   render pass producing them.
//
// Running this inside the renderer turns those into an in-process retry that
// costs nothing, instead of a render → audit → fix → re-audit cycle.
//
// **What this deliberately does NOT do.** Axes D (spacing rhythm) and E
// (salience of title / schedule / URL) are not computable from placement, and
// the report stays silent about them rather than implying they were checked. The
// independent human-eye audit is still required — this only removes the part of
// its work that is arithmetic.
import { parsePlacement, type PlacedElement } from "./placement.js";
import { MIN_LINE_HEIGHT, HERO_TITLE_MIN_PX, HERO_TITLE_LATIN_MIN_PX } from "./render-kit.js";
import { blend, contrastRatio } from "./contrast.js";

export type Axis = "A" | "B" | "C" | "F";
export type Severity = "fail" | "advisory";

export interface SlideFinding {
  axis: Axis;
  severity: Severity;
  message: string;
  box?: { x: number; y: number; w: number; h: number };
  label?: string;
}

export interface LintSlideOptions {
  /** Name carried into every finding, e.g. "event-3". */
  label?: string;
}

/**
 * Smallest font size that is readable at all on a 1080-wide canvas.
 *
 * The rubric's floors are per ROLE (hero title 72, schedule 40) and an SVG
 * carries no roles, so inferring "this row is the schedule" would be guessing.
 * This is the role-free assertion: below roughly 20px, a row is not type, it is
 * texture. Shipped slides run 24px at the smallest.
 */
const ABSOLUTE_MIN_PX = 20;
/** Below this contrast against its ground a row is invisible, not type. */
const INVISIBLE_BELOW = 1.5;

/** Axis C's written ceiling: a full-width empty band may not exceed H/6. */
const BAND_CEILING_DIVISOR = 6;
/** How much of the canvas width an empty rect must span to count as a band. */
const FULL_WIDTH_FRACTION = 0.95;
/**
 * Only body type is held to `MIN_LINE_HEIGHT`; display tightens by design.
 *
 * Exported because `render-harness.lineGap` must refuse exactly what this
 * enforces and nothing more — when the two disagreed, the helper threw on
 * display leading the gate was happy to pass, leaving the renderer no option
 * but to hand-roll the stride.
 */
export const BODY_MAX_PX = 40;
/** Baselines further apart than this multiple are separate blocks, not lines. */
const SAME_BLOCK_MAX = 2.2;
/** Adjacent rows differing more than this in size are not one block. */
const SAME_SIZE_TOLERANCE = 0.25;
/** Horizontal bite below this is a rounding artefact, not a collision. */
const COLLISION_MIN_W = 4;
/** Vertical bite as a fraction of line height before it reads as a collision. */
const COLLISION_MIN_H_FRACTION = 0.35;
/** CJK range, to pick the right hero floor for the largest row. */
const CJK = /[⺀-鿿豈-﫿＀-￯]/;

const isContent = (e: PlacedElement): boolean => !e.isBackground && e.w > 0 && e.h > 0;

interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

function intersect(a: Rect, b: Rect): Rect | null {
  const x = Math.max(a.x, b.x);
  const y = Math.max(a.y, b.y);
  const w = Math.min(a.x + a.w, b.x + b.w) - x;
  const h = Math.min(a.y + a.h, b.y + b.h) - y;
  return w > 0 && h > 0 ? { x, y, w, h } : null;
}

/**
 * Largest axis-aligned rectangle no content element covers.
 *
 * Solved on the grid the element edges induce — a slide carries ~15 elements, so
 * the grid is tiny and the answer is exact rather than sampled. A pixel scan is
 * the alternative and it does not work: a 2D flat-region scan over 207 shipped
 * slides flagged 63% of them at any threshold that caught the two known-bad
 * ones, because large flat areas are what this design language is made of.
 * "Nothing was placed here" is the defect; "this area is flat" is not.
 */
function largestEmptyRect(boxes: Rect[], width: number, height: number): Rect {
  const xs = [...new Set([0, width, ...boxes.flatMap((b) => [b.x, b.x + b.w])])]
    .filter((v) => v >= 0 && v <= width)
    .sort((a, b) => a - b);
  const ys = [...new Set([0, height, ...boxes.flatMap((b) => [b.y, b.y + b.h])])]
    .filter((v) => v >= 0 && v <= height)
    .sort((a, b) => a - b);

  const nx = xs.length - 1;
  const ny = ys.length - 1;
  let best: Rect = { x: 0, y: 0, w: 0, h: 0 };
  if (nx < 1 || ny < 1) return best;

  const up = new Float64Array(nx);
  for (let j = 0; j < ny; j += 1) {
    const rowH = ys[j + 1] - ys[j];
    const cy = (ys[j] + ys[j + 1]) / 2;
    for (let i = 0; i < nx; i += 1) {
      const cx = (xs[i] + xs[i + 1]) / 2;
      const covered = boxes.some(
        (b) => cx >= b.x && cx <= b.x + b.w && cy >= b.y && cy <= b.y + b.h,
      );
      up[i] = covered ? 0 : up[i] + rowH;
    }
    // Largest rectangle in a histogram whose bars have unequal real widths.
    const stack: Array<{ x0: number; h: number }> = [];
    for (let i = 0; i <= nx; i += 1) {
      const h = i < nx ? up[i] : 0;
      const edge = xs[i] ?? width;
      let startX = edge;
      while (stack.length > 0 && stack[stack.length - 1].h >= h) {
        const top = stack.pop() as { x0: number; h: number };
        const w = edge - top.x0;
        if (w * top.h > best.w * best.h) {
          best = { x: top.x0, y: ys[j + 1] - top.h, w, h: top.h };
        }
        startX = top.x0;
      }
      if (h > 0) stack.push({ x0: startX, h });
    }
  }
  return best;
}

export async function lintSlide(svg: string, opts: LintSlideOptions = {}): Promise<SlideFinding[]> {
  const { width, height, elements } = await parsePlacement(svg);
  const findings: SlideFinding[] = [];
  const add = (axis: Axis, severity: Severity, message: string, box?: Rect): void => {
    findings.push({
      axis,
      severity,
      message,
      ...(box === undefined ? {} : { box }),
      ...(opts.label === undefined ? {} : { label: opts.label }),
    });
  };

  const texts = elements.filter((e) => e.kind === "text");

  // ── A — readability floor, and a hero somewhere on the slide ──────────────
  for (const t of texts) {
    if ((t.fontSize ?? 0) < ABSOLUTE_MIN_PX) {
      add(
        "A",
        "fail",
        `${t.fontSize}px is below the ${ABSOLUTE_MIN_PX}px readability floor: "${(t.text ?? "").slice(0, 32)}"`,
        t,
      );
    }
  }
  // Invisible type: fill against the ground it sits on. The ground is the
  // topmost non-background rect under the row's centre (blended over the
  // paper by its opacity), else the paper; a row over an image is left to the
  // auditor. Below 1.5:1 the row is not type, it is the ground — and every
  // other axis, measuring boxes, would still count it as content.
  const isColor = (c: string | undefined): c is string =>
    c !== undefined && /^#[0-9a-f]{6}$/i.test(c);
  // The ground is the TOPMOST full-canvas rect with a colour: a cover paints
  // its paper and then an ink field over it, and reading the first one judged
  // every paper-coloured row on the ink field invisible.
  const paper =
    [...elements].reverse().find((e) => e.isBackground && isColor(e.fill))?.fill ?? "#ffffff";
  if (isColor(paper)) {
    for (const t of texts) {
      // A clipped or transformed row's box is not where it paints (S06's
      // photo-side copy of the title is clipped to the photo); leave those to
      // the auditor with the rest of the approximate set.
      if (!isColor(t.fill) || t.approximate) continue;
      const cx = t.x + t.w / 2;
      const cy = t.y + t.h / 2;
      const under = elements.filter(
        (e) =>
          // A stroked outline (`fill="none"`) is not a ground; look through it.
          (e.kind === "image" || (e.kind === "rect" && isColor(e.fill))) &&
          !e.isBackground &&
          e.x <= cx &&
          cx <= e.x + e.w &&
          e.y <= cy &&
          cy <= e.y + e.h,
      );
      const top = under[under.length - 1];
      if (top?.kind === "image") {
        // Rubric B.1: type over a photo is the auditor's call — reversed type
        // on a scrim is a documented exception, a caption on a busy sky is
        // not. Report it so the read-back starts there.
        add(
          "B",
          "advisory",
          `"${(t.text ?? "").slice(0, 32)}" sits over a photo with no scrim or block between them`,
          t,
        );
        continue;
      }
      const ground =
        top === undefined || !isColor(top.fill) ? paper : blend(top.fill, paper, top.opacity ?? 1);
      // The row's own alpha, not just its hex. `contrastRatio` takes it as a
      // third argument precisely because an audit found a guarded CTA tspan
      // shipping at 3.40:1 under a parent `opacity=".7"`.
      const ratio = contrastRatio(t.fill, ground, t.opacity ?? 1);
      if (ratio < INVISIBLE_BELOW) {
        add(
          "A",
          "fail",
          `invisible: "${(t.text ?? "").slice(0, 32)}" is ${t.fill} on a ${ground} ground (${ratio.toFixed(2)}:1)`,
          t,
        );
      }
    }
  }
  if (texts.length > 0) {
    const largest = texts.reduce((a, b) => ((a.fontSize ?? 0) >= (b.fontSize ?? 0) ? a : b));
    const floor = CJK.test(largest.text ?? "") ? HERO_TITLE_MIN_PX : HERO_TITLE_LATIN_MIN_PX;
    if ((largest.fontSize ?? 0) < floor) {
      add(
        "A",
        "fail",
        `the largest row on the slide is ${largest.fontSize}px, under the ${floor}px hero floor — no element reads as the title`,
        largest,
      );
    }
  }

  // ── B — text over text. Text over a photo or scrim is by design. ──────────
  for (let i = 0; i < texts.length; i += 1) {
    for (let j = i + 1; j < texts.length; j += 1) {
      const a = texts[i];
      const b = texts[j];
      if (a.approximate || b.approximate) continue;
      const bite = intersect(a, b);
      if (bite === null) continue;
      // A stacked block's line boxes touch when the leading is tight; only a
      // real bite in BOTH directions is a collision.
      if (bite.w <= COLLISION_MIN_W) continue;
      if (bite.h <= Math.min(a.h, b.h) * COLLISION_MIN_H_FRACTION) continue;
      add(
        "B",
        "fail",
        `${Math.round(bite.w)}x${Math.round(bite.h)}px overlap between "${(a.text ?? "").slice(0, 20)}" and "${(b.text ?? "").slice(0, 20)}"`,
        bite,
      );
    }
  }

  // ── F — baseline-to-baseline leading, body type only ─────────────────────
  const columns = new Map<number, PlacedElement[]>();
  for (const t of texts) {
    const key = Math.round(t.x / 20) * 20;
    const bucket = columns.get(key);
    if (bucket === undefined) columns.set(key, [t]);
    else bucket.push(t);
  }
  for (const column of columns.values()) {
    column.sort((a, b) => (a.baseline ?? 0) - (b.baseline ?? 0));
    for (let i = 1; i < column.length; i += 1) {
      const prev = column[i - 1];
      const cur = column[i];
      const fs = Math.max(prev.fontSize ?? 0, cur.fontSize ?? 0);
      if (fs === 0 || fs > BODY_MAX_PX) continue;
      if (Math.abs((prev.fontSize ?? 0) - (cur.fontSize ?? 0)) > fs * SAME_SIZE_TOLERANCE) continue;
      const delta = (cur.baseline ?? 0) - (prev.baseline ?? 0);
      if (delta > fs * SAME_BLOCK_MAX) continue;
      const ratio = delta / fs;
      if (ratio < MIN_LINE_HEIGHT) {
        add(
          "F",
          "fail",
          `line-height ${ratio.toFixed(2)}x at ${fs}px is under the ${MIN_LINE_HEIGHT}x body floor: "${(cur.text ?? "").slice(0, 24)}"`,
          cur,
        );
      }
    }
  }

  // ── C — empty space ──────────────────────────────────────────────────────
  const content = elements.filter(isContent);
  const empty = largestEmptyRect(content, width, height);
  if (empty.w > 0 && empty.h > 0) {
    const ceiling = height / BAND_CEILING_DIVISOR;
    if (empty.w >= width * FULL_WIDTH_FRACTION && empty.h > ceiling) {
      add(
        "C",
        "fail",
        `full-width empty band ${Math.round(empty.w)}x${Math.round(empty.h)}px at y=${Math.round(empty.y)} exceeds the ${Math.round(ceiling)}px ceiling`,
        empty,
      );
    } else {
      // ── Advisory, and it MUST stay a judgement call for a person or an AI. ──
      //
      // This is the one axis a script cannot finish, and there are two
      // measurements behind that:
      //
      //  1. **Pixels cannot tell.** A 2D flat-region scan over 207 shipped
      //     slides flagged 63% of them at any threshold that caught the two
      //     known-bad ones. Large flat areas are what this design language is
      //     made of — paper margins, S04's colour block, a photo's own sky.
      //  2. **Geometry cannot tell either.** Placement answers "was anything
      //     placed here", which is the right question, and still does not
      //     separate the two cases: the known-bad P02 dead column measures a
      //     437px short side and an APPROVED tech slide measures 440px. Any
      //     threshold that rejects the first rejects the second.
      //
      // So the number is a READING ORDER, not a verdict. Across 23 slides the
      // two that three fix rounds could not close ranked #1 and #3 by this
      // figure, and #2 turned out to be a real defect the human audit had
      // missed — that is what it is good for. Whether a given area is a dead
      // zone or intentional negative space needs eyes on the slide, and the
      // audit prompt has to ask for that explicitly.
      //
      // Corollary for anyone tempted to tune the bands instead: scaling the
      // footer band with the canvas looked obviously right (120px is a
      // 1440-canvas number, Instagram is 1920) and measured WORSE — a full
      // re-render of the 2026-09 batch went from 165 of 193 slides passing to
      // 141, because widening one band moves every other. Change a band only
      // with a re-render to compare against.
      add(
        "C",
        "advisory",
        `largest area with nothing placed in it: ${Math.round(empty.w)}x${Math.round(empty.h)}px at (${Math.round(empty.x)},${Math.round(empty.y)}) — ${(((empty.w * empty.h) / (width * height)) * 100).toFixed(1)}% of the canvas`,
        empty,
      );
    }
  }

  return [
    ...findings.filter((f) => f.severity === "fail"),
    ...findings.filter((f) => f.severity === "advisory"),
  ];
}
