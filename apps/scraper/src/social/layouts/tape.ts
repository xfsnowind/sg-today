// Layout: tape
// Photo "taped" to a paper background using two semi-transparent washi-style
// strips at the top corners. Handwriting / journal feel. Photo doesn't get
// rotated — the tape strips do (subtly different angles each).
//
// Best for workshops, family-friendly events, casual outdoor activities —
// anywhere a slightly handmade vibe reads as warm rather than off-brand.
import { createCanvas, loadImage } from "@napi-rs/canvas";
import { compositeOnBase, renderText } from "../image.js";
import { fitImage } from "./fit-image.js";
import { PLATFORM_DIMENSIONS } from "../types.js";
import {
  FONT_ZH_BRUSH,
  type LayoutContext,
  type LayoutFn,
  type LayoutPalette,
  mergePalette,
} from "./types.js";
import { drawBrandCta } from "./cta.js";
import { fitTitle, decodeEntities } from "./text-fit.js";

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

  // Paper bg w/ subtle noise + scrapbook ornaments. The reference 暑假放假
  // and 春日绿植 posters cover the paper margins with stickers / flowers /
  // hearts; without ornaments the band above + below the photo reads dead.
  const bgCanvas = createCanvas(W, H);
  const bgCtx = bgCanvas.getContext("2d");
  bgCtx.fillStyle = palette.paper;
  bgCtx.fillRect(0, 0, W, H);
  for (let i = 0; i < 2500; i++) {
    bgCtx.fillStyle = `rgba(120,90,40,${Math.random() * 0.04})`;
    bgCtx.fillRect(Math.random() * W, Math.random() * H, 1.5, 1.5);
  }

  // Scattered hand-drawn star stickers
  bgCtx.fillStyle = palette.brand;
  for (const [sx, sy, ss] of [
    [W * 0.06, 80, 12],
    [W * 0.94, 130, 14],
    [W * 0.5, 50, 10],
    [W * 0.92, H - 280, 12],
    [W * 0.08, H - 280, 14],
    [W * 0.5, H - 60, 10],
    [W * 0.05, H * 0.5, 10],
    [W * 0.95, H * 0.5, 10],
  ]) {
    bgCtx.beginPath();
    bgCtx.moveTo(sx, sy - ss);
    bgCtx.lineTo(sx + ss * 0.32, sy - ss * 0.32);
    bgCtx.lineTo(sx + ss, sy);
    bgCtx.lineTo(sx + ss * 0.32, sy + ss * 0.32);
    bgCtx.lineTo(sx, sy + ss);
    bgCtx.lineTo(sx - ss * 0.32, sy + ss * 0.32);
    bgCtx.lineTo(sx - ss, sy);
    bgCtx.lineTo(sx - ss * 0.32, sy - ss * 0.32);
    bgCtx.closePath();
    bgCtx.fill();
  }

  // Hand-drawn heart doodles in the margins
  bgCtx.strokeStyle = palette.brand;
  bgCtx.lineWidth = 3;
  for (const [hx, hy] of [
    [W * 0.18, 100],
    [W * 0.82, 80],
    [W * 0.86, H - 220],
    [W * 0.16, H - 200],
  ]) {
    bgCtx.save();
    bgCtx.translate(hx, hy);
    bgCtx.rotate(((hx + hy) % 30) * 0.04);
    bgCtx.beginPath();
    bgCtx.moveTo(0, 6);
    bgCtx.bezierCurveTo(-14, -10, -20, 8, 0, 20);
    bgCtx.bezierCurveTo(20, 8, 14, -10, 0, 6);
    bgCtx.stroke();
    bgCtx.restore();
  }

  // Squiggle underline below the title (left side)
  bgCtx.strokeStyle = palette.brand;
  bgCtx.lineWidth = 2;
  bgCtx.lineCap = "round";
  bgCtx.beginPath();
  for (let x = W * 0.08; x <= W * 0.5; x += 4) {
    const y = 200 + Math.sin(((x - W * 0.08) / (W * 0.42)) * Math.PI * 6) * 4;
    if (x === W * 0.08) bgCtx.moveTo(x, y);
    else bgCtx.lineTo(x, y);
  }
  bgCtx.stroke();

  // Tiny dotted hairline under the photo as a "page divider"
  bgCtx.fillStyle = "rgba(0,0,0,0.2)";
  for (let i = 0; i < 30; i++) {
    bgCtx.beginPath();
    bgCtx.arc(60 + i * 22, H - 220, 2, 0, Math.PI * 2);
    bgCtx.fill();
  }

  const bg = Buffer.from(bgCanvas.toBuffer("image/png"));

  // Photo card — flat, no rotation
  const photoMargin = 90;
  const photoTop = 220;
  const photoW = W - photoMargin * 2;
  const photoH = Math.round(H * 0.55);

  const photo = await fitImage(base, photoW, photoH, palette);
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
    // Title above photo — handwritten-ish (italic) to match journal vibe.
    // fitTitle keeps long Latin titles inside the page margins.
    const titleRaw = decodeEntities(ctx.titleZh);
    const fitted = fitTitle({
      c2d,
      text: titleRaw,
      maxWidth: W - photoMargin * 2,
      font: (s) => `italic 800 ${s}px ${FONT_ZH_BRUSH}`,
      startSize: 56,
      minSize: 32,
      maxLines: 1,
    });
    c2d.font = `italic 800 ${fitted.size}px ${FONT_ZH_BRUSH}`;
    c2d.fillStyle = palette.text;
    c2d.textAlign = "left";
    c2d.fillText(fitted.lines[0], photoMargin, photoTop - 60);

    c2d.font = `400 22px ${FONT_ZH_BRUSH}`;
    c2d.fillStyle = palette.textMuted;
    if (ctx.titleEn && ctx.titleEn.trim() !== titleRaw.trim()) {
      c2d.fillText(ctx.titleEn, photoMargin, photoTop - 26);
    }

    // Below photo: meta + price — bumped from 26→32px.
    const metaTop = photoTop + photoH + 70;
    c2d.font = `600 32px ${FONT_ZH_BRUSH}`;
    c2d.fillStyle = palette.text;
    c2d.fillText(ctx.venue, photoMargin, metaTop);
    c2d.fillStyle = palette.textMuted;
    c2d.fillText(ctx.timeZh, photoMargin, metaTop + 44);

    c2d.font = `900 50px ${FONT_ZH_BRUSH}`;
    c2d.fillStyle = palette.brand;
    c2d.textAlign = "right";
    c2d.fillText(ctx.price, W - photoMargin, metaTop + 30);

    drawBrandCta(c2d, {
      platform: ctx.platform,
      x: W - photoMargin,
      y: H - 60,
      align: "right",
      palette,
      font: FONT_ZH_BRUSH,
      style: "pill",
    });
  });

  return compositeOnBase(bg, [
    { input: card, top: photoTop - 20, left: photoMargin - 20 },
    // Tape strips at the upper corners of the photo card
    { input: tapeLeft, top: photoTop - 60, left: photoMargin - 50 },
    { input: tapeRight, top: photoTop - 60, left: W - photoMargin - tapeLen + 40 },
    { input: textOverlay, top: 0, left: 0 },
  ]);
};
