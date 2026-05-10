// Layout: editorial
// A magazine-cover treatment with intentional negative space. Big asymmetric
// headline occupies the left ⅔; a small image window sits in the bottom-right
// corner like a thumbnail call-out; meta runs as a vertical column on the
// right edge. The headline does the work — image is supporting evidence.
//
// Best for "quiet" cultural events (talks, exhibitions, literature, theatre)
// where a busy full-bleed photo would oversell. Avoid for events that depend
// on the photo to communicate vibe (food, big concerts).
import sharp from "sharp";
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

// Split title into 1–3 stacked lines for poster-sized typography. The right
// edge of each line of headline is the right edge of the type column, so we
// chunk the cleaned title into roughly equal segments.
function splitHeadline(titleZh: string, maxPerLine = 5): string[] {
  const stripped = titleZh.replace(/\s+/g, "");
  if (stripped.length <= maxPerLine) return [stripped];
  if (stripped.length <= maxPerLine * 2) {
    const mid = Math.ceil(stripped.length / 2);
    return [stripped.slice(0, mid), stripped.slice(mid)];
  }
  // ≥ maxPerLine*2+1: 3 lines, roughly equal
  const third = Math.ceil(stripped.length / 3);
  return [stripped.slice(0, third), stripped.slice(third, third * 2), stripped.slice(third * 2)];
}

const DEFAULT_PALETTE: LayoutPalette = {
  brand: "#FF6B35",
  text: "#0d0d0d",
  textMuted: "#5a5a5a",
  paper: "#f5f1ea",
  surface: "#0d0d0d",
};

export const layoutEditorial: LayoutFn = async (base, ctx: LayoutContext) => {
  const { width: W, height: H } = PLATFORM_DIMENSIONS[ctx.platform];
  const palette = mergePalette(DEFAULT_PALETTE, ctx.palette);

  // ---- Background: paper with a faint editorial column-rule grid in the
  // upper-right negative space. The right two-thirds of the upper canvas
  // is otherwise empty — the grid evokes a magazine page's column gutters
  // without competing with the headline at left. ----
  const { createCanvas } = await import("@napi-rs/canvas");
  const bgCanvas = createCanvas(W, H);
  const bgCx = bgCanvas.getContext("2d");
  bgCx.fillStyle = palette.paper;
  bgCx.fillRect(0, 0, W, H);
  // Vertical hairlines top-right (column gutters)
  bgCx.globalAlpha = 0.25;
  bgCx.strokeStyle = palette.textMuted;
  bgCx.lineWidth = 1;
  for (let i = 0; i < 3; i++) {
    bgCx.beginPath();
    bgCx.moveTo(W - 240 + i * 60, 130);
    bgCx.lineTo(W - 240 + i * 60, 380);
    bgCx.stroke();
  }
  // Horizontal hairline tying the columns together
  bgCx.beginPath();
  bgCx.moveTo(W - 260, 130);
  bgCx.lineTo(W - 60, 130);
  bgCx.stroke();
  // Tiny dotted divider in middle-right negative space
  bgCx.globalAlpha = 0.45;
  bgCx.fillStyle = palette.brand;
  for (let i = 0; i < 12; i++) {
    bgCx.beginPath();
    bgCx.arc(W - 90, 220 + i * 14, 2, 0, Math.PI * 2);
    bgCx.fill();
  }
  bgCx.globalAlpha = 1;

  // Outlined giant "NO 04" magazine slug in the upper-right negative space
  bgCx.globalAlpha = 0.18;
  bgCx.font = `900 220px ${FONT_ZH_SERIF}`;
  bgCx.fillStyle = palette.text;
  bgCx.textAlign = "right";
  bgCx.textBaseline = "alphabetic";
  bgCx.fillText("04", W - 60, 380);
  bgCx.globalAlpha = 1;
  bgCx.font = `700 18px ${FONT_ZH_SERIF}`;
  bgCx.fillStyle = palette.textMuted;
  bgCx.fillText("ISSUE / NO 04 · MAY 2026", W - 60, 410);

  // Decorative serif quote-mark glyph in the upper-right corner
  bgCx.font = `900 200px Georgia, "Hiragino Sans GB", serif`;
  bgCx.fillStyle = palette.brand;
  bgCx.globalAlpha = 0.22;
  bgCx.textAlign = "left";
  bgCx.fillText('"', W - 200, 280);
  bgCx.globalAlpha = 1;
  const bg = Buffer.from(bgCanvas.toBuffer("image/png"));

  // ---- Image window: bottom-right feature panel. Larger than a thumbnail so
  // a horizontal banner (the dominant case for editorial layout — exhibition
  // promo strips, talk posters) reads as a real image, not a postage stamp.
  // Still leaves the left third clear for headline/meta and the bottom-left
  // corner clear for the price slug.
  const winW = Math.round(W * 0.56);
  const winH = Math.round(H * 0.46);
  const winLeft = W - winW - 60;
  const winTop = H - winH - 110;

  const winSrc = await fitImage(base, winW, winH, palette);
  const winMask = Buffer.from(
    `<svg width="${winW}" height="${winH}"><rect x="0" y="0" width="${winW}" height="${winH}" rx="8" ry="8" fill="white"/></svg>`,
  );
  const win = await sharp(winSrc)
    .composite([{ input: winMask, blend: "dest-in" }])
    .png()
    .toBuffer();

  const headline = splitHeadline(ctx.titleZh);

  const textOverlay = renderText(W, H, (c2d) => {
    // Top hairline (no masthead text — clean editorial frame)
    c2d.fillStyle = palette.text;
    c2d.fillRect(60, 100, W - 120, 2);

    // Brand-orange short rule above headline (visual anchor)
    c2d.fillStyle = palette.brand;
    c2d.fillRect(60, 180, 64, 6);

    // Big headline — 1 to 3 stacked lines, left-aligned, 132px
    const headlineSize = headline.length === 3 ? 110 : headline.length === 2 ? 132 : 148;
    const lineH = headlineSize * 0.94;
    c2d.font = `900 ${headlineSize}px ${FONT_ZH_SERIF}`;
    c2d.fillStyle = palette.text;
    c2d.textAlign = "left";
    const headlineTop = 240;
    for (let i = 0; i < headline.length; i++) {
      c2d.fillText(headline[i], 60, headlineTop + i * lineH);
    }
    const headlineBottom = headlineTop + headline.length * lineH;

    // EN subtitle — italic kicker beneath headline
    c2d.font = `italic 400 24px ${FONT_ZH_SERIF}`;
    c2d.fillStyle = palette.textMuted;
    c2d.fillText(ctx.titleEn, 60, headlineBottom + 30);

    // Meta column — left side, beneath subtitle. Stacked rows.
    const metaTop = headlineBottom + 90;
    c2d.font = `700 16px ${FONT_ZH_SERIF}`;
    c2d.fillStyle = palette.textMuted;
    c2d.fillText("VENUE", 60, metaTop);
    c2d.font = `600 30px ${FONT_ZH_SERIF}`;
    c2d.fillStyle = palette.text;
    c2d.fillText(ctx.venue, 60, metaTop + 36);

    c2d.font = `700 16px ${FONT_ZH_SERIF}`;
    c2d.fillStyle = palette.textMuted;
    c2d.fillText("WHEN", 60, metaTop + 92);
    c2d.font = `600 30px ${FONT_ZH_SERIF}`;
    c2d.fillStyle = palette.text;
    c2d.fillText(ctx.timeZh, 60, metaTop + 128);

    // Price — big, bottom-left, brand colour
    c2d.font = `900 80px ${FONT_ZH_SERIF}`;
    c2d.fillStyle = palette.brand;
    c2d.textAlign = "left";
    c2d.fillText(ctx.price, 60, H - 80);

    // Brand bottom-right — a small CTA-style chip rather than a mute byline.
    // Brand-orange wordmark + arrow gives it presence without competing with
    // the price slug on the left or the image panel above.
    drawBrandCta(c2d, {
      platform: ctx.platform,
      x: W - 60,
      y: H - 60,
      align: "right",
      palette,
      font: FONT_ZH_SERIF,
      style: "pill",
    });
  });

  return compositeOnBase(bg, [
    { input: win, top: winTop, left: winLeft },
    { input: textOverlay, top: 0, left: 0 },
  ]);
};
