// Layout: ribbon
// Full-bleed event image + a fat diagonal brand-coloured ribbon banner cuts
// across the centre of the slide carrying the title in white. A vintage
// "Hollywood premiere" or "stamp on a parcel" feel — graphic and direct.
//
// Best for marquee events that want immediate visual impact (concerts,
// festivals, signature exhibitions). Avoid for "quiet" cultural / talk
// events where the strong diagonal feels too aggressive.
import sharp from "sharp";
import { createCanvas } from "@napi-rs/canvas";
import { compositeOnBase, renderText } from "../image.js";
import { fitImage } from "./fit-image.js";
import { PLATFORM_DIMENSIONS } from "../types.js";
import {
  FONT_ZH_TRENDY,
  type LayoutContext,
  type LayoutFn,
  type LayoutPalette,
  mergePalette,
} from "./types.js";
import { drawBrandCta } from "./cta.js";

const DEFAULT_PALETTE: LayoutPalette = {
  brand: "#FF6B35",
  text: "#ffffff",
  textMuted: "rgba(255,255,255,0.78)",
  paper: "#000000",
  surface: "rgba(0,0,0,0.55)",
};

export const layoutRibbon: LayoutFn = async (base, ctx: LayoutContext) => {
  const { width: W, height: H } = PLATFORM_DIMENSIONS[ctx.platform];
  const palette = mergePalette(DEFAULT_PALETTE, ctx.palette);

  // Auto fit + blur letterbox so wide landscape sources keep all their
  // content visible behind the ribbon.
  const fitted = await fitImage(base, W, H, palette, { letterboxStyle: "blur" });
  const photo = await sharp(fitted).modulate({ brightness: 0.78, saturation: 0.92 }).toBuffer();

  // ---- Diagonal ribbon. Drawn on its own canvas, rotated, then composed.
  // Ribbon stretches well past the canvas edges so the rotated band still
  // covers full width. ----
  const ribbonH = 220;
  const ribbonW = Math.round(Math.sqrt(W * W + H * H) + 240); // diagonal length
  const ribbonCanvas = createCanvas(ribbonW, ribbonH + 40);
  const rcx = ribbonCanvas.getContext("2d");
  // Ribbon body (brand colour) — slight gradient for depth
  const grad = rcx.createLinearGradient(0, 20, 0, ribbonH + 20);
  grad.addColorStop(0, palette.brand);
  grad.addColorStop(0.5, palette.brand);
  grad.addColorStop(1, "rgba(0,0,0,0.18)");
  rcx.fillStyle = grad;
  rcx.fillRect(0, 20, ribbonW, ribbonH);
  // Top + bottom hairline rules
  rcx.fillStyle = "rgba(255,255,255,0.55)";
  rcx.fillRect(0, 28, ribbonW, 2);
  rcx.fillRect(0, ribbonH + 10, ribbonW, 2);
  // Side notches: two small triangle cutouts pointing outward
  rcx.globalCompositeOperation = "destination-out";
  rcx.beginPath();
  rcx.moveTo(0, 20);
  rcx.lineTo(60, 20 + ribbonH / 2);
  rcx.lineTo(0, ribbonH + 20);
  rcx.closePath();
  rcx.fill();
  rcx.beginPath();
  rcx.moveTo(ribbonW, 20);
  rcx.lineTo(ribbonW - 60, 20 + ribbonH / 2);
  rcx.lineTo(ribbonW, ribbonH + 20);
  rcx.closePath();
  rcx.fill();
  rcx.globalCompositeOperation = "source-over";

  // Title text on the ribbon, centred. Truncate gracefully on long titles.
  rcx.font = `900 84px ${FONT_ZH_TRENDY}`;
  rcx.fillStyle = "#ffffff";
  rcx.textAlign = "center";
  rcx.textBaseline = "middle";
  // Drop shadow for type punch
  rcx.shadowColor = "rgba(0,0,0,0.45)";
  rcx.shadowBlur = 12;
  rcx.shadowOffsetY = 2;
  let titleText = ctx.titleZh;
  // Auto-shrink if too wide for ribbon. Margin = 200px each side.
  const maxTitleW = ribbonW - 400;
  let fontSize = 84;
  while (rcx.measureText(titleText).width > maxTitleW && fontSize > 44) {
    fontSize -= 6;
    rcx.font = `900 ${fontSize}px ${FONT_ZH_TRENDY}`;
  }
  rcx.fillText(titleText, ribbonW / 2, 20 + ribbonH / 2 - 12);
  rcx.shadowBlur = 0;
  // Subtitle (English) below
  rcx.font = `500 26px ${FONT_ZH_TRENDY}`;
  rcx.fillStyle = "rgba(255,255,255,0.85)";
  rcx.fillText(ctx.titleEn, ribbonW / 2, 20 + ribbonH / 2 + 50);

  // Rotate the ribbon by ~-15°, then extract the canvas-sized centred
  // region so the rotated buffer (which is bigger than W×H to keep the
  // ribbon edges off-screen) doesn't error out the final composite.
  const rotatedFull = await sharp(Buffer.from(ribbonCanvas.toBuffer("image/png")))
    .rotate(-15, { background: { r: 0, g: 0, b: 0, alpha: 0 } })
    .png()
    .toBuffer();
  const fullMeta = await sharp(rotatedFull).metadata();
  const fullW = fullMeta.width ?? W;
  const fullH = fullMeta.height ?? H;
  const cropX = Math.max(0, Math.round((fullW - W) / 2));
  const cropY = Math.max(0, Math.round((fullH - H) / 2));
  const ribbon = await sharp(rotatedFull)
    .extract({
      left: cropX,
      top: cropY,
      width: Math.min(W, fullW),
      height: Math.min(H, fullH),
    })
    .png()
    .toBuffer();

  // ---- Top + bottom dark gradients for legibility (brand strip + meta) +
  // sparkle clusters around the diagonal ribbon to dress the corners.
  const gradient = await new Promise<Buffer>((resolve) => {
    const c = createCanvas(W, H);
    const cx = c.getContext("2d");
    // Top gradient
    const gTop = cx.createLinearGradient(0, 0, 0, 200);
    gTop.addColorStop(0, "rgba(0,0,0,0.78)");
    gTop.addColorStop(1, "rgba(0,0,0,0)");
    cx.fillStyle = gTop;
    cx.fillRect(0, 0, W, 200);
    // Bottom gradient
    const gBot = cx.createLinearGradient(0, H, 0, H - 220);
    gBot.addColorStop(0, "rgba(0,0,0,0.85)");
    gBot.addColorStop(1, "rgba(0,0,0,0)");
    cx.fillStyle = gBot;
    cx.fillRect(0, H - 220, W, 220);

    // Sparkle clusters around the diagonal ribbon corners — top-left and
    // bottom-right where the ribbon doesn't reach.
    cx.strokeStyle = "#ffffff";
    cx.lineWidth = 4;
    cx.lineCap = "round";
    for (const [px, py, ps] of [
      [80, 90, 14],
      [140, 60, 10],
      [60, 160, 10],
      [W - 100, H - 80, 14],
      [W - 160, H - 60, 10],
      [W - 60, H - 160, 10],
    ]) {
      cx.beginPath();
      cx.moveTo(px - ps, py);
      cx.lineTo(px + ps, py);
      cx.moveTo(px, py - ps);
      cx.lineTo(px, py + ps);
      cx.stroke();
    }
    // 4-point stars in brand colour
    cx.fillStyle = palette.brand;
    for (const [sx, sy, ss] of [
      [110, 130, 12],
      [W - 110, H - 130, 12],
      [W * 0.5, 70, 10],
      [W * 0.5, H - 50, 10],
    ]) {
      cx.beginPath();
      cx.moveTo(sx, sy - ss);
      cx.lineTo(sx + ss * 0.32, sy - ss * 0.32);
      cx.lineTo(sx + ss, sy);
      cx.lineTo(sx + ss * 0.32, sy + ss * 0.32);
      cx.lineTo(sx, sy + ss);
      cx.lineTo(sx - ss * 0.32, sy + ss * 0.32);
      cx.lineTo(sx - ss, sy);
      cx.lineTo(sx - ss * 0.32, sy - ss * 0.32);
      cx.closePath();
      cx.fill();
    }
    // Tiny dot clusters along the bottom-left + top-right
    cx.fillStyle = "rgba(255,255,255,0.7)";
    for (const [dx, dy] of [
      [W * 0.04, H * 0.85],
      [W * 0.08, H * 0.92],
      [W * 0.12, H * 0.86],
      [W * 0.96, H * 0.15],
      [W * 0.92, H * 0.08],
      [W * 0.88, H * 0.14],
    ]) {
      cx.beginPath();
      cx.arc(dx, dy, 4, 0, Math.PI * 2);
      cx.fill();
    }
    resolve(Buffer.from(c.toBuffer("image/png")));
  });

  const textOverlay = renderText(W, H, (c2d) => {
    // CTA pill top-right, white-on-photo background.
    drawBrandCta(c2d, {
      platform: ctx.platform,
      x: W - 60,
      y: 70,
      align: "right",
      palette,
      font: FONT_ZH_TRENDY,
      style: "pill",
    });

    // Bottom: venue + time + price
    c2d.shadowColor = "rgba(0,0,0,0.6)";
    c2d.shadowBlur = 14;
    c2d.font = `600 34px ${FONT_ZH_TRENDY}`;
    c2d.fillStyle = "#ffffff";
    c2d.textAlign = "left";
    c2d.fillText(ctx.venue, 60, H - 130);
    c2d.fillText(ctx.timeZh, 60, H - 78);

    c2d.font = `900 56px ${FONT_ZH_TRENDY}`;
    c2d.fillStyle = palette.brand;
    c2d.textAlign = "right";
    c2d.fillText(ctx.price, W - 60, H - 80);
    c2d.shadowBlur = 0;
  });

  return compositeOnBase(photo, [
    { input: gradient, top: 0, left: 0 },
    { input: ribbon, top: 0, left: 0 },
    { input: textOverlay, top: 0, left: 0 },
  ]);
};
