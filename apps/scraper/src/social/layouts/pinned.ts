// Layout: pinned
// Inspired by the 618 巅峰时刻 poster — gradient saturated background, two
// small clip / pin graphics at the top suggesting the poster is fastened
// to a wall, a chunky 3D-extruded headline with white outline + dark
// drop, a rotating circular price stamp, and decorative "splash" shapes
// + abstract silhouette blobs around the title. Pure illustration — no
// photo.
//
// Best for marquee promotional events, sales, big concerts. Avoid for
// quiet / cultural events.
import { createCanvas } from "@napi-rs/canvas";
import { compositeOnBase, renderText } from "../image.js";
import { PLATFORM_DIMENSIONS } from "../types.js";
import {
  FONT_ZH,
  FONT_ZH_TRENDY,
  type LayoutContext,
  type LayoutFn,
  type LayoutPalette,
  mergePalette,
} from "./types.js";
import { drawBrandCta } from "./cta.js";

const DEFAULT_PALETTE: LayoutPalette = {
  brand: "#ffe600", // bright yellow extrude colour
  text: "#ffffff",
  textMuted: "rgba(255,255,255,0.78)",
  paper: "#ffe600",
  surface: "#7c2dde", // saturated purple gradient anchor
};

// Photo argument is unused — this layout is illustration-driven.
export const layoutPinned: LayoutFn = async (_base: Buffer, ctx: LayoutContext) => {
  const { width: W, height: H } = PLATFORM_DIMENSIONS[ctx.platform];
  const palette = mergePalette(DEFAULT_PALETTE, ctx.palette);

  // ---- Saturated gradient background (purple to magenta) ----
  const bgCanvas = createCanvas(W, H);
  const bgCx = bgCanvas.getContext("2d");
  const grad = bgCx.createLinearGradient(0, 0, W, H);
  grad.addColorStop(0, palette.surface);
  grad.addColorStop(1, "#d63aa0"); // magenta
  bgCx.fillStyle = grad;
  bgCx.fillRect(0, 0, W, H);

  // ---- BIG MAIN VISUAL: comic-style burst star behind the title
  // (modelled on the 充值大回馈 reference where a single big shape carries
  // the visual weight). The title in textOverlay later sits on top. ----
  const burstCx = W / 2;
  const burstCy = H * 0.42;
  bgCx.fillStyle = palette.brand;
  bgCx.beginPath();
  const spikes = 16;
  const outerR = 380;
  const innerR = 280;
  for (let j = 0; j < spikes * 2; j++) {
    const r = j % 2 === 0 ? outerR : innerR;
    const a = (j / (spikes * 2)) * Math.PI * 2 - Math.PI / 2;
    const xx = burstCx + Math.cos(a) * r;
    const yy = burstCy + Math.sin(a) * r;
    if (j === 0) bgCx.moveTo(xx, yy);
    else bgCx.lineTo(xx, yy);
  }
  bgCx.closePath();
  bgCx.fill();
  // White inner ring outline for the burst (sticker feel)
  bgCx.strokeStyle = "#ffffff";
  bgCx.lineWidth = 3;
  bgCx.beginPath();
  for (let j = 0; j < spikes * 2; j++) {
    const r = (j % 2 === 0 ? outerR : innerR) - 24;
    const a = (j / (spikes * 2)) * Math.PI * 2 - Math.PI / 2;
    const xx = burstCx + Math.cos(a) * r;
    const yy = burstCy + Math.sin(a) * r;
    if (j === 0) bgCx.moveTo(xx, yy);
    else bgCx.lineTo(xx, yy);
  }
  bgCx.closePath();
  bgCx.stroke();

  // Soft white blob accents at the corners (no central clutter — burst owns the centre)
  bgCx.fillStyle = "#ffffff";
  for (const [bx, by, br, ba] of [
    [W * 0.12, H * 0.85, 110, 0.15],
    [W * 0.92, H * 0.82, 100, 0.15],
    [W * 0.95, H * 0.12, 80, 0.15],
    [W * 0.06, H * 0.16, 70, 0.15],
  ]) {
    bgCx.globalAlpha = ba;
    bgCx.beginPath();
    bgCx.arc(bx, by, br, 0, Math.PI * 2);
    bgCx.fill();
  }
  bgCx.globalAlpha = 1;

  // Sparse confetti dots at the corners only (away from the burst)
  bgCx.fillStyle = palette.brand;
  for (const [cx, cy, cr] of [
    [W * 0.05, H * 0.7, 12],
    [W * 0.95, H * 0.7, 14],
    [W * 0.08, H * 0.3, 10],
    [W * 0.92, H * 0.3, 8],
    [W * 0.5, H * 0.92, 14],
    [W * 0.5, H * 0.06, 10],
  ]) {
    bgCx.beginPath();
    bgCx.arc(cx, cy, cr, 0, Math.PI * 2);
    bgCx.fill();
  }

  // White cross sparkles only at the very corners
  bgCx.strokeStyle = "#ffffff";
  bgCx.lineWidth = 4;
  bgCx.lineCap = "round";
  for (const [px, py, ps] of [
    [W * 0.18, H * 0.92, 14],
    [W * 0.82, H * 0.92, 14],
    [W * 0.18, H * 0.08, 12],
    [W * 0.82, H * 0.08, 12],
  ]) {
    bgCx.beginPath();
    bgCx.moveTo(px - ps, py);
    bgCx.lineTo(px + ps, py);
    bgCx.moveTo(px, py - ps);
    bgCx.lineTo(px, py + ps);
    bgCx.stroke();
  }

  // Brand-colour micro accents (small filled circles) — bumped to 14
  // positions so the negative space outside the burst is dressed.
  bgCx.fillStyle = palette.brand;
  for (const [ax, ay, ar] of [
    [W * 0.7, 220, 18],
    [W * 0.18, H * 0.45, 12],
    [W * 0.92, H * 0.7, 22],
    [W * 0.06, H * 0.7, 14],
    [W * 0.32, H * 0.62, 16],
    [W * 0.78, H * 0.55, 10],
    [W * 0.5, H * 0.86, 24],
    [W * 0.14, H * 0.78, 10],
    [W * 0.86, H * 0.18, 14],
    [W * 0.22, H * 0.1, 8],
    [W * 0.78, H * 0.92, 12],
    [W * 0.42, H * 0.94, 8],
    [W * 0.62, H * 0.92, 16],
    [W * 0.04, H * 0.5, 8],
  ]) {
    bgCx.beginPath();
    bgCx.arc(ax, ay, ar, 0, Math.PI * 2);
    bgCx.fill();
  }

  // Memphis squares (small dark filled rectangles) tucked into the corners
  // for additional density, modelled on the 12.12 BIG SALE ref where small
  // squares scatter alongside circles.
  bgCx.fillStyle = palette.surface;
  for (const [sx, sy, sw] of [
    [W * 0.1, H * 0.55, 14],
    [W * 0.88, H * 0.45, 18],
    [W * 0.16, H * 0.88, 12],
    [W * 0.84, H * 0.92, 16],
    [W * 0.5, H * 0.96, 10],
    [W * 0.04, H * 0.36, 12],
  ]) {
    bgCx.save();
    bgCx.translate(sx, sy);
    bgCx.rotate(((sx + sy) % 60) * 0.02);
    bgCx.fillRect(-sw / 2, -sw / 2, sw, sw);
    bgCx.restore();
  }

  // Edge repeating "FEATURED · TODAY" tape on left + right edges (rotated),
  // closes off the side dead-band at the corners.
  bgCx.fillStyle = "rgba(255,255,255,0.45)";
  bgCx.font = `900 18px ${FONT_ZH_TRENDY}`;
  bgCx.textBaseline = "middle";
  const edgeText = "FEATURED · TODAY · FEATURED · TODAY · FEATURED · TODAY · ";
  bgCx.save();
  bgCx.translate(28, H / 2);
  bgCx.rotate(-Math.PI / 2);
  bgCx.textAlign = "center";
  bgCx.fillText(edgeText, 0, 0);
  bgCx.restore();
  bgCx.save();
  bgCx.translate(W - 28, H / 2);
  bgCx.rotate(Math.PI / 2);
  bgCx.textAlign = "center";
  bgCx.fillText(edgeText, 0, 0);
  bgCx.restore();
  bgCx.textBaseline = "alphabetic";

  // ---- Two small clip graphics at the top (paper-pinning illusion) ----
  function drawClip(
    cx: ReturnType<typeof createCanvas>["getContext"] extends (...args: never[]) => infer R
      ? R
      : never,
    x: number,
    y: number,
  ) {
    cx.save();
    cx.translate(x, y);
    cx.rotate((-8 * Math.PI) / 180);
    // Body (steel grey)
    cx.fillStyle = "#9aa0aa";
    cx.beginPath();
    cx.roundRect(-30, -10, 60, 36, 6);
    cx.fill();
    // Inner darker rectangle (the metal lever)
    cx.fillStyle = "#5a606a";
    cx.fillRect(-22, -2, 44, 6);
    // Highlights
    cx.fillStyle = "rgba(255,255,255,0.4)";
    cx.fillRect(-26, -7, 52, 3);
    cx.restore();
  }
  drawClip(bgCx, W * 0.25, 30);
  drawClip(bgCx, W * 0.75, 30);
  // Tiny "string" lines from clips up to the top edge
  bgCx.strokeStyle = "rgba(255,255,255,0.45)";
  bgCx.lineWidth = 1.5;
  bgCx.beginPath();
  bgCx.moveTo(W * 0.25, 14);
  bgCx.lineTo(W * 0.25 - 6, 0);
  bgCx.stroke();
  bgCx.beginPath();
  bgCx.moveTo(W * 0.75, 14);
  bgCx.lineTo(W * 0.75 + 6, 0);
  bgCx.stroke();
  const bgWithClips = Buffer.from(bgCanvas.toBuffer("image/png"));

  // ---- Rotating circular discount stamp bottom-right ----
  const stampSize = 220;
  const stampCanvas = createCanvas(stampSize + 20, stampSize + 20);
  const sx = stampCanvas.getContext("2d");
  sx.translate((stampSize + 20) / 2, (stampSize + 20) / 2);
  sx.rotate((10 * Math.PI) / 180);
  // Filled disc — palette.brand (yellow)
  sx.fillStyle = palette.brand;
  sx.beginPath();
  sx.arc(0, 0, stampSize / 2, 0, Math.PI * 2);
  sx.fill();
  // Outline ring (text colour)
  sx.strokeStyle = palette.surface;
  sx.lineWidth = 4;
  sx.beginPath();
  sx.arc(0, 0, stampSize / 2 - 14, 0, Math.PI * 2);
  sx.stroke();
  // Centre big "PRICE" + price
  sx.fillStyle = palette.surface;
  sx.font = `900 22px ${FONT_ZH_TRENDY}`;
  sx.textAlign = "center";
  sx.textBaseline = "middle";
  sx.fillText("FROM", 0, -42);
  sx.font = `900 48px ${FONT_ZH_TRENDY}`;
  sx.fillText(ctx.price.split(/[-–]/)[0].trim(), 0, 6);
  sx.font = `700 16px ${FONT_ZH_TRENDY}`;
  sx.fillText("LIMITED", 0, 50);
  const stamp = Buffer.from(stampCanvas.toBuffer("image/png"));

  const textOverlay = renderText(W, H, (c2d) => {
    // Tiny eyebrow above the headline
    c2d.font = `800 22px ${FONT_ZH_TRENDY}`;
    c2d.fillStyle = palette.brand;
    c2d.textAlign = "center";
    c2d.textBaseline = "alphabetic";
    c2d.fillText("◆ FEATURED EVENT ◆", W / 2, 200);

    // Mega 3D-extruded headline. Render in 3 passes:
    //   1. Drop shadow (palette.surface, offset)
    //   2. Extrude layer (brand-colour, slight offset down-right)
    //   3. White face on top
    const titleStripped = ctx.titleZh.replace(/\s+/g, "");
    const titleSize = titleStripped.length <= 4 ? 220 : titleStripped.length <= 7 ? 168 : 124;
    c2d.font = `900 ${titleSize}px ${FONT_ZH_TRENDY}`;
    c2d.textAlign = "center";
    c2d.textBaseline = "alphabetic";
    const titleY = Math.round(H * 0.42);
    // 1) shadow
    c2d.shadowColor = "rgba(0,0,0,0.45)";
    c2d.shadowBlur = 18;
    c2d.shadowOffsetY = 8;
    c2d.fillStyle = palette.surface;
    c2d.fillText(ctx.titleZh, W / 2 + 10, titleY + 10);
    c2d.shadowBlur = 0;
    c2d.shadowOffsetY = 0;
    // 2) extrude (brand-colour, white text behind, multi-step offset)
    for (let off = 7; off >= 1; off--) {
      c2d.fillStyle = palette.brand;
      c2d.fillText(ctx.titleZh, W / 2 + off, titleY + off);
    }
    // 3) white face + dark stroke
    c2d.strokeStyle = palette.surface;
    c2d.lineWidth = 6;
    c2d.lineJoin = "round";
    c2d.strokeText(ctx.titleZh, W / 2, titleY);
    c2d.fillStyle = "#ffffff";
    c2d.fillText(ctx.titleZh, W / 2, titleY);

    // Subtitle below — small white-on-magenta capsule
    c2d.font = `700 22px ${FONT_ZH_TRENDY}`;
    c2d.textAlign = "center";
    const subText = ctx.titleEn;
    const subW = c2d.measureText(subText).width + 56;
    c2d.fillStyle = "#ffffff";
    c2d.beginPath();
    c2d.roundRect(W / 2 - subW / 2, titleY + 30, subW, 50, 25);
    c2d.fill();
    c2d.fillStyle = palette.surface;
    c2d.textBaseline = "middle";
    c2d.fillText(subText, W / 2, titleY + 56);
    c2d.textBaseline = "alphabetic";

    // Bottom-right meta beside the stamp
    c2d.fillStyle = "#ffffff";
    c2d.textAlign = "right";
    c2d.font = `700 26px ${FONT_ZH}`;
    c2d.fillText(ctx.timeZh, W - 60, H - 250);
    c2d.font = `600 22px ${FONT_ZH}`;
    c2d.fillStyle = "rgba(255,255,255,0.85)";
    c2d.fillText(ctx.venue, W - 60, H - 220);

    // CTA pill bottom-centre (between photo and stamp)
    drawBrandCta(c2d, {
      x: W / 2,
      y: H - 70,
      align: "left",
      palette,
      font: FONT_ZH_TRENDY,
      style: "pill",
      accent: palette.brand,
      textColour: palette.surface,
    });
  });

  return compositeOnBase(bgWithClips, [
    { input: stamp, top: H - stampSize - 60, left: W - stampSize - 60 },
    { input: textOverlay, top: 0, left: 0 },
  ]);
};
