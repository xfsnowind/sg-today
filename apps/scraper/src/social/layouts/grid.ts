// Layout: grid
// 2×2 grid of crops of the same source image (each cell zoomed differently
// to suggest a contact-sheet view), separated by hairline gutters in
// palette.paper. Meta band along the bottom carries title + venue + price.
//
// Best as a fallback when the source image lacks a single strong hero — the
// grid keeps the image present at varying scales so the slide doesn't read
// as a flat overlay. Avoid for promotional posters with text on them
// (cropping inside cells will fragment the type).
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

const DEFAULT_PALETTE: LayoutPalette = {
  brand: "#FF6B35",
  text: "#1a1a1a",
  textMuted: "#5a5a5a",
  paper: "#f4ede0",
  surface: "#0F1119",
};

export const layoutGrid: LayoutFn = async (base, ctx: LayoutContext) => {
  const { width: W, height: H } = PLATFORM_DIMENSIONS[ctx.platform];
  const palette = mergePalette(DEFAULT_PALETTE, ctx.palette);

  // Grid region — fill the entire canvas; meta band overlays bottom 240
  const gutter = 8;
  const cellW = Math.floor((W - gutter) / 2);
  const cellH = Math.floor((H - gutter) / 2);

  const baseMeta = await sharp(base).metadata();
  const baseW = baseMeta.width ?? cellW;
  const baseH = baseMeta.height ?? cellH;

  // Different "zoom" levels per cell — cell 0 is the full image, cell 1 is
  // a centered tighter crop, cell 2 is left-third, cell 3 is right-third.
  async function cropAndResize(
    extract: { left: number; top: number; width: number; height: number } | null,
  ): Promise<Buffer> {
    let pipeline = sharp(base);
    if (extract) {
      pipeline = pipeline.extract({
        left: Math.max(0, Math.min(baseW - 1, Math.round(extract.left))),
        top: Math.max(0, Math.min(baseH - 1, Math.round(extract.top))),
        width: Math.max(1, Math.min(baseW, Math.round(extract.width))),
        height: Math.max(1, Math.min(baseH, Math.round(extract.height))),
      });
    }
    return pipeline.resize(cellW, cellH, { fit: "cover" }).toBuffer();
  }

  const cell0 = await cropAndResize(null); // full
  const cell1 = await cropAndResize({
    left: baseW * 0.2,
    top: baseH * 0.2,
    width: baseW * 0.6,
    height: baseH * 0.6,
  }); // tight centre
  const cell2 = await cropAndResize({
    left: 0,
    top: baseH * 0.1,
    width: baseW * 0.5,
    height: baseH * 0.8,
  }); // left
  const cell3 = await cropAndResize({
    left: baseW * 0.5,
    top: baseH * 0.1,
    width: baseW * 0.5,
    height: baseH * 0.8,
  }); // right

  // Stage: paper bg (gutters bleed through)
  const stage = await sharp({
    create: { width: W, height: H, channels: 4, background: palette.paper },
  })
    .png()
    .toBuffer();

  // Meta band along bottom
  const bandH = 240;
  const textOverlay = renderText(W, H, (c2d) => {
    // Solid dark band
    c2d.fillStyle = palette.surface;
    c2d.fillRect(0, H - bandH, W, bandH);

    // Brand-orange seam
    c2d.fillStyle = palette.brand;
    c2d.fillRect(0, H - bandH, W, 4);

    // Title — left column
    c2d.font = `900 50px ${FONT_ZH}`;
    c2d.fillStyle = "#ffffff";
    c2d.textAlign = "left";
    c2d.fillText(ctx.titleZh, 60, H - bandH + 80);

    c2d.font = `400 22px ${FONT_ZH}`;
    c2d.fillStyle = "rgba(255,255,255,0.72)";
    c2d.fillText(ctx.titleEn, 60, H - bandH + 112);

    c2d.font = `500 24px ${FONT_ZH}`;
    c2d.fillStyle = "rgba(255,255,255,0.92)";
    c2d.fillText(`${ctx.venue}  ·  ${ctx.timeZh}`, 60, H - bandH + 168);

    // Price — right column
    c2d.font = `900 56px ${FONT_ZH}`;
    c2d.fillStyle = palette.brand;
    c2d.textAlign = "right";
    c2d.fillText(ctx.price, W - 60, H - bandH + 110);

    // Brand bottom-right
    c2d.font = `500 18px ${FONT_ZH}`;
    c2d.fillStyle = "rgba(255,255,255,0.55)";
    c2d.textAlign = "right";
    c2d.fillText(ctx.brandUrl, W - 60, H - 30);
  });

  return compositeOnBase(stage, [
    { input: cell0, top: 0, left: 0 },
    { input: cell1, top: 0, left: cellW + gutter },
    { input: cell2, top: cellH + gutter, left: 0 },
    { input: cell3, top: cellH + gutter, left: cellW + gutter },
    { input: textOverlay, top: 0, left: 0 },
  ]);
};
