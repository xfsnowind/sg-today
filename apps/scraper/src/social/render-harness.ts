// The shared plumbing every Phase B renderer needs, and the choke point that
// makes the slide check unskippable.
//
// This is NOT shared chrome. Layout stays bespoke — twelve renderers a week
// deliberately diverge so six days of posts do not converge, and the deprecated
// `LAYOUTS` module is what a shared visual skeleton looked like ("visibly
// templated carousels"). What gets shared is the plumbing nobody should be
// re-deriving, and the evidence that it needs sharing is what the 2026-09 batch
// shipped:
//
// - `escapeXml` appeared in SIX variants, differing only in completeness. Some
//   escaped `"`, exactly one escaped `'`, some printed the word "null". A bare
//   `&` makes librsvg reject the whole document.
// - `wrapByWidth` appeared in SIX variants across THREE strategies, and not one
//   was correct on all of this pipeline's content. See the function for the
//   measurements; the short version is that by-word silently overflows a CJK
//   sentence by 456px and by-character splits Latin mid-word.
// - `containRect` appeared in three mathematically identical variants with three
//   different signatures.
// - `gap` appeared in SIX variants, all computing `round(fs * 1.4)` through a
//   different constant.
//
// Every one of those is arithmetic with a single right answer, and six copies of
// it means six chances to get it wrong plus six fix agents when it is.
import sharp from "sharp";
import { writeFile } from "node:fs/promises";
import { measureTextExact, type MeasureOptions } from "./text-metrics.js";
import { lintSlide, BODY_MAX_PX, type SlideFinding } from "./slide-lint.js";
import { MIN_LINE_HEIGHT } from "./render-kit.js";

/**
 * Escape a string for either an XML text node or a double-quoted attribute.
 *
 * The fullest of the six shipped variants, which is strictly the correct one: a
 * bare `&` makes librsvg reject the document outright ("Input buffer has corrupt
 * header"), and a bare `"` terminates an attribute the same way. Adopting it
 * everywhere is safe inside a text node — measured, `&quot;Care!&quot;` and
 * `"Care!"` rasterise to an identical 197px with identical ink, as do
 * `Let&apos;s` and `Let's`.
 *
 * Real titles from one week that need it: `"Good things are better shared…"`,
 * `Stray Kids World Tour <RUN IT SINGAPORE>`, `Let's Dance Learning Community`,
 * `Learn & Share - Non-Fiction Book Club`.
 */
export function escapeXml(value: unknown): string {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

/** A `data:` URI for an embedded JPEG, as `<image href>` wants it. */
export function embedJpeg(buffer: Buffer): string {
  return `data:image/jpeg;base64,${buffer.toString("base64")}`;
}

/**
 * Baseline-to-baseline stride.
 *
 * Six renderers wrote this as `round(fs * 1.4)` reached through four different
 * constants (`MIN_LINE_HEIGHT`, a literal `1.4`, a local `LH`, a local
 * `SAFE_LH`). Integral on purpose: a fractional stride accumulates drift down a
 * stacked block.
 *
 * **Rounds UP, not to nearest.** All six shipped variants used `round`, which
 * goes down half the time and then breaks the floor this function exists to
 * honour: `round(28 * 1.4)` is 39, and 39/28 = 1.393, which `lintSlide` fails.
 * A committed combo renderer hit exactly that, using the helper as documented
 * and being refused by the gate.
 *
 * Refuses a leading under the floor **for body type only**, matching what axis F
 * actually enforces. `MIN_LINE_HEIGHT` is documented in `render-kit.ts` as the
 * BODY floor and `lintSlide` exempts anything over `BODY_MAX_PX`, so a 96px
 * title at 1.2x is a normal display decision the gate passes.
 *
 * The first cut threw on that too, and the disagreement was the problem:
 *
 *   fs30  @1.20   throws   axis F FAIL   (agreed)
 *   fs96  @1.20   throws   axis F pass   (disagreed)
 *   fs132 @1.05   throws   axis F pass   (disagreed)
 *
 * A helper that refuses what the gate allows leaves the renderer one way
 * forward — stop calling it and hand-roll the stride — which is the duplication
 * this module exists to end. Constrain what the gate constrains, and leave the
 * rest to whoever is designing the slide.
 */
export function lineGap(fontSize: number, lineHeight: number = MIN_LINE_HEIGHT): number {
  if (fontSize <= BODY_MAX_PX && lineHeight < MIN_LINE_HEIGHT) {
    throw new Error(
      `render-harness: line-height ${lineHeight} on ${fontSize}px body type is below the ` +
        `${MIN_LINE_HEIGHT} floor — axis F would reject the slide. Use a larger leading, ` +
        `or fewer lines. (Display type over ${BODY_MAX_PX}px is exempt, as in lintSlide.)`,
    );
  }
  return Math.ceil(fontSize * lineHeight);
}

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface Size {
  w: number;
  h: number;
}

/**
 * Largest rect inside `frame` that holds `source` whole, centred.
 *
 * This is the zero-crop rule's arithmetic (`preserveAspectRatio="meet"`), and it
 * takes the source's pixel DIMENSIONS rather than a precomputed aspect ratio:
 * `sharp().metadata()` hands over width and height directly, and a caller made
 * to divide first is a caller who can divide wrong.
 */
export function containRect(frame: Rect, source: Size): Rect {
  const scale = Math.min(frame.w / source.w, frame.h / source.h);
  const w = source.w * scale;
  const h = source.h * scale;
  return {
    x: frame.x + (frame.w - w) / 2,
    y: frame.y + (frame.h - h) / 2,
    w,
    h,
  };
}

/**
 * Wrap `text` so no line exceeds `maxWidth`, measured not estimated.
 *
 * **Why none of the six shipped variants would do.** Measured at 48px against a
 * 600px column, on the content this pipeline actually carries:
 *
 * | strategy | pure CJK | Latin | mixed | unbreakable token |
 * |---|---|---|---|---|
 * | by character | ok | splits mid-word | splits mid-word | ok |
 * | by word | **overflows 1056px** | ok | ok | **overflows 1468px** |
 * | by token | ok | ok | ok | **overflows 1468px** |
 *
 * A CJK sentence has no spaces, so by-word sees one "word" and never wraps. A
 * Latin word has no glyph boundaries worth breaking at, so by-character produces
 * "WEEKEND ESSENTIAL / S FOR THE WHOLE FA / MILY".
 *
 * **Overflow is silent** — librsvg draws the line past the canvas edge and the
 * rasteriser crops it, which is the recurring "title clipped" defect. So the
 * contract is absolute: no returned line exceeds `maxWidth`, including when that
 * means breaking inside an unbreakable token. The only exception is a single
 * glyph wider than the whole budget, where no split can help; it is returned on
 * its own line rather than looping forever.
 */
/** Latin word | whitespace | single glyph — the three token shapes wrapping needs. */
const TOKEN = /[A-Za-z0-9$.,:;!?'"()\-–—/]+|\s+|./gsu;

export function wrapByWidth(
  text: string,
  fontSize: number,
  maxWidth: number,
  opts: MeasureOptions,
): string[] {
  const source = String(text ?? "").trim();
  if (source === "") return [""];

  const width = (s: string): number => measureTextExact(s, fontSize, opts);

  // A Latin word (with its attached punctuation) is one unbreakable token;
  // whitespace is its own token; everything else — CJK, and punctuation between
  // scripts — is breakable per glyph, which is how CJK wraps at all.
  const tokens = source.match(TOKEN) ?? [];

  const lines: string[] = [];
  let current = "";

  const flush = (): void => {
    const trimmed = current.trim();
    if (trimmed !== "") lines.push(trimmed);
    current = "";
  };

  for (const token of tokens) {
    if (/^\s+$/.test(token)) {
      // A space only matters if something precedes it on this line.
      if (current !== "") current += token;
      continue;
    }

    if (width(current + token) <= maxWidth) {
      current += token;
      continue;
    }

    // Does not fit on the current line. Break the line first, then reconsider.
    if (current.trim() !== "") flush();

    if (width(token) <= maxWidth) {
      current = token;
      continue;
    }

    // An unbreakable token wider than the whole column — by-word and by-token
    // both shipped this as a 1468px line on a 600px budget. Break it by glyph.
    for (const glyph of Array.from(token)) {
      if (current !== "" && width(current + glyph) > maxWidth) flush();
      // When a single glyph exceeds the budget no split helps; emit it alone
      // rather than looping.
      current += glyph;
    }
  }
  flush();

  return lines.length > 0 ? lines : [""];
}

export interface WriteSlideOptions {
  /** The finished SVG document. */
  svg: string;
  /** Absolute path of the JPEG to write. */
  file: string;
  /** Name carried into findings and errors, e.g. "event-7". */
  label: string;
  /** JPEG quality. 85 is what 44 of 46 shipped calls used. */
  quality?: number;
  /**
   * Write the file even when the slide check fails.
   *
   * For a deliberate human override only, and explicit at the call site on
   * purpose — a default-on escape hatch is the same as no check.
   */
  allowFailures?: boolean;
}

export interface WriteSlideResult {
  file: string;
  failures: SlideFinding[];
  advisories: SlideFinding[];
}

/**
 * Check the slide, then rasterise it to JPEG.
 *
 * **This is the point of the harness.** `lintSlide` only helps if it cannot be
 * skipped, and a renderer that rasterises with its own `sharp(Buffer.from(svg))`
 * line skips it by simply not calling it — which is how a 437x661 dead column
 * and three slides at 1.37x leading reached the audit in the first place. Route
 * the write through here and the check is structural: no JPG reaches disk
 * without having passed.
 *
 * On failure it throws and writes nothing, so a broken slide cannot be left on
 * disk for a later step to pick up as if it were finished.
 */
export async function writeSlide(opts: WriteSlideOptions): Promise<WriteSlideResult> {
  const findings = await lintSlide(opts.svg, { label: opts.label });
  const failures = findings.filter((f) => f.severity === "fail");
  const advisories = findings.filter((f) => f.severity === "advisory");

  if (failures.length > 0 && opts.allowFailures !== true) {
    throw new Error(
      `${opts.label}: slide check failed — ` +
        failures.map((f) => `[${f.axis}] ${f.message}`).join("; ") +
        `. Fix the renderer and re-render; pass allowFailures only for a deliberate override.`,
    );
  }

  const png = await sharp(Buffer.from(opts.svg)).png().toBuffer();
  const jpeg = await sharp(png)
    .jpeg({ quality: opts.quality ?? 85, progressive: true, mozjpeg: true })
    .toBuffer();
  await writeFile(opts.file, jpeg);

  return { file: opts.file, failures, advisories };
}
