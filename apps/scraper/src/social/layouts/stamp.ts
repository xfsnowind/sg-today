// Layout: stamp
// Photo as background; on top sits a circular passport-style stamp graphic
// (rotated, distressed-edge feel) carrying date + venue. Headline runs
// outside the stamp in the photo's negative space.
//
// Best for travel / outdoor / "destination" events (Sentosa, Gardens by the
// Bay, parks, sailing) where the visual metaphor of "I went there, here's
// the stamp" reads naturally.
import sharp from "sharp";
import { createCanvas } from "@napi-rs/canvas";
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
  brand: "#9c2a2a",
  text: "#ffffff",
  textMuted: "rgba(255,255,255,0.78)",
  paper: "#f4ede0",
  surface: "rgba(0,0,0,0.55)",
};

export const layoutStamp: LayoutFn = async (base, ctx: LayoutContext) => {
  const { width: W, height: H } = PLATFORM_DIMENSIONS[ctx.platform];
  const palette = mergePalette(DEFAULT_PALETTE, ctx.palette);

  const fitted = await fitImage(base, W, H, palette);
  const photo = await sharp(fitted).modulate({ brightness: 0.78, saturation: 0.95 }).toBuffer();

  // Stamp graphic on its own canvas (so we can rotate it)
  const stampSize = 480;
  const stampCanvas = createCanvas(stampSize + 60, stampSize + 60);
  const sx = stampCanvas.getContext("2d");
  sx.translate((stampSize + 60) / 2, (stampSize + 60) / 2);
  sx.rotate(-12 * (Math.PI / 180));

  const r = stampSize / 2;
  // Outer ring
  sx.strokeStyle = palette.brand;
  sx.lineWidth = 8;
  sx.beginPath();
  sx.arc(0, 0, r, 0, Math.PI * 2);
  sx.stroke();
  // Inner ring
  sx.lineWidth = 3;
  sx.beginPath();
  sx.arc(0, 0, r - 22, 0, Math.PI * 2);
  sx.stroke();

  // Distress: random short tangential strokes wiped along the rings
  sx.globalAlpha = 0.5;
  for (let i = 0; i < 80; i++) {
    const ang = Math.random() * Math.PI * 2;
    const radius = r - 4 - Math.random() * 24;
    const x = Math.cos(ang) * radius;
    const y = Math.sin(ang) * radius;
    sx.fillStyle = palette.brand;
    sx.beginPath();
    sx.arc(x, y, 1.5 + Math.random() * 2, 0, Math.PI * 2);
    sx.fill();
  }
  sx.globalAlpha = 1;

  // Curved top text — venue, around the upper inner ring
  const venueText = ctx.venue.toUpperCase();
  sx.fillStyle = palette.brand;
  sx.font = `900 28px ${FONT_ZH}`;
  sx.textAlign = "center";
  sx.textBaseline = "middle";
  // Distribute chars along an arc spanning the top half (-150° to -30°)
  const arcRadius = r - 60;
  const startA = (-150 * Math.PI) / 180;
  const endA = (-30 * Math.PI) / 180;
  const chars = [...venueText];
  for (let i = 0; i < chars.length; i++) {
    const t = chars.length === 1 ? 0.5 : i / (chars.length - 1);
    const a = startA + (endA - startA) * t;
    const cx = Math.cos(a) * arcRadius;
    const cy = Math.sin(a) * arcRadius;
    sx.save();
    sx.translate(cx, cy);
    sx.rotate(a + Math.PI / 2);
    sx.fillText(chars[i], 0, 0);
    sx.restore();
  }

  // Centre block — VISITED + date
  sx.font = `900 36px ${FONT_ZH}`;
  sx.textAlign = "center";
  sx.textBaseline = "middle";
  sx.fillText("VISITED", 0, -28);
  sx.font = `700 30px ${FONT_ZH}`;
  sx.fillText(ctx.timeZh, 0, 24);

  // A short rule between
  sx.strokeStyle = palette.brand;
  sx.lineWidth = 2;
  sx.beginPath();
  sx.moveTo(-90, -2);
  sx.lineTo(90, -2);
  sx.stroke();

  const stamp = Buffer.from(stampCanvas.toBuffer("image/png"));

  // Headline / price in the negative space (top-left)
  const textOverlay = renderText(W, H, (c2d) => {
    // Brand top-left
    c2d.font = `500 22px ${FONT_ZH}`;
    c2d.fillStyle = "rgba(255,255,255,0.7)";
    c2d.textAlign = "left";
    c2d.fillText(ctx.brandUrl, 60, 64);

    // Big headline upper-left, white with strong drop shadow over photo.
    // Always white: photographic bases vary too much to safely use palette.text
    // (e.g. dark text on a leafy / sunset photo disappears).
    c2d.shadowColor = "rgba(0,0,0,0.78)";
    c2d.shadowBlur = 20;
    c2d.font = `900 78px ${FONT_ZH}`;
    c2d.fillStyle = "#ffffff";
    c2d.textAlign = "left";
    c2d.fillText(ctx.titleZh, 60, 200);

    c2d.font = `400 24px ${FONT_ZH}`;
    c2d.fillStyle = "rgba(255,255,255,0.85)";
    c2d.fillText(ctx.titleEn, 60, 240);

    c2d.shadowBlur = 0;

    // Price bottom-left, big, drop shadow over photo
    c2d.shadowColor = "rgba(0,0,0,0.6)";
    c2d.shadowBlur = 14;
    c2d.font = `900 60px ${FONT_ZH}`;
    c2d.fillStyle = palette.brand;
    c2d.textAlign = "left";
    c2d.fillText(ctx.price, 60, H - 80);
  });

  return compositeOnBase(photo, [
    {
      input: stamp,
      top: H - stampSize - 100,
      left: W - stampSize - 60,
    },
    { input: textOverlay, top: 0, left: 0 },
  ]);
};
