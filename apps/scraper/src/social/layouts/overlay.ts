// Layout: overlay
// Full-bleed event image + bottom dark gradient + reversed-out text.
// Magazine-cover feel. Most "safe" / classic of the four.
import sharp from "sharp";
import { createCanvas } from "@napi-rs/canvas";
import { compositeOnBase, renderText } from "../image.js";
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
  paper: "#000000",
  surface: "rgba(0,0,0,0.85)",
};

export const layoutOverlay: LayoutFn = async (base, ctx: LayoutContext) => {
  const { width: W, height: H } = PLATFORM_DIMENSIONS[ctx.platform];
  const palette = mergePalette(DEFAULT_PALETTE, ctx.palette);

  const filled = await sharp(base).resize(W, H, { fit: "cover" }).toBuffer();

  // Bottom gradient (dark band fading to transparent) → text legibility.
  // Stronger than a typical magazine fade because the layout has to work on
  // mid-tone bases too (e.g. event-7 dog/boat — bottom isn't naturally dark).
  const gradient = await new Promise<Buffer>((resolve) => {
    const c = createCanvas(W, H);
    const ctxC = c.getContext("2d");
    const g = ctxC.createLinearGradient(0, H, 0, H * 0.35);
    g.addColorStop(0, "rgba(0,0,0,0.92)");
    g.addColorStop(0.4, "rgba(0,0,0,0.72)");
    g.addColorStop(1, "rgba(0,0,0,0)");
    ctxC.fillStyle = g;
    ctxC.fillRect(0, 0, W, H);
    resolve(Buffer.from(c.toBuffer("image/png")));
  });

  const textOverlay = renderText(W, H, (c2d) => {
    // Top row — brand only (carousel page indicator is rendered by the platform)
    c2d.font = `500 22px ${FONT_ZH}`;
    c2d.fillStyle = "rgba(255,255,255,0.7)";
    c2d.textAlign = "left";
    c2d.fillText(ctx.brandUrl, 60, 64);

    // Title — drop shadow so type stays legible even when the gradient lands
    // on a mid-tone region of the photo.
    c2d.shadowColor = "rgba(0,0,0,0.85)";
    c2d.shadowBlur = 18;
    c2d.shadowOffsetY = 2;

    // Always white: this layout is designed for type on a dark gradient,
    // and presets that override palette.text to a dark colour (e.g. sunset
    // for warm photos) defeat the gradient's contrast guarantee.
    c2d.font = `800 76px ${FONT_ZH}`;
    c2d.fillStyle = "#ffffff";
    c2d.textAlign = "left";
    c2d.fillText(ctx.titleZh, 60, H - 240);

    c2d.font = `400 28px ${FONT_ZH}`;
    c2d.fillStyle = "rgba(255,255,255,0.78)";
    c2d.fillText(ctx.titleEn, 60, H - 200);

    // Meta
    c2d.font = `500 30px ${FONT_ZH}`;
    c2d.fillStyle = "rgba(255,255,255,0.92)";
    c2d.fillText(ctx.venue, 60, H - 130);
    c2d.fillText(ctx.timeZh, 60, H - 80);

    // Price right
    c2d.font = `800 44px ${FONT_ZH}`;
    c2d.fillStyle = palette.brand;
    c2d.textAlign = "right";
    c2d.fillText(ctx.price, W - 60, H - 80);

    c2d.shadowBlur = 0;
  });

  return compositeOnBase(filled, [
    { input: gradient, top: 0, left: 0 },
    { input: textOverlay, top: 0, left: 0 },
  ]);
};
