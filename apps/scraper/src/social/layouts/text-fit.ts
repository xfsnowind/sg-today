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

  // Unified wrap path: CJK uses character-level wrap (no spaces to break
  // on), Latin uses word-wrap. Both then enter the same shrink loop that
  // exits only when (a) the line count fits maxLines AND (b) no single
  // line exceeds maxWidth. Earlier rev hand-coded a CJK single-line
  // shrink path which couldn't multi-line a long title like
  // "小小书迷俱乐部（新加坡华文教育学会）榜鹅 | WBD2026" — the loop
  // bottomed out at minSize with the title still overflowing, and
  // rendering then clipped it off the canvas right edge.
  const wrapText = isCjk ? text.replace(/\s+/g, "") : text;
  const doWrap = (): string[] =>
    isCjk
      ? breakByChar(opts.c2d, wrapText, opts.maxWidth)
      : wrap(opts.c2d, wrapText, opts.maxWidth);
  const overflows = (lines: string[]): boolean =>
    lines.some((l) => opts.c2d.measureText(l).width > opts.maxWidth);
  let lines = doWrap();
  while (size > opts.minSize && (lines.length > maxLines || overflows(lines))) {
    size -= step;
    opts.c2d.font = opts.font(size);
    lines = doWrap();
  }
  // Final safety net: if even at minSize a single line is still too wide
  // (one giant unbroken token), break it by character so the overflow
  // becomes wrapping rather than off-canvas pixels.
  if (overflows(lines)) {
    lines = lines.flatMap((line) =>
      opts.c2d.measureText(line).width <= opts.maxWidth
        ? [line]
        : breakByChar(opts.c2d, line, opts.maxWidth),
    );
  }
  // Cap at maxLines so a 5-line title doesn't explode the layout — the
  // trailing words/chars get dropped via slice.
  return { lines: lines.slice(0, maxLines), size, isCjk };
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

// Token-aware char wrap. CJK characters break at any boundary, but
// ASCII alphanumeric runs (e.g. "WBD2026") stay together — without this
// guard breakByChar would happily split numbers across lines as
// "WBD20" / "26", which reads as broken pagination rather than a wrap.
function tokenize(text: string): string[] {
  const tokens: string[] = [];
  let i = 0;
  while (i < text.length) {
    const ch = text[i]!;
    if (/[A-Za-z0-9]/.test(ch)) {
      let j = i;
      while (j < text.length && /[A-Za-z0-9]/.test(text[j]!)) j++;
      tokens.push(text.slice(i, j));
      i = j;
    } else {
      tokens.push(ch);
      i++;
    }
  }
  return tokens;
}

// Hard-wrap at the token level. Used as a last-ditch fallback for
// unbroken CJK runs that exceed maxWidth even at minSize.
function breakByChar(c2d: MeasureCtx, text: string, maxWidth: number): string[] {
  const tokens = tokenize(text);
  const out: string[] = [];
  let cur = "";
  for (const tok of tokens) {
    const probe = cur + tok;
    if (c2d.measureText(probe).width <= maxWidth) cur = probe;
    else {
      if (cur) out.push(cur);
      cur = tok;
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
