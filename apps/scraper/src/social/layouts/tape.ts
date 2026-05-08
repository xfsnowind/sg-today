// Layout: tape
// Photo "taped" to a paper background using two semi-transparent washi-style
// strips at the top corners. Handwriting / journal feel. Photo doesn't get
// rotated — the tape strips do (subtly different angles each).
//
// Best for workshops, family-friendly events, casual outdoor activities —
// anywhere a slightly handmade vibe reads as warm rather than off-brand.
import sharp from "sharp";
import { createCanvas, loadImage } from "@napi-rs/canvas";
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
  textMuted: "#5a5a5a",
  paper: "#f4ede0",
  surface: "#ffffff",
};

export const layoutTape: LayoutFn = async (base, ctx: LayoutContext) => {
  const { width: W, height: H } = PLATFORM_DIMENSIONS[ctx.platform];
  const palette = mergePalette(DEFAULT_PALETTE, ctx.palette);

  // Paper bg w/ subtle noise
  const bgCanvas = createCanvas(W, H);
  const bgCtx = bgCanvas.getContext("2d");
  bgCtx.fillStyle = palette.paper;
  bgCtx.fillRect(0, 0, W, H);
  for (let i = 0; i < 2500; i++) {
    bgCtx.fillStyle = `rgba(120,90,40,${Math.random() * 0.04})`;
    bgCtx.fillRect(Math.random() * W, Math.random() * H, 1.5, 1.5);
  }
  const bg = Buffer.from(bgCanvas.toBuffer("image/png"));

  // Photo card — flat, no rotation
  const photoMargin = 90;
  const photoTop = 220;
  const photoW = W - photoMargin * 2;
  const photoH = Math.round(H * 0.55);

  const photo = await sharp(base).resize(photoW, photoH, { fit: "cover" }).toBuffer();
  const photoImg = await loadImage(photo);
  const cardCanvas = createCanvas(photoW + 40, photoH + 40);
  const cardCtx = cardCanvas.getContext("2d");
  for (let i = 4; i >= 0; i--) {
    cardCtx.fillStyle = `rgba(0,0,0,${0.05 + i * 0.015})`;
    cardCtx.fillRect(20 + i, 20 + i, photoW, photoH);
  }
  cardCtx.drawImage(photoImg, 20, 20, photoW, photoH);
  const card = Buffer.from(cardCanvas.toBuffer("image/png"));

  // Two tape strips. Drawn with a very pale palette.brand tint so they read
  // as washi tape that picks up the slide's accent colour without being loud.
  function makeTape(angleDeg: number, len: number, thickness: number): Buffer {
    const c = createCanvas(len + 40, len + 40);
    const ctx = c.getContext("2d");
    ctx.translate((len + 40) / 2, (len + 40) / 2);
    ctx.rotate((angleDeg * Math.PI) / 180);
    // Drop shadow
    ctx.fillStyle = "rgba(0,0,0,0.18)";
    ctx.fillRect(-len / 2 + 4, -thickness / 2 + 4, len, thickness);
    // Tape body — translucent paper-toned with brand tint
    ctx.fillStyle = palette.brand;
    ctx.globalAlpha = 0.35;
    ctx.fillRect(-len / 2, -thickness / 2, len, thickness);
    ctx.globalAlpha = 0.18;
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(-len / 2, -thickness / 2, len, thickness);
    // Diagonal noise lines suggesting fabric grain
    ctx.globalAlpha = 0.12;
    ctx.strokeStyle = "rgba(0,0,0,0.6)";
    ctx.lineWidth = 0.6;
    for (let x = -len / 2; x < len / 2; x += 4) {
      ctx.beginPath();
      ctx.moveTo(x, -thickness / 2);
      ctx.lineTo(x + thickness, thickness / 2);
      ctx.stroke();
    }
    return Buffer.from(c.toBuffer("image/png"));
  }

  const tapeLen = 220;
  const tapeThick = 56;
  const tapeLeft = makeTape(-22, tapeLen, tapeThick);
  const tapeRight = makeTape(28, tapeLen, tapeThick);

  // Caption / meta in the margins
  const textOverlay = renderText(W, H, (c2d) => {
    // Title above photo — handwritten-ish (italic) to match journal vibe
    c2d.font = `italic 800 56px ${FONT_ZH}`;
    c2d.fillStyle = palette.text;
    c2d.textAlign = "left";
    c2d.fillText(ctx.titleZh, photoMargin, photoTop - 60);

    c2d.font = `400 22px ${FONT_ZH}`;
    c2d.fillStyle = palette.textMuted;
    c2d.fillText(ctx.titleEn, photoMargin, photoTop - 26);

    // Below photo: meta + price
    const metaTop = photoTop + photoH + 70;
    c2d.font = `500 26px ${FONT_ZH}`;
    c2d.fillStyle = palette.text;
    c2d.fillText(ctx.venue, photoMargin, metaTop);
    c2d.fillStyle = palette.textMuted;
    c2d.fillText(ctx.timeZh, photoMargin, metaTop + 36);

    c2d.font = `900 44px ${FONT_ZH}`;
    c2d.fillStyle = palette.brand;
    c2d.textAlign = "right";
    c2d.fillText(ctx.price, W - photoMargin, metaTop + 24);

    c2d.font = `500 18px ${FONT_ZH}`;
    c2d.fillStyle = palette.textMuted;
    c2d.textAlign = "right";
    c2d.fillText(ctx.brandUrl, W - photoMargin, H - 60);
  });

  return compositeOnBase(bg, [
    { input: card, top: photoTop - 20, left: photoMargin - 20 },
    // Tape strips at the upper corners of the photo card
    { input: tapeLeft, top: photoTop - 60, left: photoMargin - 50 },
    { input: tapeRight, top: photoTop - 60, left: W - photoMargin - tapeLen + 40 },
    { input: textOverlay, top: 0, left: 0 },
  ]);
};
