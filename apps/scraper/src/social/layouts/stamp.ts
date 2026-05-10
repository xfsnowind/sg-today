// Layout: stamp
// Photo as background; on top sits a circular passport-style stamp graphic
// (rotated, distressed-edge feel) carrying date + venue. Headline runs
// outside the stamp in the photo's negative space.
//
// Best for travel / outdoor / "destination" events (Sentosa, Gardens by the
// Bay, parks, sailing) where the visual metaphor of "I went there, here's
// the stamp" reads naturally.
import sharp from "sharp";
import { createCanvas } from "@napi-rs/canvas";
import { compositeOnBase, renderText } from "../image.js";
import { fitImage } from "./fit-image.js";
import { drawBrandCta } from "./cta.js";
import { fitTitle, decodeEntities } from "./text-fit.js";
import { PLATFORM_DIMENSIONS } from "../types.js";
import {
  FONT_ZH_DISPLAY,
  type LayoutContext,
  type LayoutFn,
  type LayoutPalette,
  mergePalette,
} from "./types.js";

const DEFAULT_PALETTE: LayoutPalette = {
  brand: "#9c2a2a",
  text: "#ffffff",
  textMuted: "rgba(255,255,255,0.78)",
  paper: "#f4ede0",
  surface: "rgba(0,0,0,0.55)",
};

export const layoutStamp: LayoutFn = async (base, ctx: LayoutContext) => {
  const { width: W, height: H } = PLATFORM_DIMENSIONS[ctx.platform];
  const palette = mergePalette(DEFAULT_PALETTE, ctx.palette);

  // Auto fit + blur letterbox: don't crop wide landscape sources. The top
  // masthead + the rotated stamp + headline frame the image so the upper
  // blur band reads as a "passport page" rather than empty letterbox.
  const fitted = await fitImage(base, W, H, palette, { letterboxStyle: "blur" });
  const photo = await sharp(fitted).modulate({ brightness: 0.78, saturation: 0.95 }).toBuffer();

  // Stamp graphic on its own canvas (so we can rotate it)
  const stampSize = 480;
  const stampCanvas = createCanvas(stampSize + 60, stampSize + 60);
  const sx = stampCanvas.getContext("2d");
  sx.translate((stampSize + 60) / 2, (stampSize + 60) / 2);
  sx.rotate(-12 * (Math.PI / 180));

  const r = stampSize / 2;
  // Outer ring
  sx.strokeStyle = palette.brand;
  sx.lineWidth = 8;
  sx.beginPath();
  sx.arc(0, 0, r, 0, Math.PI * 2);
  sx.stroke();
  // Inner ring
  sx.lineWidth = 3;
  sx.beginPath();
  sx.arc(0, 0, r - 22, 0, Math.PI * 2);
  sx.stroke();

  // Distress: random short tangential strokes wiped along the rings
  sx.globalAlpha = 0.5;
  for (let i = 0; i < 80; i++) {
    const ang = Math.random() * Math.PI * 2;
    const radius = r - 4 - Math.random() * 24;
    const x = Math.cos(ang) * radius;
    const y = Math.sin(ang) * radius;
    sx.fillStyle = palette.brand;
    sx.beginPath();
    sx.arc(x, y, 1.5 + Math.random() * 2, 0, Math.PI * 2);
    sx.fill();
  }
  sx.globalAlpha = 1;

  // Top arc — purely decorative star pattern (no wordmark text per the
  // "no SG TODAY copy" rule). The inner two rings + the distress flecks
  // + the centre VISITED block already read as a passport stamp without
  // any external label.
  sx.fillStyle = palette.brand;
  sx.font = `900 28px ${FONT_ZH_DISPLAY}`;
  sx.textAlign = "center";
  sx.textBaseline = "middle";
  const topArcRadius = r - 38;
  const topAngles = [-150, -120, -90, -60, -30].map((d) => (d * Math.PI) / 180);
  for (const a of topAngles) {
    const cx = Math.cos(a) * topArcRadius;
    const cy = Math.sin(a) * topArcRadius;
    sx.save();
    sx.translate(cx, cy);
    sx.rotate(a + Math.PI / 2);
    sx.fillText("★", 0, 0);
    sx.restore();
  }

  // Centre block — VISITED + date
  sx.font = `900 44px ${FONT_ZH_DISPLAY}`;
  sx.textAlign = "center";
  sx.textBaseline = "middle";
  sx.fillText("VISITED", 0, -28);
  sx.font = `700 28px ${FONT_ZH_DISPLAY}`;
  sx.fillText(ctx.timeZh, 0, 30);

  // A short rule between
  sx.strokeStyle = palette.brand;
  sx.lineWidth = 2;
  sx.beginPath();
  sx.moveTo(-100, 0);
  sx.lineTo(100, 0);
  sx.stroke();

  // Bottom arc — small star markers
  sx.font = `900 22px ${FONT_ZH_DISPLAY}`;
  sx.fillStyle = palette.brand;
  for (const a of [(110 * Math.PI) / 180, (90 * Math.PI) / 180, (70 * Math.PI) / 180]) {
    const sxx = Math.cos(a) * (r - 38);
    const syy = Math.sin(a) * (r - 38);
    sx.save();
    sx.translate(sxx, syy);
    sx.fillText("★", 0, 0);
    sx.restore();
  }

  const stamp = Buffer.from(stampCanvas.toBuffer("image/png"));

  // ---- Second small "DESTINATION" stamp on the mid-left, a dotted route
  // line connecting it to the big VISITED stamp bottom-right, and an
  // airplane glyph along the route. Borrowed from travel-poster references —
  // the route + paired stamps fill the otherwise-dead mid-band.
  const miniStampSize = 180;
  const miniCanvas = createCanvas(miniStampSize + 40, miniStampSize + 40);
  const mx = miniCanvas.getContext("2d");
  mx.translate((miniStampSize + 40) / 2, (miniStampSize + 40) / 2);
  mx.rotate((8 * Math.PI) / 180);
  const mr = miniStampSize / 2;
  mx.strokeStyle = palette.brand;
  mx.lineWidth = 6;
  mx.beginPath();
  mx.arc(0, 0, mr, 0, Math.PI * 2);
  mx.stroke();
  mx.lineWidth = 2;
  mx.beginPath();
  mx.arc(0, 0, mr - 14, 0, Math.PI * 2);
  mx.stroke();
  mx.globalAlpha = 0.5;
  for (let i = 0; i < 40; i++) {
    const ang = Math.random() * Math.PI * 2;
    const radius = mr - 4 - Math.random() * 16;
    mx.fillStyle = palette.brand;
    mx.beginPath();
    mx.arc(
      Math.cos(ang) * radius,
      Math.sin(ang) * radius,
      1.2 + Math.random() * 1.6,
      0,
      Math.PI * 2,
    );
    mx.fill();
  }
  mx.globalAlpha = 1;
  mx.fillStyle = palette.brand;
  mx.font = `900 22px ${FONT_ZH_DISPLAY}`;
  mx.textAlign = "center";
  mx.textBaseline = "middle";
  mx.fillText("✈", 0, -32);
  mx.font = `900 30px ${FONT_ZH_DISPLAY}`;
  mx.fillText("SG", 0, 6);
  mx.font = `700 14px ${FONT_ZH_DISPLAY}`;
  mx.fillText("DESTINATION", 0, 38);
  const miniStamp = Buffer.from(miniCanvas.toBuffer("image/png"));

  // Dotted route line + airplane on its own canvas (no rotation, drawn in
  // canvas pixel space).
  const routeCanvas = createCanvas(W, H);
  const rcx = routeCanvas.getContext("2d");
  rcx.strokeStyle = "rgba(255,255,255,0.65)";
  rcx.lineWidth = 4;
  rcx.setLineDash([10, 12]);
  rcx.beginPath();
  rcx.moveTo(180, H * 0.42);
  rcx.bezierCurveTo(W * 0.4, H * 0.3, W * 0.55, H * 0.55, W - stampSize - 60, H - stampSize - 60);
  rcx.stroke();
  rcx.setLineDash([]);
  // Tiny circle waypoint markers
  rcx.fillStyle = "#ffffff";
  for (const [tx, ty] of [
    [W * 0.34, H * 0.36],
    [W * 0.5, H * 0.5],
    [W * 0.62, H * 0.65],
  ]) {
    rcx.beginPath();
    rcx.arc(tx, ty, 5, 0, Math.PI * 2);
    rcx.fill();
  }
  // Airplane mid-route
  rcx.save();
  rcx.translate(W * 0.42, H * 0.4);
  rcx.rotate(0.4);
  rcx.fillStyle = "#ffffff";
  rcx.font = `900 36px ${FONT_ZH_DISPLAY}`;
  rcx.textAlign = "center";
  rcx.textBaseline = "middle";
  rcx.fillText("✈", 0, 0);
  rcx.restore();
  const route = Buffer.from(routeCanvas.toBuffer("image/png"));

  // Headline / price in the negative space (top-left)
  const textOverlay = renderText(W, H, (c2d) => {
    // CTA chip at top-right (no masthead text — passport-stamp design
    // works without the "SG TODAY · STAMPED" header).
    drawBrandCta(c2d, {
      platform: ctx.platform,
      x: W - 60,
      y: 64,
      align: "right",
      palette,
      font: FONT_ZH_DISPLAY,
      style: "pill",
    });

    // Big headline upper-left, white with strong drop shadow over photo.
    // Always white: photographic bases vary too much to safely use palette.text
    // (e.g. dark text on a leafy / sunset photo disappears). fitTitle wraps
    // long Latin titles + shrinks; the prior fixed 78px overflowed for
    // titles like "Build Momentum Stay Active - Bukit Timah".
    c2d.shadowColor = "rgba(0,0,0,0.78)";
    c2d.shadowBlur = 20;
    const titleRaw = decodeEntities(ctx.titleZh);
    const fitted = fitTitle({
      c2d,
      text: titleRaw,
      maxWidth: W - 120,
      font: (s) => `900 ${s}px ${FONT_ZH_DISPLAY}`,
      startSize: 78,
      minSize: 40,
      maxLines: 2,
    });
    c2d.font = `900 ${fitted.size}px ${FONT_ZH_DISPLAY}`;
    c2d.fillStyle = "#ffffff";
    c2d.textAlign = "left";
    const stampLineH = fitted.size + 6;
    for (let i = 0; i < fitted.lines.length; i++) {
      c2d.fillText(fitted.lines[i], 60, 220 + i * stampLineH);
    }
    const stampTitleBottom = 220 + fitted.lines.length * stampLineH;

    c2d.font = `400 24px ${FONT_ZH_DISPLAY}`;
    c2d.fillStyle = "rgba(255,255,255,0.85)";
    if (ctx.titleEn && ctx.titleEn.trim() !== titleRaw.trim()) {
      c2d.fillText(ctx.titleEn, 60, stampTitleBottom + 4);
    }

    c2d.shadowBlur = 0;

    // Venue — bumped from 28→34px.
    c2d.shadowColor = "rgba(0,0,0,0.7)";
    c2d.shadowBlur = 16;
    c2d.font = `700 34px ${FONT_ZH_DISPLAY}`;
    c2d.fillStyle = "#ffffff";
    c2d.textAlign = "left";
    c2d.fillText(ctx.venue, 60, H - 140);

    // Price bottom-left, big, drop shadow over photo
    c2d.font = `900 60px ${FONT_ZH_DISPLAY}`;
    c2d.fillStyle = palette.brand;
    c2d.fillText(ctx.price, 60, H - 80);
    c2d.shadowBlur = 0;
  });

  return compositeOnBase(photo, [
    { input: route, top: 0, left: 0 },
    { input: miniStamp, top: Math.round(H * 0.36), left: 60 },
    {
      input: stamp,
      top: H - stampSize - 100,
      left: W - stampSize - 60,
    },
    { input: textOverlay, top: 0, left: 0 },
  ]);
};
