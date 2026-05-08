// Public entry to the layouts module. Callers pick a layout by key (e.g.
// "collage") and call it with (base, ctx). To vary layouts within one post,
// pick a different key per slide.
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
import { layoutGrid } from "./grid.js";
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
  "grid",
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
  grid: layoutGrid,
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
