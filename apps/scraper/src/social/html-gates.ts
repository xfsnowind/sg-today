/**
 * Mechanical gates for slides the model designs as HTML (`social:render-html`).
 *
 * The page is measured in the browser (`scripts/social-render-html.ts`), and
 * the measurements come here as plain data so every rule is unit-testable
 * without a browser. What a browser measures exactly is a gate; what only eyes
 * can judge — salience, rhythm, a crop that leaves half a baked-in glyph,
 * legibility over a busy photo — is the independent auditor's
 * (`_shared/direct-design.md` § Audit).
 */

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface MeasuredNode {
  kind: "text" | "image";
  /** Tag + class, for the message. */
  selector: string;
  /** Trimmed text content (text nodes). */
  text?: string;
  /** Painted extent in canvas px (for text: the union of its line boxes). */
  rect: Rect;
  /** Computed font size in px (text nodes). */
  fontSize?: number;
  /** Inside an element marked `data-bleed` — allowed past the canvas edge. */
  bleed: boolean;
  /** Inside an element marked `data-backdrop` — a blurred/tinted copy, not graded for sharpness. */
  backdrop: boolean;
  /** Inside an element marked `data-clip-ok` — a copy of type cut on purpose (crossing type). */
  clipOk: boolean;
  /** Intersection of every ancestor that clips (overflow ≠ visible), or null. */
  clipRect: Rect | null;
  /** The element clips its own content and that content is wider than it. */
  overflowX: boolean;
  /** Screen px per source px (images); see `imageScale`. */
  scale?: number;
}

export interface SlideMeasure {
  canvas: { w: number; h: number };
  nodes: MeasuredNode[];
}

export interface Finding {
  level: "error" | "advisory";
  rule: string;
  message: string;
}

/** Below this, text is unreadable on a phone (1080px shown ~390pt wide). */
const TINY_TEXT_PX = 18;
const SMALL_TEXT_PX = 22;
/** A photo past 2x reads soft on a 3x phone screen; past 1.4x it is noticeable. */
const UPSCALE_ERROR = 2;
const UPSCALE_ADVISORY = 1.4;
/** Sub-pixel rounding in getBoundingClientRect. */
const EPS = 1;
const INDEX_RE = /\b\d{1,2}\s*\/\s*\d{1,2}\b/;

function outside(inner: Rect, outer: Rect): boolean {
  return (
    inner.x < outer.x - EPS ||
    inner.y < outer.y - EPS ||
    inner.x + inner.w > outer.x + outer.w + EPS ||
    inner.y + inner.h > outer.y + outer.h + EPS
  );
}

const label = (n: MeasuredNode) =>
  `${n.selector}${n.text ? ` "${n.text.length > 24 ? `${n.text.slice(0, 24)}…` : n.text}"` : ""}`;

/**
 * Screen pixels per source pixel for an `<img>` under the given object-fit.
 * `cover` crops to fill, so the larger ratio is what the eye sees; `contain`
 * letterboxes, so the smaller one; `fill` stretches both, so the worse one.
 */
export function imageScale(
  fit: string,
  shown: { w: number; h: number },
  natural: { w: number; h: number },
): number {
  if (natural.w <= 0 || natural.h <= 0) return 1;
  const rx = shown.w / natural.w;
  const ry = shown.h / natural.h;
  return fit === "contain" || fit === "scale-down" ? Math.min(rx, ry) : Math.max(rx, ry);
}

/**
 * A scheme, `www.`, or a bare domain like `sgtoday.sg`. This alone is a link to
 * a Facebook group that bans them (`fb-lint.ts`); `hasUrl` is stricter.
 */
export const URL_RE = /https?:\/\/|www\.|\b[a-z0-9-]+\.(?:sg|com|org|net|io)\b/i;
// Any other bare host: lu.ma/xxx, bit.ly/xxx, linktr.ee/xxx. Lowercase only
// (no `i` flag), and the TLD must end the token, so names like J.Sheon,
// KSUG.AI or S.U.R.E.vivor and prices like S$12.50 do not read as links.
const BARE_HOST_RE = /\b[a-z0-9-]+\.[a-z]{2,6}(?=[/\s，。！？、）)]|$)/;

/** True when the text carries a link. RedNote slides and captions carry none. */
export function hasUrl(text: string): boolean {
  return URL_RE.test(text) || BARE_HOST_RE.test(text);
}

export function lintHtmlSlide(
  m: SlideMeasure,
  opts: { requireIndex?: boolean; platform?: string } = {},
): Finding[] {
  const out: Finding[] = [];
  const canvas: Rect = { x: 0, y: 0, w: m.canvas.w, h: m.canvas.h };
  const texts = m.nodes.filter((n) => n.kind === "text");

  for (const n of texts) {
    if (!n.bleed && outside(n.rect, canvas)) {
      out.push({
        level: "error",
        rule: "off-canvas",
        message: `${label(n)} runs past the canvas edge`,
      });
    }
    if (!n.clipOk && n.clipRect && outside(n.rect, n.clipRect)) {
      out.push({
        level: "error",
        rule: "clipped",
        message: `${label(n)} is cut by a clipping ancestor`,
      });
    }
    if (n.overflowX) {
      out.push({
        level: "error",
        rule: "text-overflow",
        message: `${label(n)} is wider than its own box`,
      });
    }
    const fs = n.fontSize ?? Infinity;
    if (fs < TINY_TEXT_PX) {
      out.push({
        level: "error",
        rule: "tiny-text",
        message: `${label(n)} is ${fs}px (floor ${TINY_TEXT_PX}px)`,
      });
    } else if (fs < SMALL_TEXT_PX) {
      out.push({ level: "advisory", rule: "small-text", message: `${label(n)} is ${fs}px` });
    }
  }

  for (const n of m.nodes.filter((x) => x.kind === "image" && !x.backdrop)) {
    const s = n.scale ?? 1;
    if (s > UPSCALE_ERROR) {
      out.push({
        level: "error",
        rule: "upscaled",
        message: `${label(n)} is stretched ${s.toFixed(2)}x`,
      });
    } else if (s > UPSCALE_ADVISORY) {
      out.push({
        level: "advisory",
        rule: "upscaled",
        message: `${label(n)} is stretched ${s.toFixed(2)}x`,
      });
    }
  }

  // RedNote carries no URL at all: Xiaohongshu restricted a note for 网址/站外
  // links on 2026-10-22. The sgtoday.sg footer is Instagram's.
  if (opts.platform === "rednote") {
    const url = texts.find((n) => n.text && hasUrl(n.text));
    if (url) {
      out.push({ level: "error", rule: "url-on-rednote", message: `${label(url)} is a URL` });
    }
  } else if (!texts.some((n) => n.text?.includes("sgtoday.sg"))) {
    out.push({ level: "error", rule: "missing-url", message: "no sgtoday.sg on the slide" });
  }
  if (opts.requireIndex && !texts.some((n) => n.text && INDEX_RE.test(n.text))) {
    out.push({
      level: "error",
      rule: "missing-index",
      message: "no NN / NN carousel index on the slide",
    });
  }
  return out;
}
