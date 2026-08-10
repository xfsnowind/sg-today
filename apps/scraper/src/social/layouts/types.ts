// Public types for the social/layouts module.
//
// A layout is a pure async function taking the generated event background plus
// per-slide metadata (LayoutContext) and composing the final
// 1080×{1440|1350} slide. Layouts are atomic — one post may mix several
// across its event slides for visual rhythm.
//
// Palette resolution: each layout ships its own DEFAULT_PALETTE for a coherent
// out-of-the-box look; `LayoutContext.palette` is a Partial override merged on
// top (per-post or per-slide). Missing keys fall through to the default so
// nothing is ever undefined at render.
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

// CJK font stacks — one per layout personality. Order within each stack:
// macOS native first (Hiragino / Songti / Kaiti / Baoli / Yuanti), then
// Linux/CI Noto fallbacks, then a generic family. Linux containers need
// `apt-get install fonts-noto-cjk fonts-noto-cjk-extra` for the serif + sans
// variants; brush/clerical fonts have no Linux equivalent and silently fall
// back to the sans face.
//
// PingFang SC is intentionally NOT used — @napi-rs/canvas can't see it in
// its GlobalFonts list on macOS, so PingFang silently falls through to a
// face that lacks 体/验 → tofu.

// Modern sans — corporate, default. Block / overlay / card / duotone.
export const FONT_ZH = '"Hiragino Sans GB", "Heiti TC", "Noto Sans CJK SC", sans-serif';

// Serif — editorial / quote / magazine / frame / clipping. Songti SC is the
// macOS native simplified-Chinese serif; Noto Serif CJK covers Linux.
export const FONT_ZH_SERIF =
  '"Songti SC", "STSong", "Noto Serif CJK SC", Georgia, "Hiragino Sans GB", serif';

// Brush / handwriting — polaroid / tape / notebook. LXGW WenKai (霞鹜文楷,
// bundled, OFL) is a refined modern kaiti, preferred over macOS Kaiti.
export const FONT_ZH_BRUSH =
  '"LXGW WenKai", "Hannotate SC", "HanziPen SC", "Xingkai SC", "STKaiti", "Kaiti SC", "Hiragino Sans GB", "Noto Sans CJK SC", sans-serif';

// Clerical / display — collage / stamp / ribbon. Baoli SC is a clerical
// script (隶书) with strong horizontal strokes; falls through to the serif.
export const FONT_ZH_DISPLAY =
  '"Baoli SC", "HanziPen SC", "Songti SC", "Noto Serif CJK SC", "Hiragino Sans GB", serif';

// Round / friendly — casual / family / wellness. Yuanti SC is a rounded sans.
export const FONT_ZH_ROUND =
  '"Yuanti SC", "Hiragino Sans GB", "Heiti TC", "Noto Sans CJK SC", sans-serif';

// Trendy oblique display — marquee / K-pop / festival headlines. Smiley Sans
// (得意黑, bundled, OFL) by atelier-anchor.
export const FONT_ZH_TRENDY =
  '"Smiley Sans", "Hiragino Sans GB", "Heiti TC", "Noto Sans CJK SC", sans-serif';
