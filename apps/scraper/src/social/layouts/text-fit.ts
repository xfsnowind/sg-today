// Shared title-fitting helper used by photo-driven layouts that render a
// single big headline on top of an image (magazine, bubble, notebook,
// stamp, tape). Each of those layouts had its own ad-hoc length-based
// font size lookup that silently overflowed the canvas right edge for
// long Latin titles like "SINGAPORE'S FINANCIAL HEART REVEALED…" or
// "Build Momentum Stay Active - Bukit Timah". This helper measures with
// the actual canvas font and shrinks until the text fits.
//
// Two modes (auto-detected on the title):
//   • CJK-dominant — renders as one line, shrinks until measureText fits.
//   • Latin-dominant — word-wraps to ≤ maxLines, then shrinks if still
//     overflowing.
//
// Pass a `font(size)` callback so the layout retains its own weight /
// family stack (Smiley Sans for bubble, brush for notebook, etc.); the
// helper just supplies the size.

interface MeasureCtx {
  font: string;
  measureText(text: string): { width: number };
}

export interface FitTitleOptions {
  /** Active canvas context. */
  c2d: MeasureCtx;
  text: string;
  maxWidth: number;
  /** Returns the full font shorthand for the given pixel size. */
  font: (size: number) => string;
  /** Starting font size (px) — caller picks based on layout's design. */
  startSize: number;
  /** Smallest acceptable size (px) — fitTitle won't shrink below this. */
  minSize: number;
  /** Step (px) when shrinking. Defaults to 6. */
  step?: number;
  /** Max number of wrapped lines for Latin titles. Defaults to 2. */
  maxLines?: number;
}

export interface FitTitleResult {
  lines: string[];
  size: number;
  isCjk: boolean;
}

export function fitTitle(opts: FitTitleOptions): FitTitleResult {
  const step = opts.step ?? 6;
  const maxLines = opts.maxLines ?? 2;
  const text = opts.text ?? "";
  const cjkCount = (text.match(/[一-鿿]/g) ?? []).length;
  const latinCount = (text.match(/[a-zA-Z]/g) ?? []).length;
  const isCjk = cjkCount > latinCount;

  let size = opts.startSize;
  opts.c2d.font = opts.font(size);

  if (isCjk) {
    // CJK: single line; strip whitespace because CJK wraps fine without it.
    const stripped = text.replace(/\s+/g, "");
    while (size > opts.minSize && opts.c2d.measureText(stripped).width > opts.maxWidth) {
      size -= step;
      opts.c2d.font = opts.font(size);
    }
    return { lines: [stripped], size, isCjk: true };
  }

  // Latin (or mixed): word-wrap then shrink. Shrink loop exits only when
  // BOTH the line count fits maxLines AND no single line exceeds
  // maxWidth — earlier rev only checked line count, so a long unbroken
  // CJK chunk like "《南洋动律：为她序章》" (no spaces to wrap on) sat
  // happily on one of the lines and overflowed the right margin.
  const overflows = (lines: string[]): boolean =>
    lines.some((l) => opts.c2d.measureText(l).width > opts.maxWidth);
  let lines = wrap(opts.c2d, text, opts.maxWidth);
  while (size > opts.minSize && (lines.length > maxLines || overflows(lines))) {
    size -= step;
    opts.c2d.font = opts.font(size);
    lines = wrap(opts.c2d, text, opts.maxWidth);
  }
  // Final safety net: if even at minSize a single line is still too wide
  // (one giant CJK token with no spaces), break it by character so the
  // overflow becomes wrapping rather than off-canvas pixels.
  if (overflows(lines)) {
    lines = lines.flatMap((line) =>
      opts.c2d.measureText(line).width <= opts.maxWidth
        ? [line]
        : breakByChar(opts.c2d, line, opts.maxWidth),
    );
  }
  // Even after shrinking we cap at maxLines so a 5-line title doesn't
  // explode the layout — the trailing words get dropped via slice.
  return { lines: lines.slice(0, maxLines), size, isCjk: false };
}

function wrap(c2d: MeasureCtx, text: string, maxWidth: number): string[] {
  const words = text.split(/\s+/).filter(Boolean);
  if (words.length === 0) return [text];
  const out: string[] = [];
  let cur = "";
  for (const w of words) {
    const probe = cur ? cur + " " + w : w;
    if (c2d.measureText(probe).width <= maxWidth) cur = probe;
    else {
      if (cur) out.push(cur);
      cur = w;
    }
  }
  if (cur) out.push(cur);
  return out;
}

// Hard-wrap at the character level. Used as a last-ditch fallback for
// unbroken CJK runs that exceed maxWidth even at minSize.
function breakByChar(c2d: MeasureCtx, text: string, maxWidth: number): string[] {
  const out: string[] = [];
  let cur = "";
  for (const ch of text) {
    const probe = cur + ch;
    if (c2d.measureText(probe).width <= maxWidth) cur = probe;
    else {
      if (cur) out.push(cur);
      cur = ch;
    }
  }
  if (cur) out.push(cur);
  return out;
}

/**
 * Trim a string until it fits maxWidth under the active canvas font. Adds
 * an ellipsis when truncation actually happens. Used for short fields
 * like venues that should never word-wrap (info cards / coloured chips).
 */
export function truncateToWidth(c2d: MeasureCtx, text: string, maxWidth: number): string {
  if (!text) return text;
  if (c2d.measureText(text).width <= maxWidth) return text;
  let lo = 0;
  let hi = text.length;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (c2d.measureText(text.slice(0, mid) + "…").width <= maxWidth) lo = mid;
    else hi = mid - 1;
  }
  return text.slice(0, lo) + "…";
}

/**
 * Decode the small set of HTML entities that occasionally bleed through
 * scraper titles (`Debussy&#39;s` → `Debussy's`). Defensive — scraper-side
 * cleanup is the real fix, but this layer guarantees no entity reaches
 * a rendered slide.
 */
export function decodeEntities(s: string): string {
  return s
    .replace(/&#39;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">");
}
