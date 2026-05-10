// Layout: notebook
// Lined-notebook page background (cream paper + horizontal blue ruled lines
// + a red margin rule on the left), the event photo "taped" diagonally onto
// the page, and the title hand-written in a brush/handwriting CJK font.
//
// Best for journaling-style content (workshops, casual outings, family
// activities) where a personal-notes vibe lands well. Avoid for marquee
// concerts — the casual tone undersells the event.
import sharp from "sharp";
import { createCanvas } from "@napi-rs/canvas";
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
  brand: "#D4574F",
  text: "#1f2a44",
  textMuted: "#6a7a8c",
  paper: "#fbf6e9",
  surface: "#84a4d4", // ruled-line blue
};

export const layoutNotebook: LayoutFn = async (base, ctx: LayoutContext) => {
  const { width: W, height: H } = PLATFORM_DIMENSIONS[ctx.platform];
  const palette = mergePalette(DEFAULT_PALETTE, ctx.palette);

  // ---- Background: cream paper + blue ruled lines + red margin ----
  const bgCanvas = createCanvas(W, H);
  const bgCx = bgCanvas.getContext("2d");
  bgCx.fillStyle = palette.paper;
  bgCx.fillRect(0, 0, W, H);
  // Subtle paper noise
  for (let i = 0; i < 3500; i++) {
    bgCx.fillStyle = `rgba(120,90,40,${Math.random() * 0.05})`;
    bgCx.fillRect(Math.random() * W, Math.random() * H, 1.5, 1.5);
  }
  // Blue ruled horizontal lines, every 56px starting at y=160
  bgCx.strokeStyle = palette.surface;
  bgCx.globalAlpha = 0.45;
  bgCx.lineWidth = 1;
  for (let y = 160; y < H - 60; y += 56) {
    bgCx.beginPath();
    bgCx.moveTo(0, y);
    bgCx.lineTo(W, y);
    bgCx.stroke();
  }
  // Red margin rule (vertical, x=120)
  bgCx.strokeStyle = palette.brand;
  bgCx.globalAlpha = 0.55;
  bgCx.lineWidth = 2;
  bgCx.beginPath();
  bgCx.moveTo(120, 0);
  bgCx.lineTo(120, H);
  bgCx.stroke();
  // Two binder-hole circles top-left
  bgCx.globalAlpha = 0.85;
  bgCx.fillStyle = palette.paper;
  bgCx.strokeStyle = "rgba(60,60,60,0.2)";
  bgCx.lineWidth = 1.5;
  for (const cy of [90, H - 90]) {
    bgCx.beginPath();
    bgCx.arc(60, cy, 22, 0, Math.PI * 2);
    bgCx.fill();
    bgCx.stroke();
  }
  bgCx.globalAlpha = 1;

  // ---- Scrapbook doodles scattered over the lined paper to fill the empty
  // space. Mirrors the reference notebook posters (春日绿植 / 暑假放假通知)
  // where stickers + tiny doodles + tape strips fill the white page. ----

  // Scattered hand-drawn star stickers
  bgCx.fillStyle = "#FFCD3C";
  for (const [sx, sy, ss] of [
    [W * 0.86, 200, 18],
    [W * 0.32, H * 0.86, 14],
    [W * 0.7, H * 0.84, 16],
    [W * 0.18, H * 0.76, 12],
    [W * 0.92, H * 0.68, 14],
  ]) {
    bgCx.save();
    bgCx.translate(sx, sy);
    bgCx.rotate(((sx + sy) % 60) * 0.02);
    bgCx.beginPath();
    bgCx.moveTo(0, -ss);
    bgCx.lineTo(ss * 0.32, -ss * 0.32);
    bgCx.lineTo(ss, 0);
    bgCx.lineTo(ss * 0.32, ss * 0.32);
    bgCx.lineTo(0, ss);
    bgCx.lineTo(-ss * 0.32, ss * 0.32);
    bgCx.lineTo(-ss, 0);
    bgCx.lineTo(-ss * 0.32, -ss * 0.32);
    bgCx.closePath();
    bgCx.fill();
    bgCx.strokeStyle = palette.text;
    bgCx.lineWidth = 1.5;
    bgCx.stroke();
    bgCx.restore();
  }

  // Hand-drawn heart doodles
  bgCx.strokeStyle = palette.brand;
  bgCx.lineWidth = 3;
  for (const [hx, hy] of [
    [W * 0.78, 100],
    [W * 0.5, H - 240],
    [W * 0.86, H * 0.55],
    [W * 0.16, H * 0.6],
  ]) {
    bgCx.save();
    bgCx.translate(hx, hy);
    bgCx.rotate(((hx + hy) % 30) * 0.05);
    bgCx.beginPath();
    bgCx.moveTo(0, 6);
    bgCx.bezierCurveTo(-16, -10, -22, 8, 0, 22);
    bgCx.bezierCurveTo(22, 8, 16, -10, 0, 6);
    bgCx.stroke();
    bgCx.restore();
  }

  // Squiggly underlines (handwritten arrow trails) under headings
  bgCx.strokeStyle = palette.brand;
  bgCx.lineWidth = 2;
  bgCx.lineCap = "round";
  bgCx.beginPath();
  for (let x = 150; x <= 380; x += 4) {
    const y = 130 + Math.sin((x / 230) * Math.PI * 6) * 4;
    if (x === 150) bgCx.moveTo(x, y);
    else bgCx.lineTo(x, y);
  }
  bgCx.stroke();

  // Diagonal washi tape strip across the top-right corner
  bgCx.save();
  bgCx.translate(W - 180, 60);
  bgCx.rotate((28 * Math.PI) / 180);
  bgCx.fillStyle = "#FFCD3C";
  bgCx.globalAlpha = 0.7;
  bgCx.fillRect(-100, 0, 200, 30);
  bgCx.globalAlpha = 0.3;
  bgCx.fillStyle = "#ffffff";
  for (let i = -100; i < 100; i += 12) {
    bgCx.fillRect(i, 4, 4, 22);
  }
  bgCx.restore();
  bgCx.globalAlpha = 1;

  // Small plant doodle bottom-right corner: stem + 3 leaves
  bgCx.save();
  bgCx.translate(W - 130, H - 170);
  bgCx.rotate(-0.15);
  bgCx.strokeStyle = "#5a8a5a";
  bgCx.lineWidth = 3;
  bgCx.beginPath();
  bgCx.moveTo(0, 80);
  bgCx.lineTo(0, -50);
  bgCx.stroke();
  bgCx.fillStyle = "#7ab87a";
  for (const [lx, ly, la, lw, lh] of [
    [-22, -10, -0.6, 22, 9],
    [22, -32, 0.5, 22, 9],
    [-18, -50, -0.4, 18, 7],
  ]) {
    bgCx.save();
    bgCx.translate(lx, ly);
    bgCx.rotate(la);
    bgCx.beginPath();
    bgCx.ellipse(0, 0, lw, lh, 0, 0, Math.PI * 2);
    bgCx.fill();
    bgCx.restore();
  }
  bgCx.restore();

  // Small doodle "✓" check mark sticker mid-canvas right margin
  bgCx.strokeStyle = palette.brand;
  bgCx.lineWidth = 4;
  bgCx.lineCap = "round";
  bgCx.lineJoin = "round";
  bgCx.beginPath();
  bgCx.moveTo(W - 110, H * 0.42);
  bgCx.lineTo(W - 100, H * 0.42 + 14);
  bgCx.lineTo(W - 80, H * 0.42 - 14);
  bgCx.stroke();

  const bg = Buffer.from(bgCanvas.toBuffer("image/png"));

  // ---- Photo "taped" onto the page (rotated -2°) ----
  const photoW = Math.round(W * 0.72);
  const photoH = Math.round(H * 0.42);
  const photo = await fitImage(base, photoW, photoH, palette, { letterboxColour: "#ffffff" });

  // White frame around the photo (like a print stuck on the page)
  const frameMargin = 16;
  const frameW = photoW + frameMargin * 2;
  const frameH = photoH + frameMargin * 2;
  const frameCanvas = createCanvas(frameW + 60, frameH + 60);
  const fcx = frameCanvas.getContext("2d");
  // drop shadow
  for (let i = 5; i >= 0; i--) {
    fcx.fillStyle = `rgba(0,0,0,${0.04 + i * 0.012})`;
    fcx.beginPath();
    fcx.roundRect(30 + i, 35 + i, frameW - i * 1.4, frameH - i * 1.4, 4);
    fcx.fill();
  }
  fcx.fillStyle = "#ffffff";
  fcx.beginPath();
  fcx.roundRect(30, 35, frameW, frameH, 4);
  fcx.fill();
  const frame = Buffer.from(frameCanvas.toBuffer("image/png"));
  const composedPhoto = await sharp(frame)
    .composite([{ input: photo, top: 35 + frameMargin, left: 30 + frameMargin }])
    .png()
    .toBuffer();
  const rotatedPhoto = await sharp(composedPhoto)
    .rotate(-2, { background: { r: 0, g: 0, b: 0, alpha: 0 } })
    .png()
    .toBuffer();
  const rotMeta = await sharp(rotatedPhoto).metadata();
  const rotW = rotMeta.width ?? frameW;
  const rotH = rotMeta.height ?? frameH;
  const photoLeft = Math.round((W - rotW) / 2);
  const photoTop = Math.round(H * 0.22);

  // Tape strips (yellow washi) at top-left + top-right corners of the photo
  const tapeCanvas = createCanvas(120, 36);
  const tcx = tapeCanvas.getContext("2d");
  tcx.fillStyle = palette.brand;
  tcx.globalAlpha = 0.5;
  tcx.fillRect(0, 0, 120, 36);
  for (let i = 0; i < 120; i += 8) {
    tcx.globalAlpha = 0.25;
    tcx.fillStyle = "#ffffff";
    tcx.fillRect(i, 6, 3, 24);
  }
  const tape = Buffer.from(tapeCanvas.toBuffer("image/png"));
  const tapeLeft = await sharp(tape)
    .rotate(-22, { background: { r: 0, g: 0, b: 0, alpha: 0 } })
    .toBuffer();
  const tapeRight = await sharp(tape)
    .rotate(22, { background: { r: 0, g: 0, b: 0, alpha: 0 } })
    .toBuffer();

  // ---- Handwritten title + meta below the photo ----
  const captionTop = photoTop + rotH + 30;
  const textOverlay = renderText(W, H, (c2d) => {
    // Top-left "Date" annotation — handwritten timestamp.
    c2d.fillStyle = palette.brand;
    c2d.font = `900 36px ${FONT_ZH_BRUSH}`;
    c2d.textAlign = "left";
    c2d.fillText(ctx.timeZh, 150, 96);

    // Big handwritten title — kaiti / hannotate brush. fitTitle wraps
    // long Latin titles + shrinks the font so they don't overflow the
    // notebook page (was clipping "…Paintin{g}" off the right margin).
    // The italic brush font measures slightly narrower than it renders,
    // so we give a generous 360px buffer (binder holes left + decorations
    // right) and allow up to 3 wrapped lines on long Latin titles.
    const titleRaw = decodeEntities(ctx.titleZh);
    const fitted = fitTitle({
      c2d,
      text: titleRaw,
      maxWidth: W - 360,
      font: (s) => `italic 700 ${s}px ${FONT_ZH_BRUSH}`,
      startSize: 64,
      minSize: 30,
      maxLines: 3,
    });
    c2d.font = `italic 700 ${fitted.size}px ${FONT_ZH_BRUSH}`;
    c2d.fillStyle = palette.text;
    c2d.textAlign = "left";
    const titleLineH = fitted.size + 6;
    for (let i = 0; i < fitted.lines.length; i++) {
      c2d.fillText(fitted.lines[i], 150, captionTop + 40 + i * titleLineH);
    }
    const titleBottom = captionTop + 40 + fitted.lines.length * titleLineH;

    c2d.font = `italic 400 22px ${FONT_ZH_BRUSH}`;
    c2d.fillStyle = palette.textMuted;
    // EN strapline only when it differs from the rendered title (Latin
    // fallback duplicates otherwise).
    const hasEnStrap = ctx.titleEn && ctx.titleEn.trim() !== titleRaw.trim();
    if (hasEnStrap) {
      c2d.fillText(ctx.titleEn, 150, titleBottom + 4);
    }

    // Meta row — venue + price. Anchor to titleBottom (+ EN strap height
    // when present) so wrapped 2/3-line titles don't collide with the
    // venue annotation. Skip the venue render when no real venue was
    // extracted (was rendering a generic "@ Singapore" placeholder).
    const metaY = titleBottom + (hasEnStrap ? 38 : 18) + 26;
    c2d.font = `italic 600 34px ${FONT_ZH_BRUSH}`;
    c2d.fillStyle = palette.text;
    if (ctx.venue) {
      c2d.fillText(`@ ${ctx.venue}`, 150, metaY);
    }

    c2d.font = `italic 900 38px ${FONT_ZH_BRUSH}`;
    c2d.fillStyle = palette.brand;
    c2d.textAlign = "right";
    c2d.fillText(ctx.price, W - 60, metaY);

    // Tiny doodle: a brand-coloured arrow → near the title
    c2d.fillStyle = palette.brand;
    c2d.font = `900 38px ${FONT_ZH_BRUSH}`;
    c2d.textAlign = "left";
    c2d.fillText("→", 150, metaY + 58);

    drawBrandCta(c2d, {
      platform: ctx.platform,
      x: 150,
      y: H - 60,
      align: "left",
      palette,
      font: FONT_ZH_BRUSH,
      style: "pill",
    });
  });

  return compositeOnBase(bg, [
    { input: rotatedPhoto, top: photoTop, left: photoLeft },
    { input: tapeLeft, top: photoTop - 18, left: photoLeft + 30 },
    { input: tapeRight, top: photoTop - 18, left: photoLeft + rotW - 130 },
    { input: textOverlay, top: 0, left: 0 },
  ]);
};
