// Layout: card
// Thin wrapper around the legacy createEventSlide() in image.ts: a framed
// image card on top, a meta row with title/venue/time/price below.
//
// Kept for continuity (existing rednote/instagram templates use it) and as a
// "safe fallback" when the user wants a recognisable, non-experimental look.
// Unlike the other 4 layouts, card requires a category-keyed gradient pair —
// we derive a sensible pair from ctx.palette so the layout stays atomic.
import { createEventSlide } from "../image.js";
import { type LayoutContext, type LayoutFn, type LayoutPalette, mergePalette } from "./types.js";

const DEFAULT_PALETTE: LayoutPalette = {
  brand: "#FF6B35",
  text: "#1a1a1a",
  textMuted: "#5a5a5a",
  paper: "#f4ede0",
  surface: "#e0f0ff", // soft arts-tone fallback for the gradient pair
};

export const layoutCard: LayoutFn = async (base, ctx: LayoutContext) => {
  const palette = mergePalette(DEFAULT_PALETTE, ctx.palette);

  // Translate palette → the (light, lighter) gradient pair createEventSlide
  // expects. Use surface and a brightened-towards-paper variant so the pair
  // reads as a coherent tone rather than a random ramp.
  const gradient: [string, string] = [palette.surface, palette.paper];

  return createEventSlide(
    ctx.platform,
    ctx.index,
    ctx.total,
    ctx.titleZh,
    ctx.venue,
    ctx.timeZh,
    ctx.price,
    base,
    gradient,
    "", // legacy emoji slot — unused by createEventSlide
    "arts", // category key — only affects gradient pick, which we already supplied
  );
};
