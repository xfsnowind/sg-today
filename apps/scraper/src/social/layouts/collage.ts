// Layout: collage
// Magazine / scrapbook feel: cream paper background with subtle noise, a
// circular cutout of the event image as hero, a smaller rectangular cutout
// as detail, geometric brand accents, and stacked typography.
import sharp from "sharp";
import { createCanvas } from "@napi-rs/canvas";
import { compositeOnBase, renderText } from "../image.js";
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
  text: "#2c2218",
  textMuted: "#5a4a30",
  paper: "#f4ede0",
  surface: "#2c4a2e", // dark green corner block
};

// Split the title into two big lines (magazine-poster vibe). The right-side
// text column from x=380 has roughly 660px of horizontal room, which fits
// ~7 Chinese glyphs at the 88px stack size. So:
//   ≤4 chars  → single big line
//   5–8 chars → split at the middle into two big lines
//   ≥9 chars  → caller falls back to a smaller single-line treatment
function splitTitleForCollage(titleZh: string): {
  line1: string;
  line2: string | null;
  oversized: boolean;
} {
  const stripped = titleZh.replace(/\s+/g, "");
  if (stripped.length <= 4) {
    return { line1: stripped, line2: null, oversized: false };
  }
  if (stripped.length <= 8) {
    const mid = Math.ceil(stripped.length / 2);
    return {
      line1: stripped.slice(0, mid),
      line2: stripped.slice(mid),
      oversized: false,
    };
  }
  return { line1: stripped, line2: null, oversized: true };
}

export const layoutCollage: LayoutFn = async (base, ctx: LayoutContext) => {
  const { width: W, height: H } = PLATFORM_DIMENSIONS[ctx.platform];
  const palette = mergePalette(DEFAULT_PALETTE, ctx.palette);

  // ---- Background: paper + noise + brand-color disc + corner block ----
  const bgCanvas = createCanvas(W, H);
  const bgCtx = bgCanvas.getContext("2d");
  bgCtx.fillStyle = palette.paper;
  bgCtx.fillRect(0, 0, W, H);
  // Subtle paper noise
  for (let i = 0; i < 4000; i++) {
    bgCtx.fillStyle = `rgba(120,90,40,${Math.random() * 0.04})`;
    bgCtx.fillRect(Math.random() * W, Math.random() * H, 1.5, 1.5);
  }
  // Brand-color disc lower-right
  bgCtx.fillStyle = palette.brand;
  bgCtx.beginPath();
  bgCtx.arc(W - 120, H - 120, 240, 0, Math.PI * 2);
  bgCtx.fill();
  // Surface-coloured corner block top-left (issue marker)
  bgCtx.fillStyle = palette.surface;
  bgCtx.fillRect(0, 0, 240, 180);
  const bg = Buffer.from(bgCanvas.toBuffer("image/png"));

  // ---- Image cutouts ----
  // Big circle top-right
  const circleSize = ctx.platform === "rednote" ? 760 : 700;
  const circleSrc = await sharp(base).resize(circleSize, circleSize, { fit: "cover" }).toBuffer();
  const circleMask = Buffer.from(
    `<svg width="${circleSize}" height="${circleSize}"><circle cx="${
      circleSize / 2
    }" cy="${circleSize / 2}" r="${circleSize / 2}" fill="white"/></svg>`,
  );
  const circleImg = await sharp(circleSrc)
    .composite([{ input: circleMask, blend: "dest-in" }])
    .png()
    .toBuffer();

  // Smaller rounded-rect cutout bottom-left
  const rectW = ctx.platform === "rednote" ? 320 : 300;
  const rectH = ctx.platform === "rednote" ? 420 : 380;
  const rectSrc = await sharp(base).resize(rectW, rectH, { fit: "cover" }).toBuffer();
  const rectMask = Buffer.from(
    `<svg width="${rectW}" height="${rectH}"><rect x="0" y="0" width="${rectW}" height="${rectH}" rx="14" ry="14" fill="white"/></svg>`,
  );
  const rectImg = await sharp(rectSrc)
    .composite([{ input: rectMask, blend: "dest-in" }])
    .png()
    .toBuffer();

  const titleParts = splitTitleForCollage(ctx.titleZh);
  const indexStr = `${String(ctx.index).padStart(2, "0")} / ${String(ctx.total).padStart(2, "0")}`;

  // Per-platform vertical anchors. instagram is 1350 (90px shorter than rednote
  // 1440), so titles + meta sit ~90px higher.
  const titleBaselineTop = ctx.platform === "rednote" ? 1000 : 920;
  const lineSpacing = 98;
  const enSubtitleY = titleBaselineTop + lineSpacing + 42;

  const textOverlay = renderText(W, H, (c2d) => {
    // Issue label inside the dark corner block (top-left)
    c2d.font = `700 18px ${FONT_ZH}`;
    c2d.fillStyle = palette.paper;
    c2d.textAlign = "left";
    c2d.fillText("ISSUE / 01", 30, 40);
    c2d.font = `500 16px ${FONT_ZH}`;
    c2d.fillStyle = "rgba(244,237,224,0.85)";
    c2d.fillText("WEEKEND", 30, 70);

    // Index top-right (dark on cream)
    c2d.font = `500 22px ${FONT_ZH}`;
    c2d.fillStyle = palette.text;
    c2d.textAlign = "right";
    c2d.fillText(indexStr, W - 40, 50);

    // Magazine title.
    c2d.fillStyle = palette.text;
    c2d.textAlign = "left";
    if (titleParts.line2) {
      c2d.font = `900 88px ${FONT_ZH}`;
      c2d.fillText(titleParts.line1, 380, titleBaselineTop);
      c2d.fillText(titleParts.line2, 380, titleBaselineTop + lineSpacing);
    } else if (titleParts.oversized) {
      // Long title — fall back to a smaller single line so it fits in the
      // ~660px right column without wrapping unexpectedly.
      c2d.font = `800 44px ${FONT_ZH}`;
      c2d.fillText(titleParts.line1, 380, titleBaselineTop + lineSpacing / 2);
    } else {
      c2d.font = `900 80px ${FONT_ZH}`;
      c2d.fillText(titleParts.line1, 380, titleBaselineTop + lineSpacing / 2);
    }

    // EN subtitle below stack
    c2d.font = `400 22px ${FONT_ZH}`;
    c2d.fillStyle = palette.textMuted;
    c2d.fillText(ctx.titleEn, 380, enSubtitleY);

    // Meta — venue + time
    c2d.font = `500 22px ${FONT_ZH}`;
    c2d.fillStyle = palette.text;
    c2d.fillText(ctx.venue, 380, enSubtitleY + 56);
    c2d.fillText(ctx.timeZh, 380, enSubtitleY + 90);

    // Price on the orange disc — white, big, right-aligned
    c2d.font = `900 64px ${FONT_ZH}`;
    c2d.fillStyle = "#ffffff";
    c2d.textAlign = "right";
    c2d.fillText(ctx.price, W - 80, H - 100);

    // Brand bottom-left tiny
    c2d.font = `500 18px ${FONT_ZH}`;
    c2d.fillStyle = palette.textMuted;
    c2d.textAlign = "left";
    c2d.fillText(ctx.brandUrl, 30, H - 30);
  });

  return compositeOnBase(bg, [
    { input: circleImg, top: 80, left: W - circleSize - 60 },
    { input: rectImg, top: H - rectH - 80, left: 40 },
    { input: textOverlay, top: 0, left: 0 },
  ]);
};
