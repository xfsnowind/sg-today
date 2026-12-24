// The palette shape and the CJK font stacks of the P×S renderer (the `-fixed`
// skills). The rest of `layouts/`, the canvas chassis, is gone.
export interface LayoutPalette {
  brand: string; // accent colour — price, accent shapes, key highlight
  text: string; // primary text colour (against light backgrounds)
  textMuted: string; // secondary/meta text colour
  paper: string; // off-canvas background tint
  surface: string; // card / block fill
}

// CJK font stacks — one per personality. Order within each stack:
// macOS native first (Hiragino / Songti / Kaiti / Baoli / Yuanti), then
// Linux/CI Noto fallbacks, then a generic family. Linux containers need
// `apt-get install fonts-noto-cjk fonts-noto-cjk-extra` for the serif + sans
// variants; brush/clerical fonts have no Linux equivalent and silently fall
// back to the sans face.
//
// PingFang SC is intentionally NOT used — @napi-rs/canvas can't see it in
// its GlobalFonts list on macOS, so PingFang silently falls through to a
// face that lacks 体/验 → tofu.

// Modern sans — corporate, default.
export const FONT_ZH = '"Hiragino Sans GB", "Heiti TC", "Noto Sans CJK SC", sans-serif';

// Serif — editorial. Songti SC is the macOS native simplified-Chinese serif;
// Noto Serif CJK covers Linux.
export const FONT_ZH_SERIF =
  '"Songti SC", "STSong", "Noto Serif CJK SC", Georgia, "Hiragino Sans GB", serif';

// Brush / handwriting. LXGW WenKai (霞鹜文楷, bundled, OFL) is a refined modern
// kaiti, preferred over macOS Kaiti.
export const FONT_ZH_BRUSH =
  '"LXGW WenKai", "Hannotate SC", "HanziPen SC", "Xingkai SC", "STKaiti", "Kaiti SC", "Hiragino Sans GB", "Noto Sans CJK SC", sans-serif';

// Clerical / display. Baoli SC is a clerical script (隶书) with strong
// horizontal strokes; falls through to the serif.
export const FONT_ZH_DISPLAY =
  '"Baoli SC", "HanziPen SC", "Songti SC", "Noto Serif CJK SC", "Hiragino Sans GB", serif';

// Round / friendly — casual / family / wellness. Yuanti SC is a rounded sans.
export const FONT_ZH_ROUND =
  '"Yuanti SC", "Hiragino Sans GB", "Heiti TC", "Noto Sans CJK SC", sans-serif';
