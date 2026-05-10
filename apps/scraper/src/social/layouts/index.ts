// Public entry to the layouts module. Callers pick a layout by key (e.g.
// "collage") and call it with (base, ctx). To vary layouts within one post,
// pick a different key per slide.
//
// Side effect: importing this module triggers fancy-font registration so
// FONT_ZH_BRUSH / FONT_ZH_DISPLAY / FONT_ZH_ROUND stacks can find their
// macOS-native faces (Hannotate / Xingkai / Kaiti / Baoli / Yuanti).
// See ./register-fonts.ts for why this is needed.
import { ensureFancyFontsRegistered } from "./register-fonts.js";
ensureFancyFontsRegistered();

import { layoutOverlay } from "./overlay.js";
import { layoutBlock } from "./block.js";
import { layoutWhitespace } from "./whitespace.js";
import { layoutCollage } from "./collage.js";
import { layoutCard } from "./card.js";
import { layoutPolaroid } from "./polaroid.js";
import { layoutEditorial } from "./editorial.js";
import { layoutFrame } from "./frame.js";
import { layoutTape } from "./tape.js";
import { layoutDuotone } from "./duotone.js";
import { layoutQuote } from "./quote.js";
import { layoutMagazine } from "./magazine.js";
import { layoutStamp } from "./stamp.js";
import { layoutNotebook } from "./notebook.js";
import { layoutRibbon } from "./ribbon.js";
import { layoutClipping } from "./clipping.js";
import { layoutSplit } from "./split.js";
import { layoutFestival } from "./festival.js";
import { layoutBubble } from "./bubble.js";
import { layoutPinned } from "./pinned.js";
import type { LayoutFn } from "./types.js";

export const LAYOUT_KEYS = [
  "overlay",
  "block",
  "whitespace",
  "collage",
  "card",
  "polaroid",
  "editorial",
  "frame",
  "tape",
  "duotone",
  "quote",
  "magazine",
  "stamp",
  "notebook",
  "ribbon",
  "clipping",
  "split",
  "festival",
  "bubble",
  "pinned",
] as const;

export type LayoutKey = (typeof LAYOUT_KEYS)[number];

export const LAYOUTS: Record<LayoutKey, LayoutFn> = {
  overlay: layoutOverlay,
  block: layoutBlock,
  whitespace: layoutWhitespace,
  collage: layoutCollage,
  card: layoutCard,
  polaroid: layoutPolaroid,
  editorial: layoutEditorial,
  frame: layoutFrame,
  tape: layoutTape,
  duotone: layoutDuotone,
  quote: layoutQuote,
  magazine: layoutMagazine,
  stamp: layoutStamp,
  notebook: layoutNotebook,
  ribbon: layoutRibbon,
  clipping: layoutClipping,
  split: layoutSplit,
  festival: layoutFestival,
  bubble: layoutBubble,
  pinned: layoutPinned,
};

export type { LayoutContext, LayoutFn, LayoutPalette } from "./types.js";
export { FALLBACK_PALETTE, mergePalette } from "./types.js";
export { PALETTES, PALETTE_NAMES, type PaletteName } from "./palettes.js";
export {
  deriveBrandFromImage,
  derivePaletteFromImage,
  closestPreset,
  type BrandFromImageOptions,
} from "./auto-color.js";
