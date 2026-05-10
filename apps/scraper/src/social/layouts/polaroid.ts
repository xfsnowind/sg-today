// Layout: polaroid
// A single centred polaroid-style photo card sits on a paper-toned background.
// Thick white frame, fat bottom margin (the polaroid "label area"), small
// rotation, soft drop shadow. Text — title, venue, time, price — lives
// outside the polaroid on the surrounding paper, magazine-caption style.
//
// Reads as a physical object on a desk. Best for single-strong-photo events
// (food, single-portrait shows, candid scenes) — busy posters can clip oddly
// inside the tight aspect ratio.
import sharp from "sharp";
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

const DEFAULT_PALETTE: LayoutPalette = {
  brand: "#FF6B35",
  text: "#1a1a1a",
  textMuted: "#5a5a5a",
  paper: "#efe7d8",
  surface: "#ffffff",
};

export const layoutPolaroid: LayoutFn = async (base, ctx: LayoutContext) => {
  const { width: W, height: H } = PLATFORM_DIMENSIONS[ctx.platform];
  const palette = mergePalette(DEFAULT_PALETTE, ctx.palette);

  // ---- Paper background w/ subtle noise + scrapbook decorations ----
  // The polaroid sits centred with paper margins around it; without any
  // accents, the upper-left + bottom-right corners read as dead space. We
  // sprinkle small physical-object decorations (washi tape strips, a
  // brand-coloured paper-clip silhouette, a date-stamp blob) so the slide
  // feels like a curated scrapbook page rather than a single floating photo.
  const bgCanvas = createCanvas(W, H);
  const bgCtx = bgCanvas.getContext("2d");
  bgCtx.fillStyle = palette.paper;
  bgCtx.fillRect(0, 0, W, H);
  for (let i = 0; i < 3500; i++) {
    bgCtx.fillStyle = `rgba(120,90,40,${Math.random() * 0.04})`;
    bgCtx.fillRect(Math.random() * W, Math.random() * H, 1.5, 1.5);
  }

  // Three washi tape strips at scattered angles (top-right, bottom-left,
  // bottom-right) — modelled on the scrapbook references where masking tape
  // anchors the photo to the page in multiple corners.
  for (const [tx, ty, tr, tc] of [
    [W - 140, 50, 18, palette.brand],
    [120, H - 280, -22, "#FFCD3C"],
    [W - 180, H - 320, 14, palette.brand],
    [W * 0.5, H - 30, -6, "#FFCD3C"],
  ]) {
    bgCtx.save();
    bgCtx.translate(tx as number, ty as number);
    bgCtx.rotate(((tr as number) * Math.PI) / 180);
    bgCtx.fillStyle = tc as string;
    bgCtx.globalAlpha = 0.65;
    bgCtx.fillRect(-100, 0, 200, 32);
    bgCtx.globalAlpha = 0.3;
    bgCtx.fillStyle = "#ffffff";
    for (let i = -100; i < 100; i += 12) {
      bgCtx.fillRect(i, 4, 4, 24);
    }
    bgCtx.restore();
  }
  bgCtx.globalAlpha = 1;

  // Hand-drawn star sticker bottom-left as a "sticker on the scrapbook page"
  bgCtx.save();
  bgCtx.translate(80, H - 190);
  bgCtx.rotate(-0.18);
  bgCtx.fillStyle = "#FFCD3C";
  const ss = 26;
  bgCtx.beginPath();
  bgCtx.moveTo(0, -ss);
  bgCtx.lineTo(ss * 0.32, -ss * 0.32);
  bgCtx.lineTo(ss, 0);
  bgCtx.lineTo(ss * 0.32, ss * 0.32);
  bgCtx.lineTo(0, ss);
  bgCtx.lineTo(-ss * 0.32, ss * 0.32);
  bgCtx.lineTo(-ss, 0);
  bgCtx.lineTo(-ss * 0.32, -ss * 0.32);
  bgCtx.closePath();
  bgCtx.fill();
  bgCtx.strokeStyle = palette.text;
  bgCtx.lineWidth = 2;
  bgCtx.stroke();
  bgCtx.restore();

  // Heart-doodle sticker mid-right (small, inked outline)
  bgCtx.save();
  bgCtx.translate(W - 90, H * 0.5);
  bgCtx.rotate(0.2);
  bgCtx.strokeStyle = palette.brand;
  bgCtx.lineWidth = 4;
  bgCtx.beginPath();
  bgCtx.moveTo(0, 8);
  bgCtx.bezierCurveTo(-22, -16, -28, 12, 0, 28);
  bgCtx.bezierCurveTo(28, 12, 22, -16, 0, 8);
  bgCtx.stroke();
  bgCtx.restore();

  // Brand-coloured paper-clip silhouette top-left corner — pure decoration
  // (no text). A short brand-coloured stroke + small dot reads as a clip
  // holding the polaroid to the page.
  bgCtx.save();
  bgCtx.translate(110, 110);
  bgCtx.rotate((-15 * Math.PI) / 180);
  bgCtx.strokeStyle = palette.brand;
  bgCtx.lineWidth = 5;
  bgCtx.lineCap = "round";
  bgCtx.beginPath();
  bgCtx.moveTo(-44, -28);
  bgCtx.lineTo(36, -28);
  bgCtx.arc(36, 0, 28, -Math.PI / 2, Math.PI / 2);
  bgCtx.lineTo(-30, 28);
  bgCtx.arc(-30, 8, 20, Math.PI / 2, -Math.PI / 2, true);
  bgCtx.lineTo(20, -12);
  bgCtx.stroke();
  bgCtx.restore();

  // Tiny scattered ink dots for depth
  bgCtx.fillStyle = palette.textMuted;
  bgCtx.globalAlpha = 0.25;
  for (let i = 0; i < 18; i++) {
    const x = Math.random() * W;
    const y = Math.random() * H;
    const r = 1 + Math.random() * 2.5;
    bgCtx.beginPath();
    bgCtx.arc(x, y, r, 0, Math.PI * 2);
    bgCtx.fill();
  }
  bgCtx.globalAlpha = 1;

  const bg = Buffer.from(bgCanvas.toBuffer("image/png"));

  // ---- Polaroid card (square-ish photo + thick bottom margin) ----
  // Polaroid dimensions: ~70% of canvas width, ~55% of canvas height
  const polW = Math.round(W * 0.7);
  const polH = Math.round(H * 0.55);
  const photoFrame = 24; // thick white frame top/left/right
  const labelArea = 80; // polaroid's bigger bottom margin
  const innerPhotoW = polW - photoFrame * 2;
  const innerPhotoH = polH - photoFrame - labelArea;

  // Render the polaroid to its own canvas (so we can rotate it)
  const polCanvas = createCanvas(polW + 80, polH + 80);
  const polCtx = polCanvas.getContext("2d");

  // Drop shadow under the card (multi-layer fake)
  for (let i = 6; i >= 0; i--) {
    polCtx.fillStyle = `rgba(0,0,0,${0.04 + i * 0.014})`;
    polCtx.beginPath();
    polCtx.roundRect(40 + i, 50 + i, polW - i * 1.5, polH - i * 1.5, 6);
    polCtx.fill();
  }

  // White card body — polaroids are physically white; we don't let the
  // palette colour the frame (it always fights either the photo or the
  // surrounding paper bg).
  polCtx.fillStyle = "#ffffff";
  polCtx.beginPath();
  polCtx.roundRect(40, 40, polW, polH, 6);
  polCtx.fill();

  // Photo inside the frame — content-aware fit so posters don't get cropped.
  // Letterbox in white because the surrounding polaroid frame is also white.
  const img = await loadImage(
    await fitImage(base, innerPhotoW, innerPhotoH, palette, { letterboxColour: "#ffffff" }),
  );
  polCtx.drawImage(img, 40 + photoFrame, 40 + photoFrame, innerPhotoW, innerPhotoH);

  // Handwritten-style date stamp inside the polaroid label area —
  // bumped from 28→36px.
  polCtx.font = `italic 700 36px ${FONT_ZH_BRUSH}`;
  polCtx.fillStyle = palette.text;
  polCtx.textAlign = "center";
  polCtx.textBaseline = "middle";
  polCtx.fillText(ctx.timeZh, 40 + polW / 2, 40 + photoFrame + innerPhotoH + labelArea / 2);

  // Rotate the whole polaroid by a small angle
  const rotated = await sharp(Buffer.from(polCanvas.toBuffer("image/png")))
    .rotate(-3, { background: { r: 0, g: 0, b: 0, alpha: 0 } })
    .png()
    .toBuffer();
  const rotatedMeta = await sharp(rotated).metadata();
  const rotW = rotatedMeta.width ?? polW + 80;
  const rotH = rotatedMeta.height ?? polH + 80;

  // Centre the rotated polaroid horizontally, bias vertically up so caption
  // text below has room to breathe.
  const polLeft = Math.round((W - rotW) / 2);
  const polTop = Math.round(H * 0.12);

  // ---- Caption text outside the polaroid ----
  const captionLayer = renderText(W, H, (c2d) => {
    // Caption block at the bottom, magazine-caption indent
    const captionTop = polTop + rotH + 36;
    const captionLeft = 80;

    // Title — bold, bigger
    c2d.font = `800 48px ${FONT_ZH_BRUSH}`;
    c2d.fillStyle = palette.text;
    c2d.textAlign = "left";
    c2d.fillText(ctx.titleZh, captionLeft, captionTop);

    // EN subtitle
    c2d.font = `400 22px ${FONT_ZH_BRUSH}`;
    c2d.fillStyle = palette.textMuted;
    c2d.fillText(ctx.titleEn, captionLeft, captionTop + 36);

    // Venue + price on a single row — bumped from 22→30px.
    c2d.font = `600 30px ${FONT_ZH_BRUSH}`;
    c2d.fillStyle = palette.text;
    c2d.fillText(ctx.venue, captionLeft, captionTop + 86);

    c2d.font = `900 44px ${FONT_ZH_BRUSH}`;
    c2d.fillStyle = palette.brand;
    c2d.textAlign = "right";
    c2d.fillText(ctx.price, W - 60, captionTop + 92);

    drawBrandCta(c2d, {
      platform: ctx.platform,
      x: 60,
      y: H - 60,
      align: "left",
      palette,
      font: FONT_ZH_BRUSH,
      style: "pill",
    });
  });

  return compositeOnBase(bg, [
    { input: rotated, top: polTop, left: polLeft },
    { input: captionLayer, top: 0, left: 0 },
  ]);
};
