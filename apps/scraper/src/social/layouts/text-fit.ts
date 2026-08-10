// Shared title-fitting helper for photo-driven layouts that render one big
// headline over an image (magazine, bubble, notebook, stamp, tape). Each had
// its own ad-hoc length-based font-size lookup that silently overflowed the
// canvas right edge for long Latin titles like "SINGAPORE'S FINANCIAL HEART
// REVEALED…" or "Build Momentum Stay Active - Bukit Timah". This helper
// measures with the actual canvas font and shrinks until the text fits:
// CJK-dominant titles wrap by character, Latin-dominant ones by word.
//
// Pass a `font(size)` callback so the layout keeps its own weight / family
// stack (Smiley Sans for bubble, brush for notebook); the helper supplies size.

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

  // Unified wrap path (CJK breaks by char, Latin by word) feeding ONE shrink
  // loop that exits only when the line count fits maxLines AND no line exceeds
  // maxWidth. An earlier rev hand-coded a CJK single-line shrink path that
  // couldn't multi-line "小小书迷俱乐部（新加坡华文教育学会）榜鹅 | WBD2026" —
  // it bottomed out at minSize still overflowing and got clipped off-canvas.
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
  // Safety net for one giant unbroken token still too wide at minSize — break
  // it by character so the overflow becomes wrapping, not off-canvas pixels.
  if (overflows(lines)) {
    lines = lines.flatMap((line) =>
      opts.c2d.measureText(line).width <= opts.maxWidth
        ? [line]
        : breakByChar(opts.c2d, line, opts.maxWidth),
    );
  }
  // Cap at maxLines so a 5-line title doesn't explode the layout; trailing
  // words/chars are dropped.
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

// CJK chars break at any boundary, but ASCII alphanumeric runs ("WBD2026")
// must stay together — without this guard breakByChar splits them as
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

// Hard-wrap at the token level — last-ditch fallback for unbroken CJK runs
// that exceed maxWidth even at minSize.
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
 * Trim to fit maxWidth under the active canvas font, adding an ellipsis only
 * when truncation happens. For short fields like venues that must never wrap.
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
 * Decode HTML entities that bleed through scraper titles (`Debussy&#39;s` →
 * `Debussy's`). Defensive — scraper-side cleanup is the real fix, but this
 * guarantees no entity reaches a rendered slide.
 */
export function decodeEntities(s: string): string {
  return s
    .replace(/&#39;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">");
}
