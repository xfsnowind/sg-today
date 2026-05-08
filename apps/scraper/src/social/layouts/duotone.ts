// Layout: duotone
// Photo is mapped to a two-colour gradient (palette.surface for dark tones,
// palette.brand for highlights) — a classic posterised editorial effect.
// Strong unified colour story: the slide's mood follows palette.brand
// directly, more so than a tinted overlay would.
//
// Best for photographic bases where a unified colour identity matters more
// than literal colours (concerts, sports, performance, abstract events).
// Avoid for promotional posters with on-poster type — duotone destroys
// readability of poster text.
import sharp from "sharp";
import { compositeOnBase, renderText } from "../image.js";
import { fitImage } from "./fit-image.js";
import { PLATFORM_DIMENSIONS } from "../types.js";
import {
  FONT_ZH,
  type LayoutContext,
  type LayoutFn,
  type LayoutPalette,
  mergePalette,
} from "./types.js";

const DEFAULT_PALETTE: LayoutPalette = {
  brand: "#FF6B35",
  text: "#ffffff",
  textMuted: "rgba(255,255,255,0.78)",
  paper: "#ffffff",
  surface: "#0d0d0d",
};

function hexToRgb(hex: string): { r: number; g: number; b: number } {
  const n = parseInt(hex.replace("#", ""), 16);
  return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255 };
}

export const layoutDuotone: LayoutFn = async (base, ctx: LayoutContext) => {
  const { width: W, height: H } = PLATFORM_DIMENSIONS[ctx.platform];
  const palette = mergePalette(DEFAULT_PALETTE, ctx.palette);

  // Pull base into greyscale luminance, then map L → linear blend of two colours.
  // Content-aware fit so posters keep their type intact under the duotone wash.
  const fitted = await fitImage(base, W, H, palette);
  const grey = await sharp(fitted).greyscale().raw().toBuffer({ resolveWithObject: true });

  const dark = hexToRgb(palette.surface);
  const light = hexToRgb(palette.brand);

  const out = Buffer.alloc(W * H * 3);
  // grey buffer: 1 channel after greyscale + raw → length = W*H
  const px = grey.data;
  for (let i = 0; i < px.length; i++) {
    const t = px[i] / 255; // 0..1
    out[i * 3] = Math.round(dark.r + (light.r - dark.r) * t);
    out[i * 3 + 1] = Math.round(dark.g + (light.g - dark.g) * t);
    out[i * 3 + 2] = Math.round(dark.b + (light.b - dark.b) * t);
  }
  const duotoneBuf = await sharp(out, {
    raw: { width: W, height: H, channels: 3 },
  })
    .png()
    .toBuffer();

  // Bottom dark gradient for legibility
  const gradient = await (async () => {
    const { createCanvas } = await import("@napi-rs/canvas");
    const c = createCanvas(W, H);
    const cx = c.getContext("2d");
    const g = cx.createLinearGradient(0, H, 0, H * 0.45);
    g.addColorStop(0, "rgba(0,0,0,0.78)");
    g.addColorStop(1, "rgba(0,0,0,0)");
    cx.fillStyle = g;
    cx.fillRect(0, 0, W, H);
    return Buffer.from(c.toBuffer("image/png"));
  })();

  const textOverlay = renderText(W, H, (c2d) => {
    c2d.font = `500 22px ${FONT_ZH}`;
    c2d.fillStyle = "rgba(255,255,255,0.7)";
    c2d.textAlign = "left";
    c2d.fillText(ctx.brandUrl, 60, 64);

    // Title
    c2d.font = `900 76px ${FONT_ZH}`;
    c2d.fillStyle = "#ffffff";
    c2d.fillText(ctx.titleZh, 60, H - 240);

    c2d.font = `400 26px ${FONT_ZH}`;
    c2d.fillStyle = "rgba(255,255,255,0.78)";
    c2d.fillText(ctx.titleEn, 60, H - 200);

    // Meta
    c2d.font = `500 28px ${FONT_ZH}`;
    c2d.fillStyle = "rgba(255,255,255,0.92)";
    c2d.fillText(ctx.venue, 60, H - 130);
    c2d.fillText(ctx.timeZh, 60, H - 90);

    // Price — paper colour for max contrast against duotone field
    c2d.font = `900 48px ${FONT_ZH}`;
    c2d.fillStyle = palette.paper;
    c2d.textAlign = "right";
    c2d.fillText(ctx.price, W - 60, H - 90);
  });

  return compositeOnBase(duotoneBuf, [
    { input: gradient, top: 0, left: 0 },
    { input: textOverlay, top: 0, left: 0 },
  ]);
};
