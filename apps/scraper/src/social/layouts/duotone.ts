// Layout: duotone
// Photo is mapped to a two-colour gradient (palette.surface for dark tones,
// palette.brand for highlights) — a classic posterised editorial effect.
// Strong unified colour story: the slide's mood follows palette.brand
// directly, more so than a tinted overlay would.
//
// Best for photographic bases where a unified colour identity matters more
// than literal colours (concerts, sports, performance, abstract events).
// Avoid for promotional posters with on-poster type — duotone destroys
// readability of poster text.
import sharp from "sharp";
import { compositeOnBase, renderText } from "../image.js";
import { fitImage } from "./fit-image.js";
import { drawBrandCta } from "./cta.js";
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
  text: "#ffffff",
  textMuted: "rgba(255,255,255,0.78)",
  paper: "#ffffff",
  surface: "#0d0d0d",
};

function hexToRgb(hex: string): { r: number; g: number; b: number } {
  const n = parseInt(hex.replace("#", ""), 16);
  return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255 };
}

export const layoutDuotone: LayoutFn = async (base, ctx: LayoutContext) => {
  const { width: W, height: H } = PLATFORM_DIMENSIONS[ctx.platform];
  const palette = mergePalette(DEFAULT_PALETTE, ctx.palette);

  // Pull base into greyscale luminance, then map L → linear blend of two colours.
  // Content-aware fit so posters keep their type intact under the duotone wash.
  // Force cover: duotone wash recolours the whole canvas; edge crop is
  // invisible under the colour mapping but a letterbox would show as a
  // distinct band of the secondary colour.
  const fitted = await fitImage(base, W, H, palette, { fit: "cover" });
  const grey = await sharp(fitted).greyscale().raw().toBuffer({ resolveWithObject: true });

  const dark = hexToRgb(palette.surface);
  const light = hexToRgb(palette.brand);

  const out = Buffer.alloc(W * H * 3);
  // grey buffer: 1 channel after greyscale + raw → length = W*H
  const px = grey.data;
  for (let i = 0; i < px.length; i++) {
    const t = px[i] / 255; // 0..1
    out[i * 3] = Math.round(dark.r + (light.r - dark.r) * t);
    out[i * 3 + 1] = Math.round(dark.g + (light.g - dark.g) * t);
    out[i * 3 + 2] = Math.round(dark.b + (light.b - dark.b) * t);
  }
  const duotoneBuf = await sharp(out, {
    raw: { width: W, height: H, channels: 3 },
  })
    .png()
    .toBuffer();

  // Bottom dark gradient + Memphis confetti scattered across the duotone
  // wash. Without ornaments the layout is one giant tinted photo + text, which
  // reads as flat. The confetti + edge-tape strips give it the same visual
  // density as the 12.12 / 充值大回馈 references where the photo never goes
  // unaccompanied.
  const gradient = await (async () => {
    const { createCanvas } = await import("@napi-rs/canvas");
    const c = createCanvas(W, H);
    const cx = c.getContext("2d");
    const g = cx.createLinearGradient(0, H, 0, H * 0.45);
    g.addColorStop(0, "rgba(0,0,0,0.78)");
    g.addColorStop(1, "rgba(0,0,0,0)");
    cx.fillStyle = g;
    cx.fillRect(0, 0, W, H);
    // Memphis confetti — small filled shapes sprinkled along the right edge
    // and across the upper band. Brand colour + white at low opacity so they
    // sit "on" the photo without dominating.
    const scatter: Array<[number, number, number, string, string]> = [
      [W * 0.92, 80, 22, "circle", "#ffffff"],
      [W * 0.06, 110, 16, "rhombus", palette.brand],
      [W * 0.18, 70, 12, "tri", "#ffffff"],
      [W * 0.86, 180, 14, "tri", palette.brand],
      [W * 0.95, 280, 10, "circle", "#ffffff"],
      [W * 0.04, 240, 14, "circle", palette.brand],
      [W * 0.5, 60, 12, "rhombus", "#ffffff"],
      [W * 0.7, 130, 16, "circle", palette.brand],
      [W * 0.32, 170, 10, "tri", "#ffffff"],
      [W * 0.96, H * 0.55, 18, "rhombus", "#ffffff"],
      [W * 0.04, H * 0.55, 12, "tri", palette.brand],
      [W * 0.94, H * 0.4, 14, "circle", palette.brand],
      [W * 0.05, H * 0.42, 16, "circle", "#ffffff"],
    ];
    for (const [sx, sy, sz, shape, colour] of scatter) {
      cx.fillStyle = colour;
      cx.globalAlpha = 0.85;
      cx.save();
      cx.translate(sx, sy);
      cx.rotate(((sx + sy) % 30) * 0.04);
      if (shape === "circle") {
        cx.beginPath();
        cx.arc(0, 0, sz, 0, Math.PI * 2);
        cx.fill();
      } else if (shape === "rhombus") {
        cx.beginPath();
        cx.moveTo(0, -sz);
        cx.lineTo(sz, 0);
        cx.lineTo(0, sz);
        cx.lineTo(-sz, 0);
        cx.closePath();
        cx.fill();
      } else {
        cx.beginPath();
        cx.moveTo(0, -sz);
        cx.lineTo(sz, sz);
        cx.lineTo(-sz, sz);
        cx.closePath();
        cx.fill();
      }
      cx.restore();
    }
    cx.globalAlpha = 1;
    // Edge repeating tape "WORLD TOUR · WORLD TOUR" running down the left
    // edge — borrowed from the FOTOR DESIGN ref, gives the slide a
    // "merchandised" feel.
    cx.fillStyle = "rgba(255,255,255,0.5)";
    cx.font = `900 18px ${FONT_ZH}`;
    cx.textBaseline = "middle";
    cx.save();
    cx.translate(34, H / 2);
    cx.rotate(-Math.PI / 2);
    cx.textAlign = "center";
    const tapeText = (ctx.titleEn ? `${ctx.titleEn.toUpperCase()} · ` : "EVENT · ").repeat(8);
    cx.fillText(tapeText, 0, 0);
    cx.restore();
    cx.textBaseline = "alphabetic";
    return Buffer.from(c.toBuffer("image/png"));
  })();

  const textOverlay = renderText(W, H, (c2d) => {
    drawBrandCta(c2d, {
      x: W - 60,
      y: 64,
      align: "right",
      palette,
      font: FONT_ZH,
      style: "pill",
    });

    // Title
    c2d.font = `900 76px ${FONT_ZH}`;
    c2d.fillStyle = "#ffffff";
    c2d.fillText(ctx.titleZh, 60, H - 240);

    c2d.font = `400 26px ${FONT_ZH}`;
    c2d.fillStyle = "rgba(255,255,255,0.78)";
    c2d.fillText(ctx.titleEn, 60, H - 200);

    // Meta — bumped from 28→34px.
    c2d.font = `600 34px ${FONT_ZH}`;
    c2d.fillStyle = "rgba(255,255,255,0.95)";
    c2d.fillText(ctx.venue, 60, H - 132);
    c2d.fillText(ctx.timeZh, 60, H - 88);

    // Price — white pill with brand-coloured text. Earlier rev painted price
    // in palette.paper which is dark (#1a1530) on the neon preset, so price
    // disappeared into the magenta wash. The pill guarantees a contrasting
    // backdrop regardless of the duotone hue.
    c2d.font = `900 44px ${FONT_ZH}`;
    const priceText = ctx.price;
    const priceW = c2d.measureText(priceText).width;
    const padX = 22;
    const padY = 14;
    const pillH = 56;
    const pillW = priceW + padX * 2;
    const pillX = W - 60 - pillW;
    const pillY = H - 90 - pillH + 10;
    c2d.fillStyle = "#ffffff";
    c2d.beginPath();
    c2d.roundRect(pillX, pillY, pillW, pillH, 14);
    c2d.fill();
    c2d.fillStyle = palette.brand;
    c2d.textAlign = "left";
    c2d.textBaseline = "middle";
    c2d.fillText(priceText, pillX + padX, pillY + pillH / 2 + 2);
    c2d.textBaseline = "alphabetic";
    void padY;
  });

  return compositeOnBase(duotoneBuf, [
    { input: gradient, top: 0, left: 0 },
    { input: textOverlay, top: 0, left: 0 },
  ]);
};
