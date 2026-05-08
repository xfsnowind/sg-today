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
  FONT_ZH,
  type LayoutContext,
  type LayoutFn,
  type LayoutPalette,
  mergePalette,
} from "./types.js";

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

  // ---- Background: paper, no noise (clean editorial feel) ----
  const bg = await sharp({
    create: { width: W, height: H, channels: 4, background: palette.paper },
  })
    .png()
    .toBuffer();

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
    // Top hairline + masthead
    c2d.fillStyle = palette.text;
    c2d.fillRect(60, 100, W - 120, 2);

    c2d.font = `700 18px ${FONT_ZH}`;
    c2d.fillStyle = palette.text;
    c2d.textAlign = "left";
    let cursor = 60;
    const masthead = "SG TODAY · ISSUE 01";
    for (const ch of masthead) {
      c2d.fillText(ch, cursor, 80);
      cursor += c2d.measureText(ch).width + 2;
    }

    // Brand-orange short rule above headline (visual anchor)
    c2d.fillStyle = palette.brand;
    c2d.fillRect(60, 180, 64, 6);

    // Big headline — 1 to 3 stacked lines, left-aligned, 132px
    const headlineSize = headline.length === 3 ? 110 : headline.length === 2 ? 132 : 148;
    const lineH = headlineSize * 0.94;
    c2d.font = `900 ${headlineSize}px ${FONT_ZH}`;
    c2d.fillStyle = palette.text;
    c2d.textAlign = "left";
    const headlineTop = 240;
    for (let i = 0; i < headline.length; i++) {
      c2d.fillText(headline[i], 60, headlineTop + i * lineH);
    }
    const headlineBottom = headlineTop + headline.length * lineH;

    // EN subtitle — italic kicker beneath headline
    c2d.font = `italic 400 24px ${FONT_ZH}`;
    c2d.fillStyle = palette.textMuted;
    c2d.fillText(ctx.titleEn, 60, headlineBottom + 30);

    // Meta column — left side, beneath subtitle. Stacked rows.
    const metaTop = headlineBottom + 90;
    c2d.font = `700 14px ${FONT_ZH}`;
    c2d.fillStyle = palette.textMuted;
    c2d.fillText("VENUE", 60, metaTop);
    c2d.font = `500 24px ${FONT_ZH}`;
    c2d.fillStyle = palette.text;
    c2d.fillText(ctx.venue, 60, metaTop + 32);

    c2d.font = `700 14px ${FONT_ZH}`;
    c2d.fillStyle = palette.textMuted;
    c2d.fillText("WHEN", 60, metaTop + 84);
    c2d.font = `500 24px ${FONT_ZH}`;
    c2d.fillStyle = palette.text;
    c2d.fillText(ctx.timeZh, 60, metaTop + 116);

    // Price — big, bottom-left, brand colour
    c2d.font = `900 80px ${FONT_ZH}`;
    c2d.fillStyle = palette.brand;
    c2d.textAlign = "left";
    c2d.fillText(ctx.price, 60, H - 80);

    // Brand bottom-right — a small CTA-style chip rather than a mute byline.
    // Brand-orange wordmark + arrow gives it presence without competing with
    // the price slug on the left or the image panel above.
    c2d.font = `700 22px ${FONT_ZH}`;
    c2d.fillStyle = palette.brand;
    c2d.textAlign = "right";
    const brandLabel = `${ctx.brandUrl} →`;
    const brandY = H - 40;
    c2d.fillText(brandLabel, W - 60, brandY);
    // Short underline rule — a tactile "click-it" cue that mirrors the
    // brand-orange hairline above the headline (top-left of the slide).
    const brandWidth = c2d.measureText(brandLabel).width;
    c2d.fillRect(W - 60 - brandWidth, brandY + 8, brandWidth, 2);
  });

  return compositeOnBase(bg, [
    { input: win, top: winTop, left: winLeft },
    { input: textOverlay, top: 0, left: 0 },
  ]);
};
