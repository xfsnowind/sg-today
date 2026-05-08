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

// Font stacks. Render order:
//   1. Hiragino Sans GB — macOS native, full GB2312 + GBK simplified Chinese
//      coverage. (Tried PingFang SC first; @napi-rs/canvas can't see
//      PingFang in its GlobalFonts list on macOS, so PingFang silently
//      falls through to a face that lacks 体/验 → tofu.)
//   2. Heiti TC — secondary macOS fallback if Hiragino is unavailable.
//   3. Noto Sans CJK SC — Linux/CI (install via apt-get fonts-noto-cjk).
//   4. generic sans-serif.
export const FONT_ZH = '"Hiragino Sans GB", "Heiti TC", "Noto Sans CJK SC", sans-serif';
