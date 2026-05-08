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
  paper: "#efe7d8",
  surface: "#ffffff",
};

export const layoutPolaroid: LayoutFn = async (base, ctx: LayoutContext) => {
  const { width: W, height: H } = PLATFORM_DIMENSIONS[ctx.platform];
  const palette = mergePalette(DEFAULT_PALETTE, ctx.palette);

  // ---- Paper background w/ subtle noise ----
  const bgCanvas = createCanvas(W, H);
  const bgCtx = bgCanvas.getContext("2d");
  bgCtx.fillStyle = palette.paper;
  bgCtx.fillRect(0, 0, W, H);
  for (let i = 0; i < 3500; i++) {
    bgCtx.fillStyle = `rgba(120,90,40,${Math.random() * 0.04})`;
    bgCtx.fillRect(Math.random() * W, Math.random() * H, 1.5, 1.5);
  }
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

  // Handwritten-style date stamp inside the polaroid label area
  polCtx.font = `italic 700 28px ${FONT_ZH}`;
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
    c2d.font = `800 48px ${FONT_ZH}`;
    c2d.fillStyle = palette.text;
    c2d.textAlign = "left";
    c2d.fillText(ctx.titleZh, captionLeft, captionTop);

    // EN subtitle
    c2d.font = `400 22px ${FONT_ZH}`;
    c2d.fillStyle = palette.textMuted;
    c2d.fillText(ctx.titleEn, captionLeft, captionTop + 36);

    // Venue + price on a single row
    c2d.font = `500 22px ${FONT_ZH}`;
    c2d.fillStyle = palette.text;
    c2d.fillText(ctx.venue, captionLeft, captionTop + 84);

    c2d.font = `900 36px ${FONT_ZH}`;
    c2d.fillStyle = palette.brand;
    c2d.textAlign = "right";
    c2d.fillText(ctx.price, W - 60, captionTop + 90);

    // Brand bottom-left tiny
    c2d.font = `500 18px ${FONT_ZH}`;
    c2d.fillStyle = palette.textMuted;
    c2d.textAlign = "left";
    c2d.fillText(ctx.brandUrl, 60, H - 50);
  });

  return compositeOnBase(bg, [
    { input: rotated, top: polTop, left: polLeft },
    { input: captionLayer, top: 0, left: 0 },
  ]);
};
