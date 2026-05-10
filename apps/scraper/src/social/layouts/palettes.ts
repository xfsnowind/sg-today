// Named palette presets — pick by semantic name (sunset, oceanic, …) and pass
// to a layout via ctx.palette. Each preset is a complete LayoutPalette so any
// layout can consume it without merging caveats.
//
// Naming is semantic (mood / setting), not functional ("warm" / "cool"), so the
// caller picks by vibe of the event ("a forest workshop" → forest, "a synthwave
// gig" → neon) rather than by colour theory. To layer mood across a 8-slide
// carousel, alternate two presets.
import type { LayoutPalette } from "./types.js";

export const PALETTES = {
  // Warm orange/red — default brand. Marquee events, signature venues.
  sunset: {
    brand: "#FF6B35",
    text: "#1a1a1a",
    textMuted: "#5a4a30",
    paper: "#f4ede0",
    surface: "#2c4a2e",
  },
  // Deep blues. Concerts, nightlife, photography.
  oceanic: {
    brand: "#0EA5E9",
    text: "#0b1320",
    textMuted: "#475569",
    paper: "#e6f0fa",
    surface: "#0f3357",
  },
  // Forest green. Nature, wildlife, parks, gardens.
  forest: {
    brand: "#2F855A",
    text: "#1a2418",
    textMuted: "#3f5b3a",
    paper: "#eaf0e3",
    surface: "#1f3a23",
  },
  // Black + white. Photography exhibitions, modern art, architectural events.
  mono: {
    brand: "#111111",
    text: "#0a0a0a",
    textMuted: "#525252",
    paper: "#f5f5f5",
    surface: "#1a1a1a",
  },
  // Magenta + cyan glow. K-pop, EDM, gaming, street culture.
  neon: {
    brand: "#FF2E93",
    text: "#0d0e1a",
    textMuted: "#5b5d70",
    paper: "#1a1530",
    surface: "#2a1245",
  },
  // Soft pink/peach. Family, weddings, brunch, wellness.
  pastel: {
    brand: "#F472B6",
    text: "#3a2a3a",
    textMuted: "#7a5d72",
    paper: "#fdf2f8",
    surface: "#fce7f3",
  },
  // Indigo + bone. Literature, film, theatre, classical.
  ink: {
    brand: "#3730A3",
    text: "#1a1a2e",
    textMuted: "#4f4b7a",
    paper: "#f3f0e8",
    surface: "#1e1b3a",
  },
  // Coral + cream. Food, summer, beach, festivals.
  coral: {
    brand: "#F43F5E",
    text: "#3a1a1a",
    textMuted: "#7a4a4a",
    paper: "#fff4ec",
    surface: "#7a2a3a",
  },
  // Citrus yellow. Family, brunch, food markets, sunny outdoor events.
  lemon: {
    brand: "#F59E0B",
    text: "#3a2a0a",
    textMuted: "#7a5a1a",
    paper: "#fffbe6",
    surface: "#3a2a0a",
  },
  // Wine purple. Theatre, opera, wine tastings, late-night performances.
  plum: {
    brand: "#9333EA",
    text: "#2a1a3a",
    textMuted: "#5a3a7a",
    paper: "#f5edf8",
    surface: "#3a1a4a",
  },
  // Muted green-grey. Wellness, yoga, mindfulness, herbal / nature workshops.
  sage: {
    brand: "#84A98C",
    text: "#2a3a2a",
    textMuted: "#52796F",
    paper: "#f0ece2",
    surface: "#354F52",
  },
  // Earthy red-brown. Heritage, pottery, archaeology, traditional crafts.
  terracotta: {
    brand: "#C0573A",
    text: "#3a1a14",
    textMuted: "#7a4a3a",
    paper: "#f5ebe0",
    surface: "#5a2a1f",
  },
  // Royal blue. Sports, tech, urban / civic events, business panels.
  cobalt: {
    brand: "#1D4ED8",
    text: "#0b1530",
    textMuted: "#3b5b9a",
    paper: "#eaf0fb",
    surface: "#0b2057",
  },
  // Warm metallic gold. Premium / signature events, gala, awards, fine dining.
  gold: {
    brand: "#D4A017",
    text: "#2a1f0a",
    textMuted: "#7a5a2a",
    paper: "#faf3df",
    surface: "#3a2a14",
  },
} as const satisfies Record<string, LayoutPalette>;

export type PaletteName = keyof typeof PALETTES;

export const PALETTE_NAMES = Object.keys(PALETTES) as PaletteName[];
