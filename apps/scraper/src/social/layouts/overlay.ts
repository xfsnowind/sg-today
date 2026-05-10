// Layout: overlay
// Full-bleed event image + bottom dark gradient + reversed-out text.
// Magazine-cover feel. Most "safe" / classic of the four.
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
import { fitImage } from "./fit-image.js";
import { drawBrandCta } from "./cta.js";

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

  // Auto fit + blur letterbox: don't crop wide landscape sources. The
  // top masthead strip + the bottom dark gradient frame the image so the
  // upper blur band reads as intentional editorial framing.
  const filled = await fitImage(base, W, H, palette, { letterboxStyle: "blur" });

  // Bottom gradient (dark band fading to transparent) → text legibility.
  // Stronger than a typical magazine fade because the layout has to work on
  // mid-tone bases too (e.g. event-7 dog/boat — bottom isn't naturally dark).
  // Plus Memphis confetti + edge tape so the otherwise-blank margins above
  // the photo don't read as dead grey.
  const gradient = await new Promise<Buffer>((resolve) => {
    const c = createCanvas(W, H);
    const ctxC = c.getContext("2d");
    const g = ctxC.createLinearGradient(0, H, 0, H * 0.35);
    g.addColorStop(0, "rgba(0,0,0,0.92)");
    g.addColorStop(0.4, "rgba(0,0,0,0.72)");
    g.addColorStop(1, "rgba(0,0,0,0)");
    ctxC.fillStyle = g;
    ctxC.fillRect(0, 0, W, H);

    // Memphis confetti scattered around the upper margins
    const scatter: Array<[number, number, number, string, string]> = [
      [W * 0.05, 90, 14, "rhombus", palette.brand],
      [W * 0.18, 50, 10, "tri", "#ffffff"],
      [W * 0.34, 80, 12, "circle", palette.brand],
      [W * 0.5, 40, 10, "rhombus", "#ffffff"],
      [W * 0.7, 110, 14, "tri", palette.brand],
      [W * 0.92, 50, 12, "circle", "#ffffff"],
      [W * 0.05, 200, 10, "circle", "#ffffff"],
      [W * 0.95, 200, 14, "rhombus", palette.brand],
    ];
    for (const [sx, sy, sz, shape, colour] of scatter) {
      ctxC.fillStyle = colour;
      ctxC.globalAlpha = 0.85;
      ctxC.save();
      ctxC.translate(sx, sy);
      ctxC.rotate(((sx + sy) % 60) * 0.02);
      if (shape === "circle") {
        ctxC.beginPath();
        ctxC.arc(0, 0, sz, 0, Math.PI * 2);
        ctxC.fill();
      } else if (shape === "rhombus") {
        ctxC.beginPath();
        ctxC.moveTo(0, -sz);
        ctxC.lineTo(sz, 0);
        ctxC.lineTo(0, sz);
        ctxC.lineTo(-sz, 0);
        ctxC.closePath();
        ctxC.fill();
      } else {
        ctxC.beginPath();
        ctxC.moveTo(0, -sz);
        ctxC.lineTo(sz, sz);
        ctxC.lineTo(-sz, sz);
        ctxC.closePath();
        ctxC.fill();
      }
      ctxC.restore();
    }
    ctxC.globalAlpha = 1;

    // Vertical "EVENT · LIVE" tape on the left edge (rotated)
    ctxC.fillStyle = "rgba(255,255,255,0.45)";
    ctxC.font = `900 18px ${FONT_ZH}`;
    ctxC.textBaseline = "middle";
    ctxC.save();
    ctxC.translate(34, H / 2);
    ctxC.rotate(-Math.PI / 2);
    ctxC.textAlign = "center";
    ctxC.fillText((ctx.titleEn ? `${ctx.titleEn.toUpperCase()} · ` : "EVENT · ").repeat(8), 0, 0);
    ctxC.restore();
    ctxC.textBaseline = "alphabetic";
    resolve(Buffer.from(c.toBuffer("image/png")));
  });

  const textOverlay = renderText(W, H, (c2d) => {
    // CTA pill at top — primary brand action. No more "ISSUE 01" / "SG
    // TODAY" decorative copy.
    drawBrandCta(c2d, {
      platform: ctx.platform,
      x: W - 60,
      y: 60,
      align: "right",
      palette,
      font: FONT_ZH,
      style: "pill",
    });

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

    // Meta — bumped from 30→36px so venue + time read easily on phone feed.
    c2d.font = `600 36px ${FONT_ZH}`;
    c2d.fillStyle = "rgba(255,255,255,0.95)";
    c2d.fillText(ctx.venue, 60, H - 130);
    c2d.fillText(ctx.timeZh, 60, H - 78);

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
