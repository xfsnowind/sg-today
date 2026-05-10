// Layout: clipping
// Newspaper-clipping aesthetic — cream paper background with torn-edge feel,
// a dense Songti serif masthead bar, two-column layout with the photo
// "pasted in" at a slight rotation, body type with a leading column rule,
// and a date/byline strip. Reads as if cut from a magazine.
//
// Best for cultural/heritage events, talks, literature, traditional crafts.
// Avoid for K-pop / contemporary club events — the format reads too "old".
import sharp from "sharp";
import { createCanvas } from "@napi-rs/canvas";
import { compositeOnBase, renderText } from "../image.js";
import { fitImage } from "./fit-image.js";
import { PLATFORM_DIMENSIONS } from "../types.js";
import {
  FONT_ZH_SERIF,
  type LayoutContext,
  type LayoutFn,
  type LayoutPalette,
  mergePalette,
} from "./types.js";
import { drawBrandCta } from "./cta.js";

const DEFAULT_PALETTE: LayoutPalette = {
  brand: "#7c2828",
  text: "#1a1a1a",
  textMuted: "#5a5a5a",
  paper: "#f1ead7", // aged newsprint
  surface: "#1a1a1a",
};

export const layoutClipping: LayoutFn = async (base, ctx: LayoutContext) => {
  const { width: W, height: H } = PLATFORM_DIMENSIONS[ctx.platform];
  const palette = mergePalette(DEFAULT_PALETTE, ctx.palette);

  // ---- Aged paper background ----
  const bgCanvas = createCanvas(W, H);
  const bgCx = bgCanvas.getContext("2d");
  bgCx.fillStyle = palette.paper;
  bgCx.fillRect(0, 0, W, H);
  // Heavier paper noise to suggest aged newsprint
  for (let i = 0; i < 5500; i++) {
    bgCx.fillStyle = `rgba(120,90,40,${Math.random() * 0.06})`;
    bgCx.fillRect(Math.random() * W, Math.random() * H, 1.4, 1.4);
  }
  // A few ink-stamp "fox marks" — tiny brown blotches
  for (let i = 0; i < 6; i++) {
    bgCx.fillStyle = `rgba(140,80,40,${0.08 + Math.random() * 0.08})`;
    bgCx.beginPath();
    bgCx.arc(Math.random() * W, Math.random() * H, 6 + Math.random() * 14, 0, Math.PI * 2);
    bgCx.fill();
  }

  // Decorative printer's-mark ornament clusters at the four margin corners.
  // Three filled diamonds in a row → reads as a typographer's fleurette and
  // dresses the corners that would otherwise be dead newsprint.
  const corners: Array<[number, number, number]> = [
    [120, 120, 0],
    [W - 120, 120, 0],
    [120, H - 120, 0],
    [W - 120, H - 120, 0],
  ];
  bgCx.fillStyle = palette.brand;
  for (const [cx, cy] of corners) {
    for (let i = -1; i <= 1; i++) {
      bgCx.save();
      bgCx.translate(cx + i * 18, cy);
      bgCx.rotate(Math.PI / 4);
      bgCx.fillRect(-5, -5, 10, 10);
      bgCx.restore();
    }
  }

  // Vertical hairlines as decorative side margins (newspaper column edges)
  bgCx.strokeStyle = "rgba(0,0,0,0.18)";
  bgCx.lineWidth = 1;
  bgCx.beginPath();
  bgCx.moveTo(34, 100);
  bgCx.lineTo(34, H - 100);
  bgCx.moveTo(W - 34, 100);
  bgCx.lineTo(W - 34, H - 100);
  bgCx.stroke();

  // Tiny "ISSUE / 04 / MAY 2026" rotated stamp top-right corner
  bgCx.save();
  bgCx.translate(W - 90, 130);
  bgCx.rotate(0.18);
  bgCx.strokeStyle = palette.brand;
  bgCx.lineWidth = 2;
  bgCx.strokeRect(-58, -16, 116, 36);
  bgCx.fillStyle = palette.brand;
  bgCx.font = `900 13px ${FONT_ZH_SERIF}`;
  bgCx.textAlign = "center";
  bgCx.textBaseline = "middle";
  bgCx.fillText("ISSUE 04 · 2026", 0, 0);
  bgCx.textBaseline = "alphabetic";
  bgCx.restore();

  // Mirror stamp bottom-left ("CLIPPED · ARCHIVE")
  bgCx.save();
  bgCx.translate(110, H - 140);
  bgCx.rotate(-0.18);
  bgCx.strokeStyle = palette.brand;
  bgCx.lineWidth = 2;
  bgCx.strokeRect(-72, -16, 144, 36);
  bgCx.fillStyle = palette.brand;
  bgCx.font = `900 13px ${FONT_ZH_SERIF}`;
  bgCx.textAlign = "center";
  bgCx.textBaseline = "middle";
  bgCx.fillText("CLIPPED · ARCHIVE", 0, 0);
  bgCx.textBaseline = "alphabetic";
  bgCx.restore();

  const bg = Buffer.from(bgCanvas.toBuffer("image/png"));

  // ---- Masthead bar at top (decorative double rules only, no text) ----
  const mastheadH = 80;
  // ---- Photo: rotated -1.5°, framed with thin black rule, "pasted" in ----
  const photoW = Math.round(W * 0.78);
  const photoH = Math.round(H * 0.34);
  const photoFitted = await fitImage(base, photoW, photoH, palette, {
    letterboxStyle: "blur",
  });
  // Thin black rule frame
  const photoFramed = await sharp({
    create: {
      width: photoW + 6,
      height: photoH + 6,
      channels: 4,
      background: { r: 26, g: 26, b: 26, alpha: 1 },
    },
  })
    .composite([{ input: photoFitted, top: 3, left: 3 }])
    .png()
    .toBuffer();
  const photoRotated = await sharp(photoFramed)
    .rotate(-1.5, { background: { r: 0, g: 0, b: 0, alpha: 0 } })
    .png()
    .toBuffer();
  const rotMeta = await sharp(photoRotated).metadata();
  const rotW = rotMeta.width ?? photoW;
  const rotH = rotMeta.height ?? photoH;
  const photoLeft = Math.round((W - rotW) / 2);
  const photoTop = mastheadH + 60;

  const textOverlay = renderText(W, H, (c2d) => {
    // ---- Masthead: triple-line classic newspaper rule (no text) ----
    c2d.fillStyle = palette.surface;
    c2d.fillRect(0, 18, W, 4);
    c2d.fillRect(0, 32, W, 1);
    c2d.fillRect(0, 56, W, 1);
    c2d.fillRect(0, 66, W, 4);

    // ---- Caption strip directly below the photo: italic byline ----
    const captionY = photoTop + rotH + 20;
    c2d.font = `italic 500 18px ${FONT_ZH_SERIF}`;
    c2d.fillStyle = palette.textMuted;
    c2d.textAlign = "center";
    c2d.fillText(`PHOTO  /  ${ctx.titleEn.toUpperCase()}`, W / 2, captionY);

    // ---- Headline ----
    const headlineTop = captionY + 64;
    c2d.font = `900 64px ${FONT_ZH_SERIF}`;
    c2d.fillStyle = palette.text;
    c2d.textAlign = "center";
    const titleStripped = ctx.titleZh.replace(/\s+/g, "");
    // Auto-shrink on long titles
    let size = titleStripped.length <= 8 ? 64 : titleStripped.length <= 12 ? 52 : 42;
    c2d.font = `900 ${size}px ${FONT_ZH_SERIF}`;
    c2d.fillText(ctx.titleZh, W / 2, headlineTop);

    // English subhead in italic
    c2d.font = `italic 500 24px ${FONT_ZH_SERIF}`;
    c2d.fillStyle = palette.brand;
    c2d.fillText(`— ${ctx.titleEn} —`, W / 2, headlineTop + 44);

    // ---- Two-column body layout: venue / time as drop-cap-ish text ----
    const bodyTop = headlineTop + 110;
    const colGutter = 30;
    const colW = (W - 120 - colGutter) / 2;
    const col1X = 60;
    const col2X = col1X + colW + colGutter;

    // Column rule
    c2d.fillStyle = palette.surface;
    c2d.fillRect(W / 2 - 1, bodyTop - 20, 2, 80);

    c2d.font = `700 14px ${FONT_ZH_SERIF}`;
    c2d.fillStyle = palette.brand;
    c2d.textAlign = "left";
    c2d.fillText("WHERE", col1X, bodyTop);
    c2d.fillText("WHEN", col2X, bodyTop);

    c2d.font = `600 32px ${FONT_ZH_SERIF}`;
    c2d.fillStyle = palette.text;
    c2d.fillText(ctx.venue, col1X, bodyTop + 36);
    c2d.fillText(ctx.timeZh, col2X, bodyTop + 36);

    // Bottom rule + CTA pill
    c2d.fillStyle = palette.surface;
    c2d.fillRect(60, H - 80, W - 120, 1);
    drawBrandCta(c2d, {
      x: 60,
      y: H - 50,
      align: "left",
      palette,
      font: FONT_ZH_SERIF,
      style: "pill",
    });
  });

  return compositeOnBase(bg, [
    { input: photoRotated, top: photoTop, left: photoLeft },
    { input: textOverlay, top: 0, left: 0 },
  ]);
};
