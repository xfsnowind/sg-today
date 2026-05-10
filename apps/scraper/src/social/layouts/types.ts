// Public types for the social/layouts module.
//
// A layout is a pure async function that takes the Gemini-generated event
// background and the per-slide metadata (LayoutContext), then composes the
// final 1080×{1440|1350} slide. Layouts are atomic — a single post can mix
// multiple layouts across its event slides (per spec: future posts may want
// to vary layout per slide for visual rhythm).
//
// Palette resolution model (interpretation C+A, per design discussion):
//   - Each layout has its own DEFAULT_PALETTE that ships a coherent look out
//     of the box (collage = paper-cream + orange disc; overlay = dark gradient
//     + orange accent; etc.).
//   - LayoutContext.palette is a Partial override. The layout merges it on
//     top of its default. Callers may pass a per-post palette (one colour
//     theme for all 8 slides) or a per-slide palette (varied across slides).
//   - Missing keys fall through to the default — never undefined at render.
import type { Platform } from "../types.js";

export interface LayoutPalette {
  brand: string; // accent colour — price, accent shapes, key highlight
  text: string; // primary text colour (against light backgrounds)
  textMuted: string; // secondary/meta text colour
  paper: string; // off-canvas background tint (collage, magazine layouts)
  surface: string; // card / block fill (block-style layouts)
}

export interface LayoutContext {
  platform: Platform;
  index: number; // 1-based slide index (e.g. 1)
  total: number; // total slides (e.g. 8)
  titleZh: string;
  titleEn: string;
  venue: string;
  timeZh: string;
  price: string;
  brandUrl: string; // "sgtoday.sg"
  palette?: Partial<LayoutPalette>;
}

export type LayoutFn = (base: Buffer, ctx: LayoutContext) => Promise<Buffer>;

// Reasonable default palette used when a layout doesn't override it. Most
// layouts override these — this is the absolute fallback so a missing key
// never renders as `undefined` in canvas (which becomes black).
export const FALLBACK_PALETTE: LayoutPalette = {
  brand: "#FF6B35",
  text: "#1a1a1a",
  textMuted: "#5a5a5a",
  paper: "#f4ede0",
  surface: "rgba(20,22,30,0.6)",
};

export function mergePalette(
  layoutDefault: LayoutPalette,
  override?: Partial<LayoutPalette>,
): LayoutPalette {
  return { ...FALLBACK_PALETTE, ...layoutDefault, ...(override ?? {}) };
}

// Font stacks. We ship five distinct CJK stacks so different layouts can
// pick a personality: a corporate sans for modern layouts, a serif for
// editorial layouts, a brush/handwritten stack for journal-style layouts,
// a clerical "display" stack for retro/poster layouts, and a friendly
// rounded stack for casual layouts.
//
// Render order within each stack: macOS native first (Hiragino / Songti /
// Kaiti / Baoli / Yuanti), then Linux/CI fallbacks (Noto), then a generic
// family. Linux containers should `apt-get install fonts-noto-cjk
// fonts-noto-cjk-extra` to cover the serif + sans variants; brush/clerical
// fonts have no Linux equivalent and silently fall back to the sans face.
//
// PingFang SC is intentionally NOT used — @napi-rs/canvas can't see it in
// its GlobalFonts list on macOS, so PingFang silently falls through to a
// face that lacks 体/验 → tofu.

// Modern sans — corporate, default. Block / overlay / card / duotone.
export const FONT_ZH = '"Hiragino Sans GB", "Heiti TC", "Noto Sans CJK SC", sans-serif';

// Serif — editorial / literary. Editorial / quote / magazine / frame /
// clipping. Songti SC is the macOS native simplified-Chinese serif.
// Falls through to Noto Serif CJK on Linux.
export const FONT_ZH_SERIF =
  '"Songti SC", "STSong", "Noto Serif CJK SC", Georgia, "Hiragino Sans GB", serif';

// Brush / handwriting — journal / scrapbook. Polaroid / tape / notebook.
// LXGW WenKai (霞鹜文楷, bundled, OFL) is a refined modern kaiti and
// strongly preferred over the older macOS Kaiti. Hannotate SC is a
// handwritten note style; Xingkai SC is semi-cursive brush. Stack falls
// through to the corporate sans on systems that lack the brush fonts.
export const FONT_ZH_BRUSH =
  '"LXGW WenKai", "Hannotate SC", "HanziPen SC", "Xingkai SC", "STKaiti", "Kaiti SC", "Hiragino Sans GB", "Noto Sans CJK SC", sans-serif';

// Clerical / display — retro / poster / passport-stamp. Collage / stamp /
// ribbon. Baoli SC is a clerical script (隶书) with strong horizontal
// strokes and a vintage feel; HanziPen SC is its handwriting cousin.
// Falls through to the serif stack.
export const FONT_ZH_DISPLAY =
  '"Baoli SC", "HanziPen SC", "Songti SC", "Noto Serif CJK SC", "Hiragino Sans GB", serif';

// Round / friendly — casual / family / wellness. Whitespace.
// Yuanti SC is a rounded sans (圆体). Falls through to the corporate sans.
export const FONT_ZH_ROUND =
  '"Yuanti SC", "Hiragino Sans GB", "Heiti TC", "Noto Sans CJK SC", sans-serif';

// Trendy oblique display — Xiaohongshu / poster headlines. Smiley Sans
// (得意黑, bundled, OFL) by atelier-anchor: italic-feel display sans with
// strong horizontal compression. Best for marquee headlines, K-pop
// concerts, festival branding — the "trending on social" look.
export const FONT_ZH_TRENDY =
  '"Smiley Sans", "Hiragino Sans GB", "Heiti TC", "Noto Sans CJK SC", sans-serif';
