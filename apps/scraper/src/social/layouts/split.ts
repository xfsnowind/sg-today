// Layout: split
// Inspired by Canva's 毕业快乐 poster — top sky-coloured zone + bottom
// brand-coloured ground zone, with a giant brush-style headline straddling
// the seam. Pure illustration — no photo. A row of mountain / wave
// silhouettes lives on the seam in place of the figures from the
// reference poster, with stars / clouds / birds in the sky and grass
// strokes on the ground.
//
// Best for outdoor / open-air / "moment in time" events (concerts on the
// beach, festivals, sports days, sunset cruises). Avoid for indoor
// poster-style events — the open dual-zone composition undersells them.
import { createCanvas } from "@napi-rs/canvas";
import { compositeOnBase, renderText } from "../image.js";
import { PLATFORM_DIMENSIONS } from "../types.js";
import {
  FONT_ZH,
  FONT_ZH_BRUSH,
  type LayoutContext,
  type LayoutFn,
  type LayoutPalette,
  mergePalette,
} from "./types.js";
import { drawBrandCta } from "./cta.js";

const DEFAULT_PALETTE: LayoutPalette = {
  brand: "#3a8a4a",
  text: "#0d2418",
  textMuted: "#3a5a48",
  paper: "#dceaf5", // sky tint
  surface: "#3a8a4a", // ground colour
};

// Photo argument is unused — this layout is illustration-driven.
export const layoutSplit: LayoutFn = async (_base, ctx: LayoutContext) => {
  const { width: W, height: H } = PLATFORM_DIMENSIONS[ctx.platform];
  const palette = mergePalette(DEFAULT_PALETTE, ctx.palette);

  // ---- Two-zone background: sky gradient on top, ground colour on bottom ----
  const seamY = Math.round(H * 0.62);
  const bgCanvas = createCanvas(W, H);
  const bgCx = bgCanvas.getContext("2d");
  // Sky: vertical gradient from white to paper-tint
  const skyGrad = bgCx.createLinearGradient(0, 0, 0, seamY);
  skyGrad.addColorStop(0, "#ffffff");
  skyGrad.addColorStop(1, palette.paper);
  bgCx.fillStyle = skyGrad;
  bgCx.fillRect(0, 0, W, seamY);
  // Ground: solid brand-derived colour
  bgCx.fillStyle = palette.surface;
  bgCx.fillRect(0, seamY, W, H - seamY);

  // ---- DENSE SKY decoration ----
  // Three fluffy white clouds at varying sizes
  bgCx.fillStyle = "#ffffff";
  for (const [cx, cy, cs] of [
    [W * 0.15, 280, 1],
    [W * 0.78, 380, 0.85],
    [W * 0.5, 600, 0.7],
    [W * 0.88, 680, 0.6],
  ]) {
    bgCx.globalAlpha = 0.85;
    // 3-bubble cloud
    for (const [dx, dy, dr] of [
      [-40, 0, 38],
      [0, -10, 50],
      [40, 0, 38],
      [-15, 14, 30],
      [20, 14, 30],
    ]) {
      bgCx.beginPath();
      bgCx.arc(cx + dx * cs, cy + dy * cs, dr * cs, 0, Math.PI * 2);
      bgCx.fill();
    }
  }
  bgCx.globalAlpha = 1;

  // Pin-prick stars all over the sky
  bgCx.fillStyle = "#ffffff";
  for (let i = 0; i < 40; i++) {
    bgCx.globalAlpha = 0.45 + Math.random() * 0.4;
    const x = Math.random() * W;
    const y = Math.random() * (seamY - 60) + 30;
    const r = 1 + Math.random() * 3.5;
    bgCx.beginPath();
    bgCx.arc(x, y, r, 0, Math.PI * 2);
    bgCx.fill();
  }
  bgCx.globalAlpha = 1;

  // Sparkle 4-point stars in brand colour, scattered
  bgCx.fillStyle = palette.brand;
  for (const [sx, sy, ss] of [
    [W * 0.08, 180, 14],
    [W * 0.92, 280, 12],
    [W * 0.4, 340, 10],
    [W * 0.7, 540, 8],
    [W * 0.3, 720, 11],
    [W * 0.95, 600, 9],
  ]) {
    bgCx.beginPath();
    bgCx.moveTo(sx, sy - ss);
    bgCx.lineTo(sx + ss * 0.3, sy - ss * 0.3);
    bgCx.lineTo(sx + ss, sy);
    bgCx.lineTo(sx + ss * 0.3, sy + ss * 0.3);
    bgCx.lineTo(sx, sy + ss);
    bgCx.lineTo(sx - ss * 0.3, sy + ss * 0.3);
    bgCx.lineTo(sx - ss, sy);
    bgCx.lineTo(sx - ss * 0.3, sy - ss * 0.3);
    bgCx.closePath();
    bgCx.fill();
  }

  // Birds in flight — six V-shapes scattered in the sky
  bgCx.strokeStyle = palette.brand;
  bgCx.lineWidth = 4;
  bgCx.lineCap = "round";
  for (const [bx, by, bs] of [
    [W * 0.18, 110, 22],
    [W * 0.78, 160, 18],
    [W * 0.5, 90, 14],
    [W * 0.34, 480, 16],
    [W * 0.66, 700, 12],
    [W * 0.05, 420, 10],
  ]) {
    bgCx.beginPath();
    bgCx.moveTo(bx - bs, by + bs * 0.4);
    bgCx.lineTo(bx, by);
    bgCx.lineTo(bx + bs, by + bs * 0.4);
    bgCx.stroke();
  }

  // Sun behind the mountains — bigger than before, with rays
  const sunCx = W * 0.65;
  const sunCy = seamY - 50;
  bgCx.fillStyle = palette.brand;
  bgCx.globalAlpha = 0.95;
  bgCx.beginPath();
  bgCx.arc(sunCx, sunCy, 90, 0, Math.PI * 2);
  bgCx.fill();
  // Sun rays
  bgCx.strokeStyle = palette.brand;
  bgCx.lineWidth = 6;
  for (let r = 0; r < 12; r++) {
    const a = (r / 12) * Math.PI * 2;
    bgCx.beginPath();
    bgCx.moveTo(sunCx + Math.cos(a) * 110, sunCy + Math.sin(a) * 110);
    bgCx.lineTo(sunCx + Math.cos(a) * 145, sunCy + Math.sin(a) * 145);
    bgCx.stroke();
  }
  bgCx.globalAlpha = 1;

  // Mid-sky yellow ribbon banner — borrowed from the 春日绿植 / 集市行乐 refs.
  // Hooks the title to the mountain seam visually so the band between them
  // doesn't read as dead sky. Hard-coded yellow + brand outline so it stands
  // off the cool sky regardless of palette.
  bgCx.save();
  bgCx.translate(W / 2, H * 0.49);
  bgCx.rotate(-0.04);
  bgCx.fillStyle = "#FFCD3C";
  bgCx.beginPath();
  bgCx.roundRect(-260, -30, 520, 60, 30);
  bgCx.fill();
  bgCx.strokeStyle = palette.brand;
  bgCx.lineWidth = 4;
  bgCx.beginPath();
  bgCx.roundRect(-260, -30, 520, 60, 30);
  bgCx.stroke();
  // Tail folds
  bgCx.fillStyle = "#e6b022";
  bgCx.beginPath();
  bgCx.moveTo(-260, -30);
  bgCx.lineTo(-285, 0);
  bgCx.lineTo(-260, 30);
  bgCx.closePath();
  bgCx.fill();
  bgCx.beginPath();
  bgCx.moveTo(260, -30);
  bgCx.lineTo(285, 0);
  bgCx.lineTo(260, 30);
  bgCx.closePath();
  bgCx.fill();
  // Ribbon text
  bgCx.fillStyle = palette.text;
  bgCx.font = `900 28px ${FONT_ZH_BRUSH}`;
  bgCx.textAlign = "center";
  bgCx.textBaseline = "middle";
  bgCx.fillText("· DON'T MISS · 别错过 ·", 0, 0);
  bgCx.textBaseline = "alphabetic";
  bgCx.restore();

  // Two extra cloud clusters near the ribbon for sky density
  bgCx.fillStyle = "#ffffff";
  bgCx.globalAlpha = 0.85;
  for (const [cx, cy, cs] of [
    [W * 0.08, H * 0.45, 0.6],
    [W * 0.92, H * 0.5, 0.55],
  ]) {
    for (const [dx, dy, dr] of [
      [-30, 0, 28],
      [0, -8, 36],
      [30, 0, 28],
      [-12, 10, 22],
      [16, 10, 22],
    ]) {
      bgCx.beginPath();
      bgCx.arc(cx + dx * cs, cy + dy * cs, dr * cs, 0, Math.PI * 2);
      bgCx.fill();
    }
  }
  bgCx.globalAlpha = 1;

  // Stylised back-row mountain silhouette (lighter, palette.surface @ 50%)
  bgCx.fillStyle = palette.surface;
  bgCx.globalAlpha = 0.5;
  bgCx.beginPath();
  bgCx.moveTo(0, seamY);
  bgCx.lineTo(W * 0.08, seamY - 60);
  bgCx.lineTo(W * 0.22, seamY - 30);
  bgCx.lineTo(W * 0.38, seamY - 100);
  bgCx.lineTo(W * 0.55, seamY - 50);
  bgCx.lineTo(W * 0.7, seamY - 130);
  bgCx.lineTo(W * 0.88, seamY - 60);
  bgCx.lineTo(W, seamY - 90);
  bgCx.lineTo(W, seamY);
  bgCx.closePath();
  bgCx.fill();

  // Front-row mountain silhouette (darker, full opacity) — bigger peaks
  bgCx.globalAlpha = 1;
  bgCx.fillStyle = palette.surface;
  bgCx.beginPath();
  bgCx.moveTo(0, seamY);
  bgCx.lineTo(W * 0.05, seamY - 100);
  bgCx.lineTo(W * 0.15, seamY - 60);
  bgCx.lineTo(W * 0.28, seamY - 180);
  bgCx.lineTo(W * 0.42, seamY - 80);
  bgCx.lineTo(W * 0.5, seamY - 220);
  bgCx.lineTo(W * 0.62, seamY - 60);
  bgCx.lineTo(W * 0.74, seamY - 160);
  bgCx.lineTo(W * 0.86, seamY - 40);
  bgCx.lineTo(W * 0.95, seamY - 110);
  bgCx.lineTo(W, seamY);
  bgCx.closePath();
  bgCx.fill();

  // ---- DENSE GROUND decoration ----
  // Big horizontal grass / waves stripe right under the seam
  bgCx.strokeStyle = "rgba(255,255,255,0.4)";
  bgCx.lineWidth = 3;
  bgCx.beginPath();
  for (let x = 0; x <= W; x += 4) {
    const y = seamY + 14 + Math.sin((x / W) * Math.PI * 8) * 6;
    if (x === 0) bgCx.moveTo(x, y);
    else bgCx.lineTo(x, y);
  }
  bgCx.stroke();

  // Grass strokes — denser
  bgCx.strokeStyle = "#ffffff";
  bgCx.lineWidth = 2;
  for (let i = 0; i < 60; i++) {
    bgCx.globalAlpha = 0.2 + Math.random() * 0.3;
    const x = Math.random() * W;
    const y = seamY + 60 + Math.random() * (H - seamY - 220);
    const len = 12 + Math.random() * 28;
    bgCx.beginPath();
    bgCx.moveTo(x, y + len);
    bgCx.lineTo(x - 3 + Math.random() * 6, y);
    bgCx.stroke();
  }
  bgCx.globalAlpha = 1;

  // Scattered tiny brand-colour wildflowers on the ground
  bgCx.fillStyle = palette.brand;
  for (let i = 0; i < 14; i++) {
    bgCx.globalAlpha = 0.7 + Math.random() * 0.3;
    const x = Math.random() * W;
    const y = seamY + 80 + Math.random() * (H - seamY - 240);
    const r = 3 + Math.random() * 5;
    bgCx.beginPath();
    bgCx.arc(x, y, r, 0, Math.PI * 2);
    bgCx.fill();
  }
  bgCx.globalAlpha = 1;
  const bg = Buffer.from(bgCanvas.toBuffer("image/png"));

  const textOverlay = renderText(W, H, (c2d) => {
    // Top brand chip (small label, top-centre — like "GRADUATION SEASON")
    c2d.font = `700 22px ${FONT_ZH}`;
    c2d.fillStyle = palette.textMuted;
    c2d.textAlign = "center";
    c2d.textBaseline = "alphabetic";
    c2d.fillText("· EVENT ·", W / 2, 70);

    // Giant brush headline straddling the seam (slightly above seam so the
    // photo silhouette starts under the descenders)
    const titleStripped = ctx.titleZh.replace(/\s+/g, "");
    const titleSize = titleStripped.length <= 4 ? 220 : titleStripped.length <= 7 ? 168 : 130;
    c2d.font = `900 ${titleSize}px ${FONT_ZH_BRUSH}`;
    c2d.textAlign = "center";
    c2d.textBaseline = "alphabetic";
    // Subtle drop shadow so the title pops over both zones
    c2d.shadowColor = "rgba(0,0,0,0.18)";
    c2d.shadowBlur = 12;
    c2d.shadowOffsetY = 4;
    c2d.fillStyle = palette.text;
    c2d.fillText(ctx.titleZh, W / 2, Math.round(H * 0.32));
    c2d.shadowBlur = 0;
    c2d.shadowOffsetY = 0;

    // Subtitle dashed line — small italic English, magazine-caption style
    c2d.font = `italic 500 24px ${FONT_ZH}`;
    c2d.fillStyle = palette.textMuted;
    c2d.fillText(`— ${ctx.titleEn} —`, W / 2, Math.round(H * 0.32) + 56);

    // Bottom info row on the ground colour — venue + time on left,
    // price on right. White text on the brand-coloured ground.
    c2d.fillStyle = "#ffffff";
    c2d.textAlign = "left";
    c2d.font = `700 22px ${FONT_ZH}`;
    c2d.fillText("WHEN", 60, H - 200);
    c2d.font = `700 38px ${FONT_ZH}`;
    c2d.fillText(ctx.timeZh, 60, H - 158);
    c2d.font = `700 22px ${FONT_ZH}`;
    c2d.fillText("WHERE", 60, H - 110);
    c2d.font = `700 38px ${FONT_ZH}`;
    c2d.fillText(ctx.venue, 60, H - 70);

    // Price right-aligned, big
    c2d.font = `900 78px ${FONT_ZH_BRUSH}`;
    c2d.fillStyle = "#ffffff";
    c2d.textAlign = "right";
    c2d.fillText(ctx.price, W - 60, H - 130);

    // CTA pill top-right (paper background, brand pill is visible).
    drawBrandCta(c2d, {
      x: W - 60,
      y: 70,
      align: "right",
      palette,
      font: FONT_ZH,
      style: "pill",
    });
  });

  return compositeOnBase(bg, [{ input: textOverlay, top: 0, left: 0 }]);
};
