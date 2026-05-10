// Layout: block
// Full-bleed event image + bottom rounded "frosted block" carrying the text.
// More legible than overlay (block isolates type from image noise) but the
// block costs ~280px of image — keep block compact so the photo still leads.
import sharp from "sharp";
import { compositeOnBase, renderText } from "../image.js";
import { PLATFORM_DIMENSIONS } from "../types.js";
import {
  FONT_ZH,
  type LayoutContext,
  type LayoutFn,
  type LayoutPalette,
  mergePalette,
} from "./types.js";
import { fitImage } from "./fit-image.js";
import { drawBrandCta } from "./cta.js";

const DEFAULT_PALETTE: LayoutPalette = {
  brand: "#FF6B35",
  text: "#ffffff",
  textMuted: "rgba(255,255,255,0.72)",
  paper: "#000000",
  surface: "rgba(12,14,22,0.55)",
};

export const layoutBlock: LayoutFn = async (base, ctx: LayoutContext) => {
  const { width: W, height: H } = PLATFORM_DIMENSIONS[ctx.platform];
  const palette = mergePalette(DEFAULT_PALETTE, ctx.palette);

  // Block height tuned per platform — both leave the image as the hero.
  const BLOCK_H = ctx.platform === "rednote" ? 280 : 260;
  const BLOCK_MARGIN = 60;
  const BLOCK_W = W - BLOCK_MARGIN * 2;
  const BLOCK_TOP = H - BLOCK_H - 60;

  // Auto fit + blur letterbox: don't crop wide landscape sources (per the
  // user's principle "preserve the full image, fill the gaps with design").
  // The masthead strip + decorative dots in the top band give the contain'd
  // case a real editorial register; if the source is portrait, fitImage
  // picks cover and the strip sits over the image instead.
  const fitted = await fitImage(base, W, H, palette, { letterboxStyle: "blur" });
  const filled = await sharp(fitted).modulate({ brightness: 0.92 }).toBuffer();

  // Frosted block: blurred slice of the image at that region, then darken
  const blockBg = await sharp(filled)
    .extract({ left: BLOCK_MARGIN, top: BLOCK_TOP, width: BLOCK_W, height: BLOCK_H })
    .blur(35)
    .modulate({ brightness: 0.55, saturation: 1.2 })
    .toBuffer();

  const tint = await sharp({
    create: {
      width: BLOCK_W,
      height: BLOCK_H,
      channels: 4,
      background: { r: 12, g: 14, b: 22, alpha: 0.45 },
    },
  })
    .png()
    .toBuffer();
  const blockTinted = await compositeOnBase(blockBg, [{ input: tint, top: 0, left: 0 }]);

  const mask = Buffer.from(
    `<svg width="${BLOCK_W}" height="${BLOCK_H}"><rect x="0" y="0" width="${BLOCK_W}" height="${BLOCK_H}" rx="28" ry="28" fill="white"/></svg>`,
  );
  const blockRounded = await sharp(blockTinted)
    .composite([{ input: mask, blend: "dest-in" }])
    .png()
    .toBuffer();

  const textOverlay = renderText(W, H, (c2d) => {
    // CTA pill — top-right corner, brand-coloured. Tells the user where
    // to go without any auxiliary "ISSUE 01" / "SG TODAY" copy.
    drawBrandCta(c2d, {
      platform: ctx.platform,
      x: W - 60,
      y: 60,
      align: "right",
      palette,
      font: FONT_ZH,
      style: "pill",
    });

    // Inside the block
    const innerLeft = BLOCK_MARGIN + 36;
    const innerTop = BLOCK_TOP;

    // Thin orange accent bar at top of block
    c2d.fillStyle = palette.brand;
    c2d.fillRect(innerLeft, innerTop + 28, 56, 4);

    // Title — always white: the frosted card is dark by design, and presets
    // that override palette.text to a dark colour (coral, ink, …) would be
    // unreadable against it.
    c2d.font = `800 56px ${FONT_ZH}`;
    c2d.fillStyle = "#ffffff";
    c2d.textAlign = "left";
    c2d.fillText(ctx.titleZh, innerLeft, innerTop + 100);

    // EN subtitle
    c2d.font = `400 22px ${FONT_ZH}`;
    c2d.fillStyle = "rgba(255,255,255,0.72)";
    c2d.fillText(ctx.titleEn, innerLeft, innerTop + 134);

    // Meta row (left side: venue + time stacked) — bumped from 24→32px
    // for legibility on phone-feed sizing.
    c2d.font = `600 32px ${FONT_ZH}`;
    c2d.fillStyle = "rgba(255,255,255,0.95)";
    c2d.fillText(ctx.venue, innerLeft, innerTop + 196);
    c2d.fillText(ctx.timeZh, innerLeft, innerTop + 240);

    // Price (right side, big)
    c2d.font = `800 52px ${FONT_ZH}`;
    c2d.fillStyle = palette.brand;
    c2d.textAlign = "right";
    c2d.fillText(ctx.price, W - BLOCK_MARGIN - 36, innerTop + 230);
  });

  return compositeOnBase(filled, [
    { input: blockRounded, top: BLOCK_TOP, left: BLOCK_MARGIN },
    { input: textOverlay, top: 0, left: 0 },
  ]);
};
