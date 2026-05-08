// Public entry to the layouts module. Callers pick a layout by key (e.g.
// "collage") and call it with (base, ctx). To vary layouts within one post,
// pick a different key per slide.
import { layoutOverlay } from "./overlay.js";
import { layoutBlock } from "./block.js";
import { layoutWhitespace } from "./whitespace.js";
import { layoutCollage } from "./collage.js";
import { layoutCard } from "./card.js";
import type { LayoutFn } from "./types.js";

export const LAYOUT_KEYS = ["overlay", "block", "whitespace", "collage", "card"] as const;

export type LayoutKey = (typeof LAYOUT_KEYS)[number];

export const LAYOUTS: Record<LayoutKey, LayoutFn> = {
  overlay: layoutOverlay,
  block: layoutBlock,
  whitespace: layoutWhitespace,
  collage: layoutCollage,
  card: layoutCard,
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
