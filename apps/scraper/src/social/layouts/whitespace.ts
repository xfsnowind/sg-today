// Layout: whitespace
// Full-bleed event image + text placed in the natural negative space of the
// photo (top region). Drop shadow makes type readable across busy areas.
//
// Caveat: relies on the photo having a relatively clean top third. Reliable
// for greenhouse / sky / wall settings; risky for crowded or dark-top photos.
// Use when the source image cooperates.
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
  text: "#1a1a1a",
  textMuted: "#3a3a3a",
  paper: "rgba(255,255,255,0.55)",
  surface: "rgba(255,255,255,0.55)",
};

export const layoutWhitespace: LayoutFn = async (base, ctx: LayoutContext) => {
  const { width: W, height: H } = PLATFORM_DIMENSIONS[ctx.platform];
  const palette = mergePalette(DEFAULT_PALETTE, ctx.palette);

  const filled = await sharp(base).resize(W, H, { fit: "cover" }).toBuffer();

  // Soft top vignette → biases the eye to the title region without an opaque block
  const vignette = await new Promise<Buffer>((resolve) => {
    const c = createCanvas(W, H);
    const ctxC = c.getContext("2d");
    const g = ctxC.createLinearGradient(0, 0, 0, H * 0.35);
    g.addColorStop(0, palette.surface);
    g.addColorStop(1, "rgba(255,255,255,0)");
    ctxC.fillStyle = g;
    ctxC.fillRect(0, 0, W, H);
    resolve(Buffer.from(c.toBuffer("image/png")));
  });

  const textOverlay = renderText(W, H, (c2d) => {
    const indexStr = `${String(ctx.index).padStart(2, "0")} / ${String(ctx.total).padStart(
      2,
      "0",
    )}`;

    // Title — dark with soft drop shadow on bright top
    c2d.shadowColor = "rgba(0,0,0,0.35)";
    c2d.shadowBlur = 18;
    c2d.shadowOffsetY = 2;

    c2d.font = `800 68px ${FONT_ZH}`;
    c2d.fillStyle = palette.text;
    c2d.textAlign = "left";
    c2d.fillText(ctx.titleZh, 60, 140);

    c2d.font = `400 26px ${FONT_ZH}`;
    c2d.fillStyle = palette.textMuted;
    c2d.fillText(ctx.titleEn, 60, 180);

    // Index
    c2d.shadowBlur = 0;
    c2d.font = `500 22px ${FONT_ZH}`;
    c2d.fillStyle = "rgba(0,0,0,0.55)";
    c2d.textAlign = "right";
    c2d.fillText(indexStr, W - 60, 64);

    // Bottom row — drop shadow over busy region
    c2d.shadowColor = "rgba(0,0,0,0.6)";
    c2d.shadowBlur = 14;
    c2d.fillStyle = "#ffffff";
    c2d.font = `500 28px ${FONT_ZH}`;
    c2d.textAlign = "left";
    c2d.fillText(ctx.venue, 60, H - 140);
    c2d.fillText(ctx.timeZh, 60, H - 96);

    c2d.font = `800 48px ${FONT_ZH}`;
    c2d.fillStyle = palette.brand;
    c2d.textAlign = "right";
    c2d.fillText(ctx.price, W - 60, H - 96);

    c2d.shadowBlur = 0;
    c2d.fillStyle = "rgba(255,255,255,0.7)";
    c2d.font = `500 22px ${FONT_ZH}`;
    c2d.fillText(ctx.brandUrl, W - 60, H - 60);
  });

  return compositeOnBase(filled, [
    { input: vignette, top: 0, left: 0 },
    { input: textOverlay, top: 0, left: 0 },
  ]);
};
