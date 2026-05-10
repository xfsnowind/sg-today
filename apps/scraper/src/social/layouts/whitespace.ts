// Layout: whitespace
// Full-bleed event image + text placed in the natural negative space of the
// photo (top region). Drop shadow makes type readable across busy areas.
//
// Caveat: relies on the photo having a relatively clean top third. Reliable
// for greenhouse / sky / wall settings; risky for crowded or dark-top photos.
// Use when the source image cooperates.
import { createCanvas } from "@napi-rs/canvas";
import { compositeOnBase, renderText } from "../image.js";
import { PLATFORM_DIMENSIONS } from "../types.js";
import {
  FONT_ZH_ROUND,
  type LayoutContext,
  type LayoutFn,
  type LayoutPalette,
  mergePalette,
} from "./types.js";
import { fitImage } from "./fit-image.js";
import { drawBrandCta } from "./cta.js";

const DEFAULT_PALETTE: LayoutPalette = {
  brand: "#FF6B35",
  text: "#1a1a1a",
  textMuted: "#3a3a3a",
  paper: "rgba(255,255,255,0.55)",
  surface: "rgba(255,255,255,0.55)",
};

export const layoutWhitespace: LayoutFn = async (base, ctx: LayoutContext) => {
  const { width: W, height: H } = PLATFORM_DIMENSIONS[ctx.platform];
  const palette = mergePalette(DEFAULT_PALETTE, ctx.palette);

  const filled = await fitImage(base, W, H, palette, { letterboxStyle: "blur" });

  // Soft top vignette + scattered ornaments. The reference Canva 毕业快乐
  // poster also leans on whitespace but fills it with brush strokes, dotted
  // lines, scattered birds. Without ornaments our slide reads "naked", so we
  // sprinkle small brand-coloured dots/sparkles + a corner doodle.
  const vignette = await new Promise<Buffer>((resolve) => {
    const c = createCanvas(W, H);
    const ctxC = c.getContext("2d");
    const g = ctxC.createLinearGradient(0, 0, 0, H * 0.35);
    g.addColorStop(0, palette.surface);
    g.addColorStop(1, "rgba(255,255,255,0)");
    ctxC.fillStyle = g;
    ctxC.fillRect(0, 0, W, H);

    // Brand-colour mini-stars scattered in the top region (around the title).
    const brand = palette.brand;
    ctxC.fillStyle = brand;
    for (const [sx, sy, ss] of [
      [W - 80, 90, 14],
      [W - 130, 180, 10],
      [60, 240, 10],
      [W * 0.55, 110, 8],
      [W - 80, 320, 12],
      [W * 0.36, 260, 8],
    ]) {
      ctxC.beginPath();
      ctxC.moveTo(sx, sy - ss);
      ctxC.lineTo(sx + ss * 0.32, sy - ss * 0.32);
      ctxC.lineTo(sx + ss, sy);
      ctxC.lineTo(sx + ss * 0.32, sy + ss * 0.32);
      ctxC.lineTo(sx, sy + ss);
      ctxC.lineTo(sx - ss * 0.32, sy + ss * 0.32);
      ctxC.lineTo(sx - ss, sy);
      ctxC.lineTo(sx - ss * 0.32, sy - ss * 0.32);
      ctxC.closePath();
      ctxC.fill();
    }

    // Dotted hairline under title region as a soft divider
    ctxC.fillStyle = "rgba(0,0,0,0.25)";
    for (let i = 0; i < 36; i++) {
      ctxC.beginPath();
      ctxC.arc(60 + i * 18, 220, 1.6, 0, Math.PI * 2);
      ctxC.fill();
    }

    // Bottom corner sparkle clusters
    ctxC.strokeStyle = brand;
    ctxC.lineWidth = 3;
    ctxC.lineCap = "round";
    for (const [px, py, ps] of [
      [W - 40, H - 200, 10],
      [42, H - 200, 10],
      [W - 70, H - 260, 8],
    ]) {
      ctxC.beginPath();
      ctxC.moveTo(px - ps, py);
      ctxC.lineTo(px + ps, py);
      ctxC.moveTo(px, py - ps);
      ctxC.lineTo(px, py + ps);
      ctxC.stroke();
    }

    // Botanical sprig — three small ellipse leaves on a stem in the upper-right
    ctxC.save();
    ctxC.translate(W - 90, 380);
    ctxC.rotate(-0.4);
    ctxC.strokeStyle = "rgba(0,0,0,0.4)";
    ctxC.lineWidth = 2;
    ctxC.beginPath();
    ctxC.moveTo(0, -50);
    ctxC.lineTo(0, 50);
    ctxC.stroke();
    ctxC.fillStyle = "rgba(0,0,0,0.4)";
    for (const [lx, ly, la] of [
      [-18, -20, -0.6],
      [18, 0, 0.6],
      [-15, 25, -0.5],
    ]) {
      ctxC.save();
      ctxC.translate(lx, ly);
      ctxC.rotate(la);
      ctxC.beginPath();
      ctxC.ellipse(0, 0, 22, 9, 0, 0, Math.PI * 2);
      ctxC.fill();
      ctxC.restore();
    }
    ctxC.restore();

    resolve(Buffer.from(c.toBuffer("image/png")));
  });

  const textOverlay = renderText(W, H, (c2d) => {
    // Title — dark with soft drop shadow on bright top
    c2d.shadowColor = "rgba(0,0,0,0.35)";
    c2d.shadowBlur = 18;
    c2d.shadowOffsetY = 2;

    c2d.font = `800 68px ${FONT_ZH_ROUND}`;
    c2d.fillStyle = palette.text;
    c2d.textAlign = "left";
    c2d.fillText(ctx.titleZh, 60, 140);

    c2d.font = `400 26px ${FONT_ZH_ROUND}`;
    c2d.fillStyle = palette.textMuted;
    c2d.fillText(ctx.titleEn, 60, 180);

    c2d.shadowBlur = 0;

    // Bottom row — bumped from 28→34px for legibility.
    c2d.shadowColor = "rgba(0,0,0,0.6)";
    c2d.shadowBlur = 14;
    c2d.fillStyle = "#ffffff";
    c2d.font = `600 34px ${FONT_ZH_ROUND}`;
    c2d.textAlign = "left";
    c2d.fillText(ctx.venue, 60, H - 144);
    c2d.fillText(ctx.timeZh, 60, H - 96);

    c2d.font = `800 48px ${FONT_ZH_ROUND}`;
    c2d.fillStyle = palette.brand;
    c2d.textAlign = "right";
    c2d.fillText(ctx.price, W - 60, H - 96);

    // CTA pill bottom-left.
    drawBrandCta(c2d, {
      platform: ctx.platform,
      x: 60,
      y: H - 60,
      align: "left",
      palette,
      font: FONT_ZH_ROUND,
      style: "pill",
    });
  });

  return compositeOnBase(filled, [
    { input: vignette, top: 0, left: 0 },
    { input: textOverlay, top: 0, left: 0 },
  ]);
};
