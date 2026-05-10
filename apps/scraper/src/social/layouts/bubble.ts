// Layout: bubble
// Inspired by the Canva 集市行乐 poster — soft saturated background +
// title rendered as a "sticker bubble" (white fill + thick dark outline +
// drop shadow), playful decorative illustrations scattered around, a
// yellow rounded info card on the right with date/time/venue stacked.
// Pure illustration — no photo.
//
// Best for warm / playful events — markets, family days, outdoor brunch,
// pet meets, casual workshops. Avoid for formal / sober events.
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
import { fitTitle, truncateToWidth, decodeEntities } from "./text-fit.js";

const DEFAULT_PALETTE: LayoutPalette = {
  brand: "#3a8a4a", // dark green title outline
  text: "#1a3a1f",
  textMuted: "#4a6a52",
  paper: "#a8d995", // soft green bg
  surface: "#FFCD3C", // info card yellow
};

// Photo argument is unused — this layout is illustration-driven.
export const layoutBubble: LayoutFn = async (_base: Buffer, ctx: LayoutContext) => {
  const { width: W, height: H } = PLATFORM_DIMENSIONS[ctx.platform];
  const palette = mergePalette(DEFAULT_PALETTE, ctx.palette);

  // ---- Pre-compute title dimensions FIRST so the rest of the layout
  // (LIMITED EVENT ribbon, yellow info card, balloon-bouquet anchor) can
  // be positioned relative to the title block. The bubble layout's
  // identity is "shouty title + supporting decoration" — every other
  // element should yield to whatever room the headline needs, not the
  // other way round. Earlier rev had cardTop / ribbonY / etc. hard-coded
  // at H*0.46 / H*0.5, which forced the title to shrink whenever the
  // event name was long. ----
  const probeCanvas = createCanvas(W, H);
  const probeCtx = probeCanvas.getContext("2d");
  const titleRaw = decodeEntities(ctx.titleZh ?? "");
  const fittedTitle = fitTitle({
    c2d: probeCtx,
    text: titleRaw,
    maxWidth: W - 120,
    font: (s) => `900 ${s}px ${FONT_ZH_TRENDY}`,
    startSize: 138,
    minSize: 88,
    maxLines: 5,
  });
  const titleAnchorY = 280; // first line baseline
  const titleLineH = Math.round(fittedTitle.size * 1.05);
  // Title-block bottom = baseline of last line + descender room (~0.3 of size).
  const titleBlockBottom =
    titleAnchorY +
    (fittedTitle.lines.length - 1) * titleLineH +
    Math.round(fittedTitle.size * 0.32);

  // Yellow info card sits in the lower-right "supporting" zone (was
  // centred at H*0.5 — too close to the title region; lowered to H*0.62
  // so even short titles get visual breathing room and long titles can
  // grow to 5 lines at full font size before the card has to react). It
  // still pushes further down whenever the title block extends past it,
  // with 56px of breathing room.
  const cardW = Math.round(W * 0.34);
  const cardH = 240;
  const cardLeft = W - cardW - 60;
  const cardTopNominal = Math.round(H * 0.62) - cardH / 2;
  const cardTop = Math.max(cardTopNominal, titleBlockBottom + 56);

  // LIMITED EVENT ribbon: sits between title and balloon-bouquet, on the
  // left half (the right side is the info card). Anchored 38px below
  // title-block bottom — never collides with the title even at 4 lines.
  const ribbonY = titleBlockBottom + 38;

  // ---- Soft saturated background + decorative shapes ----
  const bgCanvas = createCanvas(W, H);
  const bgCx = bgCanvas.getContext("2d");
  bgCx.fillStyle = palette.paper;
  bgCx.fillRect(0, 0, W, H);

  // Large soft white blobs scattered to break up the cream background
  bgCx.fillStyle = "#ffffff";
  bgCx.globalAlpha = 0.5;
  for (const [px, py, pr] of [
    [W * 0.18, H * 0.18, 110],
    [W * 0.85, H * 0.32, 90],
    [W * 0.92, H * 0.78, 130],
    [W * 0.12, H * 0.6, 80],
    [W * 0.5, H * 0.42, 130],
    [W * 0.34, H * 0.85, 90],
    [W * 0.05, H * 0.4, 70],
  ]) {
    bgCx.beginPath();
    bgCx.arc(px, py, pr, 0, Math.PI * 2);
    bgCx.fill();
  }
  bgCx.globalAlpha = 1;

  // Brand-coloured organic blobs for colour density
  bgCx.fillStyle = palette.brand;
  bgCx.globalAlpha = 0.18;
  for (const [px, py, pr] of [
    [W * 0.6, H * 0.15, 90],
    [W * 0.04, H * 0.85, 110],
    [W * 0.7, H * 0.7, 80],
  ]) {
    bgCx.beginPath();
    bgCx.arc(px, py, pr, 0, Math.PI * 2);
    bgCx.fill();
  }
  bgCx.globalAlpha = 1;

  // Tiny "doodle" elements in brand and surface colours
  bgCx.strokeStyle = palette.brand;
  bgCx.lineWidth = 3;
  bgCx.lineCap = "round";
  // Sun rays top-right
  bgCx.save();
  bgCx.translate(W - 90, 90);
  bgCx.fillStyle = palette.surface;
  bgCx.beginPath();
  bgCx.arc(0, 0, 36, 0, Math.PI * 2);
  bgCx.fill();
  bgCx.strokeStyle = palette.surface;
  bgCx.lineWidth = 4;
  for (let r = 0; r < 8; r++) {
    const a = (r / 8) * Math.PI * 2;
    bgCx.beginPath();
    bgCx.moveTo(Math.cos(a) * 50, Math.sin(a) * 50);
    bgCx.lineTo(Math.cos(a) * 70, Math.sin(a) * 70);
    bgCx.stroke();
  }
  bgCx.restore();

  // Brand-coloured leaf sprigs (3 of them at scattered positions)
  bgCx.fillStyle = palette.brand;
  for (const [lx, ly, lr] of [
    [80, H - 380, 40],
    [W * 0.82, H * 0.55, 50],
    [W * 0.4, H * 0.18, 36],
  ]) {
    bgCx.save();
    bgCx.translate(lx, ly);
    bgCx.rotate((Math.random() - 0.5) * 1.2);
    bgCx.beginPath();
    bgCx.ellipse(0, 0, lr, lr / 2.3, 0, 0, Math.PI * 2);
    bgCx.fill();
    // stem
    bgCx.strokeStyle = palette.brand;
    bgCx.lineWidth = 3;
    bgCx.beginPath();
    bgCx.moveTo(-lr, 0);
    bgCx.lineTo(lr, 0);
    bgCx.stroke();
    bgCx.restore();
  }

  // Small flower stickers (filled circles with petals) — yellow daisies
  // scattered densely. Hard-coded colour so they stay yellow across all
  // palette presets.
  for (const [fx, fy, fs] of [
    [W * 0.5, 100, 1],
    [W * 0.06, H * 0.3, 0.85],
    [W * 0.5, H - 280, 1.1],
    [W * 0.18, H - 200, 0.95],
    [W * 0.86, H - 380, 0.9],
    [W * 0.42, H - 130, 0.85],
    [W * 0.95, H * 0.55, 0.75],
    [W * 0.28, H * 0.52, 0.7],
    [W * 0.7, H * 0.36, 0.8],
    [W * 0.62, H * 0.55, 0.65],
    [W * 0.04, H * 0.05, 0.7],
    [W * 0.78, H - 60, 0.85],
    [W * 0.58, H * 0.7, 0.8],
  ]) {
    bgCx.fillStyle = "#FFCD3C";
    for (let p = 0; p < 5; p++) {
      const a = (p / 5) * Math.PI * 2;
      bgCx.beginPath();
      bgCx.arc(fx + Math.cos(a) * 18 * fs, fy + Math.sin(a) * 18 * fs, 14 * fs, 0, Math.PI * 2);
      bgCx.fill();
    }
    bgCx.fillStyle = palette.brand;
    bgCx.beginPath();
    bgCx.arc(fx, fy, 12 * fs, 0, Math.PI * 2);
    bgCx.fill();
  }

  // ---- BIG MAIN VISUAL: stylised balloon-bouquet illustration centred
  // across the lower 1/3, occupying the dead space between the title and
  // the bottom info area. Each balloon is a large filled circle with a
  // stem string, modelled on the 春日绿植 / 集市行乐 reference posters
  // where the central illustration carries 50%+ of the visual weight. ----
  const bouquetCenterX = W * 0.35;
  const bouquetCenterY = H * 0.7;
  // Draw thin stems (drawn first so balloons overlap them on top)
  bgCx.strokeStyle = palette.brand;
  bgCx.lineWidth = 3;
  bgCx.lineCap = "round";
  for (let s = 0; s < 5; s++) {
    const a = ((s - 2) / 4) * Math.PI * 0.5;
    bgCx.beginPath();
    bgCx.moveTo(bouquetCenterX, H - 90); // anchored at bottom
    bgCx.bezierCurveTo(
      bouquetCenterX + Math.sin(a) * 30,
      H - 200,
      bouquetCenterX + Math.sin(a) * 80,
      bouquetCenterY + 40,
      bouquetCenterX + Math.sin(a) * 140,
      bouquetCenterY,
    );
    bgCx.stroke();
  }
  // Five balloons in alternating brand + yellow + white colours
  const balloonColours = [palette.brand, "#FFCD3C", "#ffffff", palette.brand, "#FFCD3C"];
  for (let s = 0; s < 5; s++) {
    const a = ((s - 2) / 4) * Math.PI * 0.5;
    const bx = bouquetCenterX + Math.sin(a) * 140;
    const by = bouquetCenterY + Math.cos(a) * -10 - 20;
    const br = 64 + (s === 2 ? 10 : 0);
    bgCx.fillStyle = balloonColours[s];
    bgCx.beginPath();
    bgCx.arc(bx, by, br, 0, Math.PI * 2);
    bgCx.fill();
    // Tiny knot at the bottom of each balloon
    bgCx.fillStyle = palette.brand;
    bgCx.beginPath();
    bgCx.moveTo(bx - 5, by + br);
    bgCx.lineTo(bx + 5, by + br);
    bgCx.lineTo(bx, by + br + 10);
    bgCx.closePath();
    bgCx.fill();
    // White highlight on each balloon for shape volume
    bgCx.fillStyle = "rgba(255,255,255,0.55)";
    bgCx.beginPath();
    bgCx.arc(bx - br * 0.3, by - br * 0.35, br * 0.18, 0, Math.PI * 2);
    bgCx.fill();
  }
  bgCx.globalAlpha = 1;

  // Multiple curved hand-drawn lines trailing across the canvas
  bgCx.strokeStyle = palette.brand;
  bgCx.lineWidth = 4;
  bgCx.lineCap = "round";
  // line 1: cluster → title
  bgCx.beginPath();
  bgCx.moveTo(180, H - 220);
  bgCx.bezierCurveTo(280, H - 320, 220, H - 460, 360, H - 540);
  bgCx.stroke();
  // line 2: top-left squiggle
  bgCx.beginPath();
  bgCx.moveTo(W * 0.75, H * 0.13);
  bgCx.bezierCurveTo(W * 0.82, H * 0.16, W * 0.78, H * 0.22, W * 0.86, H * 0.24);
  bgCx.stroke();
  // line 3: middle dotted curve
  bgCx.lineWidth = 3;
  bgCx.setLineDash([8, 8]);
  bgCx.beginPath();
  bgCx.moveTo(W * 0.95, H * 0.44);
  bgCx.bezierCurveTo(W * 0.7, H * 0.5, W * 0.85, H * 0.6, W * 0.55, H * 0.62);
  bgCx.stroke();
  bgCx.setLineDash([]);
  // dots along line 1
  bgCx.fillStyle = palette.brand;
  for (let t = 0; t < 6; t++) {
    const tt = t / 5;
    const x = 180 + (360 - 180) * tt;
    const y = H - 220 + (H - 540 - (H - 220)) * tt;
    bgCx.beginPath();
    bgCx.arc(x, y, 4, 0, Math.PI * 2);
    bgCx.fill();
  }

  // Hand-drawn star clusters in palette.surface (yellow) for variety
  bgCx.fillStyle = "#FFCD3C";
  for (const [sx, sy, ss] of [
    [W * 0.78, H * 0.15, 16],
    [W * 0.18, H * 0.12, 12],
    [W * 0.62, H * 0.5, 14],
    [W * 0.05, H * 0.7, 18],
    [W * 0.88, H * 0.95, 14],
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

  // Tiny outline circles scattered for visual texture
  bgCx.strokeStyle = palette.brand;
  bgCx.lineWidth = 2;
  for (const [cx, cy, cr] of [
    [W * 0.7, H * 0.28, 14],
    [W * 0.3, H * 0.42, 10],
    [W * 0.9, H * 0.62, 16],
    [W * 0.5, H * 0.95, 12],
    [W * 0.1, H * 0.55, 14],
    [W * 0.4, H * 0.08, 10],
    [W * 0.78, H * 0.42, 12],
    [W * 0.22, H * 0.74, 14],
    [W * 0.5, H * 0.55, 18],
    [W * 0.16, H * 0.22, 12],
  ]) {
    bgCx.beginPath();
    bgCx.arc(cx, cy, cr, 0, Math.PI * 2);
    bgCx.stroke();
  }

  // Yellow ribbon-banner under the title on the left side (between title
  // baseline and balloon-bouquet). Stays clear of the right-side info card.
  // Modelled on the 春日绿植 reference where ribbon banners knit the title
  // to the centrepiece illustration. Y is now derived from titleBlockBottom
  // so multi-line headlines push the ribbon down instead of overlapping it.
  bgCx.save();
  bgCx.translate(W * 0.24, ribbonY);
  bgCx.rotate(-0.06);
  // Ribbon body
  bgCx.fillStyle = "#FFCD3C";
  bgCx.beginPath();
  bgCx.roundRect(-160, -26, 320, 52, 26);
  bgCx.fill();
  bgCx.strokeStyle = palette.brand;
  bgCx.lineWidth = 4;
  bgCx.beginPath();
  bgCx.roundRect(-160, -26, 320, 52, 26);
  bgCx.stroke();
  // Folded-tail triangles (left + right)
  bgCx.fillStyle = "#e6b022";
  bgCx.beginPath();
  bgCx.moveTo(-160, -26);
  bgCx.lineTo(-180, 0);
  bgCx.lineTo(-160, 26);
  bgCx.closePath();
  bgCx.fill();
  bgCx.beginPath();
  bgCx.moveTo(160, -26);
  bgCx.lineTo(180, 0);
  bgCx.lineTo(160, 26);
  bgCx.closePath();
  bgCx.fill();
  // Ribbon text
  bgCx.fillStyle = palette.text;
  bgCx.font = `900 24px ${FONT_ZH_TRENDY}`;
  bgCx.textAlign = "center";
  bgCx.textBaseline = "middle";
  bgCx.fillText("· LIMITED EVENT ·", 0, 0);
  bgCx.textBaseline = "alphabetic";
  bgCx.restore();

  // QR-like sticker block top-right corner (no actual QR — pure decoration)
  // to balance the bouquet at the bottom-left.
  bgCx.save();
  bgCx.translate(W - 130, 230);
  bgCx.rotate(0.12);
  bgCx.fillStyle = "#ffffff";
  bgCx.beginPath();
  bgCx.roundRect(-50, -50, 100, 100, 14);
  bgCx.fill();
  bgCx.strokeStyle = palette.brand;
  bgCx.lineWidth = 4;
  bgCx.beginPath();
  bgCx.roundRect(-50, -50, 100, 100, 14);
  bgCx.stroke();
  // Pixel grid for QR feel
  bgCx.fillStyle = palette.text;
  for (let r = 0; r < 7; r++) {
    for (let q = 0; q < 7; q++) {
      if ((r + q + r * q) % 3 !== 0) continue;
      bgCx.fillRect(-40 + q * 11, -40 + r * 11, 9, 9);
    }
  }
  // Three corner anchors
  bgCx.strokeStyle = palette.text;
  bgCx.lineWidth = 3;
  for (const [ax, ay] of [
    [-40, -40],
    [29, -40],
    [-40, 29],
  ]) {
    bgCx.strokeRect(ax, ay, 11, 11);
  }
  bgCx.restore();

  const bg = Buffer.from(bgCanvas.toBuffer("image/png"));

  // ---- Yellow info card right side (cardLeft / cardTop / cardW / cardH
  // computed up-top so the bg ribbon could position itself relative to
  // the title block). ----
  const cardCanvas = createCanvas(cardW + 20, cardH + 20);
  const ccx = cardCanvas.getContext("2d");
  // Drop shadow
  for (let i = 4; i >= 0; i--) {
    ccx.fillStyle = `rgba(26,58,31,${0.05 + i * 0.015})`;
    ccx.beginPath();
    ccx.roundRect(10 + i, 12 + i, cardW - i, cardH - i, 24);
    ccx.fill();
  }
  // Card always uses a warm yellow regardless of preset — the bubble
  // identity depends on the yellow info card. palette.surface is too
  // variable across presets (dark on lemon/oceanic, etc).
  ccx.fillStyle = "#FFCD3C";
  ccx.beginPath();
  ccx.roundRect(10, 10, cardW, cardH, 24);
  ccx.fill();
  // Brand-colour outline
  ccx.strokeStyle = palette.brand;
  ccx.lineWidth = 4;
  ccx.beginPath();
  ccx.roundRect(10, 10, cardW, cardH, 24);
  ccx.stroke();
  const card = Buffer.from(cardCanvas.toBuffer("image/png"));

  const textOverlay = renderText(W, H, (c2d) => {
    // Top eyebrow word — kept up at y=130 so the title's ascender (top of
    // the first line at ~y=200 for a 100px font) doesn't crash into it.
    // Sits beside the CTA pill at y=70 on the right, no horizontal collide.
    c2d.font = `italic 700 38px ${FONT_ZH_TRENDY}`;
    c2d.fillStyle = palette.brand;
    c2d.textAlign = "left";
    c2d.textBaseline = "alphabetic";
    c2d.fillText("· EVENT 活动 ·", 60, 130);

    // Sticker-bubble title — thick dark stroke + white fill + drop shadow.
    // fittedTitle / titleAnchorY / titleLineH were pre-computed at the
    // top of the layout so the rest of the elements (ribbon, info card)
    // could yield to whatever vertical room the headline needs.
    const titleSize = fittedTitle.size;
    const titleLines = fittedTitle.lines;
    c2d.font = `900 ${titleSize}px ${FONT_ZH_TRENDY}`;
    c2d.textAlign = "left";
    c2d.textBaseline = "alphabetic";
    // Stroke width scales with font so the white fill always pops cleanly
    // (a fixed 14px stroke at 60px font swallows the letterforms).
    const strokeW = Math.max(6, Math.round(titleSize * 0.09));
    for (let i = 0; i < titleLines.length; i++) {
      const y = titleAnchorY + i * titleLineH;
      // Drop shadow
      c2d.fillStyle = "#1a2a1f";
      c2d.fillText(titleLines[i], 60 + 8, y + 8);
      // Dark outline + white fill
      c2d.strokeStyle = "#1a3a24";
      c2d.lineWidth = strokeW;
      c2d.lineJoin = "round";
      c2d.strokeText(titleLines[i], 60, y);
      c2d.fillStyle = "#ffffff";
      c2d.fillText(titleLines[i], 60, y);
    }

    // Yellow info card content
    c2d.fillStyle = palette.text;
    c2d.textAlign = "left";
    c2d.font = `900 36px ${FONT_ZH_TRENDY}`;
    c2d.fillText(ctx.timeZh.split(" ")[0] || ctx.timeZh, cardLeft + 20, cardTop + 60);
    c2d.font = `600 22px ${FONT_ZH}`;
    c2d.fillText(ctx.timeZh.split(" ").slice(1).join(" ") || "", cardLeft + 20, cardTop + 96);
    // Hairline rule
    c2d.fillStyle = palette.brand;
    c2d.fillRect(cardLeft + 20, cardTop + 116, cardW - 40, 2);
    c2d.fillStyle = palette.text;
    c2d.font = `700 22px ${FONT_ZH}`;
    c2d.fillText(truncateToWidth(c2d, ctx.venue, cardW - 40), cardLeft + 20, cardTop + 152);
    c2d.font = `900 36px ${FONT_ZH_TRENDY}`;
    c2d.fillStyle = palette.brand;
    c2d.fillText(ctx.price, cardLeft + 20, cardTop + 200);

    // CTA top-right (above the card, small)
    drawBrandCta(c2d, {
      platform: ctx.platform,
      x: W - 60,
      y: 70,
      align: "right",
      palette,
      font: FONT_ZH_TRENDY,
      style: "pill",
    });
  });

  return compositeOnBase(bg, [
    { input: card, top: cardTop - 10, left: cardLeft - 10 },
    { input: textOverlay, top: 0, left: 0 },
  ]);
};
