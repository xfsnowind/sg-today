// Layout: magazine
// Top: thin brand-coloured masthead bar (decorative — no text labels).
// Middle: full-width photo as the dominant hero (≈ 60% of height) — bleeds
//   to both edges, no white margin around it.
// Bottom: a clean white info card (rounded, slight drop shadow) sitting on
//   palette.paper, carrying headline + EN strapline + venue/time + price.
//
// Earlier rev had two issues: a tall paper section above the photo (so the
// photo region was small and frequently clipped to the wrong area), plus a
// dark band overlapping the photo bottom (further reducing visible image).
// This rev keeps the magazine identity (masthead, big headline) but lets the
// photo dominate; type sits on its own card below.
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

const DEFAULT_PALETTE: LayoutPalette = {
  brand: "#FF6B35",
  text: "#0d0d0d",
  textMuted: "#5a5a5a",
  paper: "#f4ede0",
  surface: "#ffffff",
};

export const layoutMagazine: LayoutFn = async (base, ctx: LayoutContext) => {
  const { width: W, height: H } = PLATFORM_DIMENSIONS[ctx.platform];
  const palette = mergePalette(DEFAULT_PALETTE, ctx.palette);

  // Layout regions:
  //   masthead: y 0..60 (brand colour bar)
  //   photo:    y 60..(60 + photoH)  — full-width
  //   info:     remainder (paper + white card)
  const mastheadH = 60;
  const photoH = Math.round(H * 0.58);
  const photoTop = mastheadH;
  const infoTop = mastheadH + photoH;
  const infoH = H - infoTop;

  // Stage: paper bg
  const stage = await sharp({
    create: { width: W, height: H, channels: 4, background: palette.paper },
  })
    .png()
    .toBuffer();

  const photo = await fitImage(base, W, photoH, palette, { letterboxStyle: "blur" });

  // White info card with rounded top corners
  const cardMargin = 50;
  const cardW = W - cardMargin * 2;
  const cardH = infoH - 50; // leave 30 above + 20 below
  const cardLeft = cardMargin;
  const cardTop = infoTop + 20;

  const cardCanvas = await (async () => {
    const { createCanvas } = await import("@napi-rs/canvas");
    const c = createCanvas(cardW + 30, cardH + 30);
    const cx = c.getContext("2d");
    // Drop shadow
    for (let i = 5; i >= 0; i--) {
      cx.fillStyle = `rgba(0,0,0,${0.04 + i * 0.012})`;
      cx.beginPath();
      cx.roundRect(15 + i, 15 + i, cardW - i * 1.2, cardH - i * 1.2, 18);
      cx.fill();
    }
    // Always white — palette.surface is dark on coral / ink / oceanic
    // presets and made the dark headline text vanish into the card.
    cx.fillStyle = "#ffffff";
    cx.beginPath();
    cx.roundRect(15, 15, cardW, cardH, 18);
    cx.fill();
    return Buffer.from(c.toBuffer("image/png"));
  })();

  const textOverlay = renderText(W, H, (c2d) => {
    // ---- Masthead bar (pure decorative — brand-colour band, no text) ----
    c2d.fillStyle = palette.brand;
    c2d.fillRect(0, 0, W, mastheadH);
    // Thin paper-colour rule near the bottom edge to give the bar a
    // little texture instead of a flat colour stripe.
    c2d.fillStyle = "rgba(255,255,255,0.35)";
    c2d.fillRect(60, mastheadH - 14, W - 120, 2);

    // ---- Info card text ----
    const padX = 44;
    const innerLeft = cardLeft + padX;
    const innerRight = cardLeft + cardW - padX;

    // Headline — bold, max 2 lines. Auto-shrink for longer Chinese titles
    // so the text always sits inside the white card (was overflowing the
    // bottom edge for 7+ char titles like "母亲节帆船航行").
    c2d.textAlign = "left";
    c2d.textBaseline = "top";
    const titleStripped = ctx.titleZh.replace(/\s+/g, "");
    const titleSize = titleStripped.length <= 6 ? 56 : titleStripped.length <= 9 ? 46 : 38;
    const lineH = titleSize + 8;
    c2d.font = `900 ${titleSize}px ${FONT_ZH_SERIF}`;
    c2d.fillStyle = palette.text;
    const titleLines = wrapZh(ctx.titleZh, titleSize >= 50 ? 8 : 12).slice(0, 2);
    const titleTop = cardTop + 36;
    for (let i = 0; i < titleLines.length; i++) {
      c2d.fillText(titleLines[i], innerLeft, titleTop + i * lineH);
    }
    const afterTitle = titleTop + titleLines.length * lineH;

    // EN strapline
    c2d.font = `400 22px ${FONT_ZH_SERIF}`;
    c2d.fillStyle = palette.textMuted;
    c2d.fillText(ctx.titleEn, innerLeft, afterTitle + 6);

    // Venue + time row — bumped from 22→28px.
    const metaY = afterTitle + 60;
    c2d.font = `600 28px ${FONT_ZH_SERIF}`;
    c2d.fillStyle = palette.text;
    c2d.fillText(`${ctx.venue}  ·  ${ctx.timeZh}`, innerLeft, metaY);

    // Price — right column, big, brand colour
    c2d.font = `900 44px ${FONT_ZH_SERIF}`;
    c2d.fillStyle = palette.brand;
    c2d.textAlign = "right";
    c2d.textBaseline = "top";
    c2d.fillText(ctx.price, innerRight, metaY - 14);

    drawBrandCta(c2d, {
      x: innerRight,
      y: cardTop + cardH - 30,
      align: "right",
      palette,
      font: FONT_ZH_SERIF,
      style: "pill",
      fontSize: 22,
    });
  });

  return compositeOnBase(stage, [
    { input: photo, top: photoTop, left: 0 },
    { input: cardCanvas, top: cardTop - 15, left: cardLeft - 15 },
    { input: textOverlay, top: 0, left: 0 },
  ]);
};

function wrapZh(s: string, maxPerLine: number): string[] {
  const stripped = s.replace(/\s+/g, "");
  if (stripped.length <= maxPerLine) return [stripped];
  const mid = Math.ceil(stripped.length / 2);
  return [stripped.slice(0, mid), stripped.slice(mid)];
}
