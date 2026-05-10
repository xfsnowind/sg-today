// Layout: festival
// Inspired by Freepik's 12.12 BIG SALE template — saturated single-colour
// background scattered with 8-12 small geometric shapes (triangles,
// rhombuses, waves, stairs, stars, half-circles), a giant dual-coloured
// outlined headline at the centre, a rotating circular stamp at one
// corner, and a thin social-style strip at the bottom.
//
// Best for festivals, sales, marquee marquee-tier events, anything with
// "shout it out" energy. Avoid for "quiet" / cultural / heritage events —
// the dense visual chatter undersells them.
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
  brand: "#FF3B3B",
  text: "#ffffff",
  textMuted: "#ffe8a8",
  paper: "#FFD60A", // accent colour 1 (yellow)
  surface: "#1F4ED8", // accent colour 2 (blue)
};

// Deterministic pseudo-random generator (seeded by string) so the shape
// scatter pattern is the same every render of the same title.
function seededRng(seed: string): () => number {
  let h = 1779033703;
  for (let i = 0; i < seed.length; i++) {
    h = Math.imul(h ^ seed.charCodeAt(i), 3432918353);
    h = (h << 13) | (h >>> 19);
  }
  return () => {
    h = Math.imul(h ^ (h >>> 16), 2246822507);
    h = Math.imul(h ^ (h >>> 13), 3266489909);
    h = (h ^ (h >>> 16)) >>> 0;
    return h / 4294967296;
  };
}

export const layoutFestival: LayoutFn = async (_base: Buffer, ctx: LayoutContext) => {
  const { width: W, height: H } = PLATFORM_DIMENSIONS[ctx.platform];
  const palette = mergePalette(DEFAULT_PALETTE, ctx.palette);

  // ---- Saturated brand-colour background + big tonal blobs underneath
  // so the bg has depth instead of one flat wash ----
  const bgCanvas = createCanvas(W, H);
  const bgCx = bgCanvas.getContext("2d");
  bgCx.fillStyle = palette.brand;
  bgCx.fillRect(0, 0, W, H);
  bgCx.globalAlpha = 0.18;
  bgCx.fillStyle = palette.surface;
  bgCx.beginPath();
  bgCx.arc(W * 0.85, H * 0.18, 320, 0, Math.PI * 2);
  bgCx.fill();
  bgCx.beginPath();
  bgCx.arc(W * 0.1, H * 0.7, 260, 0, Math.PI * 2);
  bgCx.fill();
  bgCx.fillStyle = palette.paper;
  bgCx.beginPath();
  bgCx.arc(W * 0.6, H * 0.85, 200, 0, Math.PI * 2);
  bgCx.fill();
  bgCx.globalAlpha = 1;

  // ---- Edge repeating text strips: "FESTIVAL · FESTIVAL" running vertically
  // on the left + right edges (modelled on the 12.12 / FOTOR DESIGN poster).
  // Closes off the "dead band" along the canvas sides without intruding on
  // the headline.
  bgCx.fillStyle = palette.paper;
  bgCx.font = `900 22px ${FONT_ZH_TRENDY}`;
  bgCx.textBaseline = "middle";
  const edgeText = "FESTIVAL · 活动 · FESTIVAL · 活动 · FESTIVAL · 活动 · ";
  // Left edge (rotated -90)
  bgCx.save();
  bgCx.translate(28, H / 2);
  bgCx.rotate(-Math.PI / 2);
  bgCx.textAlign = "center";
  bgCx.fillText(edgeText, 0, 0);
  bgCx.restore();
  // Right edge (rotated +90)
  bgCx.save();
  bgCx.translate(W - 28, H / 2);
  bgCx.rotate(Math.PI / 2);
  bgCx.textAlign = "center";
  bgCx.fillText(edgeText, 0, 0);
  bgCx.restore();
  bgCx.textBaseline = "alphabetic";

  // ---- Scatter geometric shapes — 70 of them, deterministic per title.
  // Shapes are split across two zones (around the title + below the title)
  // so the canvas stays packed without colliding with the headline. Density
  // matches the Freepik 12.12 reference where the bg reads "wallpapered". ----
  const rng = seededRng(ctx.titleZh + ctx.platform);
  const shapeColours = [palette.paper, palette.surface, "#ffffff", palette.paper, "#ffffff"];
  for (let i = 0; i < 70; i++) {
    // Avoid the central headline band (y 280-460 roughly).
    let y: number;
    let x = rng() * W;
    const zone = rng();
    if (zone < 0.35) {
      // Top zone (around eyebrow + title left/right margins)
      y = 90 + rng() * 240;
      // Bias x to the right so shapes don't pile under "FESTIVAL •" eyebrow
      x = W * 0.55 + rng() * (W * 0.45 - 80);
    } else if (zone < 0.5) {
      // Just below title strapline, narrow horizontal band
      y = 460 + rng() * 80;
    } else {
      // Lower zone — fills the dead middle
      y = 560 + rng() * (H - 760);
    }
    const size = 30 + rng() * 90;
    const colour = shapeColours[Math.floor(rng() * shapeColours.length)];
    const shape = Math.floor(rng() * 6);
    bgCx.fillStyle = colour;
    bgCx.strokeStyle = colour;
    bgCx.lineWidth = 4;
    bgCx.save();
    bgCx.translate(x, y);
    bgCx.rotate((rng() - 0.5) * 0.6);
    if (shape === 0) {
      // triangle
      bgCx.beginPath();
      bgCx.moveTo(0, -size / 2);
      bgCx.lineTo(size / 2, size / 2);
      bgCx.lineTo(-size / 2, size / 2);
      bgCx.closePath();
      bgCx.fill();
    } else if (shape === 1) {
      // rhombus
      bgCx.beginPath();
      bgCx.moveTo(0, -size / 2);
      bgCx.lineTo(size / 2, 0);
      bgCx.lineTo(0, size / 2);
      bgCx.lineTo(-size / 2, 0);
      bgCx.closePath();
      bgCx.fill();
    } else if (shape === 2) {
      // half-circle (semi)
      bgCx.beginPath();
      bgCx.arc(0, 0, size / 2, 0, Math.PI);
      bgCx.closePath();
      bgCx.fill();
    } else if (shape === 3) {
      // wave (sine) outline
      bgCx.beginPath();
      for (let t = -size / 2; t <= size / 2; t += 2) {
        const yy = Math.sin((t / (size / 2)) * Math.PI * 2) * (size / 8);
        if (t === -size / 2) bgCx.moveTo(t, yy);
        else bgCx.lineTo(t, yy);
      }
      bgCx.stroke();
    } else if (shape === 4) {
      // stair step (3 squares)
      const sq = size / 3;
      for (let s = 0; s < 3; s++) {
        bgCx.fillRect(s * sq - size / 2, -s * sq, sq, sq);
      }
    } else {
      // 8-point starburst
      bgCx.beginPath();
      const spikes = 8;
      const outer = size / 2;
      const inner = outer * 0.5;
      for (let j = 0; j < spikes * 2; j++) {
        const r = j % 2 === 0 ? outer : inner;
        const a = (j / (spikes * 2)) * Math.PI * 2 - Math.PI / 2;
        const xx = Math.cos(a) * r;
        const yy = Math.sin(a) * r;
        if (j === 0) bgCx.moveTo(xx, yy);
        else bgCx.lineTo(xx, yy);
      }
      bgCx.closePath();
      bgCx.fill();
    }
    bgCx.restore();
  }
  const bg = Buffer.from(bgCanvas.toBuffer("image/png"));

  // ---- Rotating circular stamp top-right with date / venue ----
  const stampSize = 240;
  const stampCanvas = createCanvas(stampSize + 20, stampSize + 20);
  const sx = stampCanvas.getContext("2d");
  sx.translate((stampSize + 20) / 2, (stampSize + 20) / 2);
  sx.rotate((-12 * Math.PI) / 180);
  // Filled inner disc with the palette.paper colour
  sx.fillStyle = palette.paper;
  sx.beginPath();
  sx.arc(0, 0, stampSize / 2, 0, Math.PI * 2);
  sx.fill();
  // Curved ring text "MARK YOUR DATE · MARK YOUR DATE ·"
  const ringText = "· MARK YOUR DATE · MARK YOUR DATE ";
  sx.fillStyle = palette.text;
  sx.font = `900 18px ${FONT_ZH_TRENDY}`;
  sx.textAlign = "center";
  sx.textBaseline = "middle";
  const ringR = stampSize / 2 - 22;
  for (let i = 0; i < ringText.length; i++) {
    const a = (i / ringText.length) * Math.PI * 2 - Math.PI / 2;
    sx.save();
    sx.translate(Math.cos(a) * ringR, Math.sin(a) * ringR);
    sx.rotate(a + Math.PI / 2);
    sx.fillText(ringText[i], 0, 0);
    sx.restore();
  }
  // Centre block — UP TO + price
  sx.fillStyle = palette.text;
  sx.font = `700 16px ${FONT_ZH_TRENDY}`;
  sx.fillText("PRICE", 0, -38);
  sx.font = `900 50px ${FONT_ZH_TRENDY}`;
  sx.fillText(ctx.price.split(/[-–]/)[0].trim(), 0, 12);
  sx.font = `700 14px ${FONT_ZH_TRENDY}`;
  sx.fillText(ctx.timeZh.length > 12 ? ctx.timeZh.slice(0, 12) : ctx.timeZh, 0, 56);
  const stamp = Buffer.from(stampCanvas.toBuffer("image/png"));

  const textOverlay = renderText(W, H, (c2d) => {
    // Top eyebrow
    c2d.font = `800 26px ${FONT_ZH_TRENDY}`;
    c2d.fillStyle = "#ffffff";
    c2d.textAlign = "left";
    c2d.textBaseline = "alphabetic";
    c2d.fillText("FESTIVAL", 60, 240);
    // Small white dot after FESTIVAL
    c2d.beginPath();
    c2d.arc(60 + c2d.measureText("FESTIVAL").width + 16, 232, 5, 0, Math.PI * 2);
    c2d.fill();

    // Giant double-coloured outlined headline. Render twice: first as a
    // thick palette.paper outline, then as a white fill on top — produces
    // the dual-colour stencil effect from the 12.12 reference.
    const titleStripped = ctx.titleZh.replace(/\s+/g, "");
    const titleSize = titleStripped.length <= 4 ? 200 : titleStripped.length <= 7 ? 152 : 116;
    c2d.font = `900 ${titleSize}px ${FONT_ZH_TRENDY}`;
    c2d.textAlign = "left";
    c2d.textBaseline = "alphabetic";
    // Outline (paper colour, slightly offset)
    c2d.strokeStyle = palette.paper;
    c2d.lineWidth = 8;
    c2d.lineJoin = "round";
    c2d.strokeText(ctx.titleZh, 60, 380);
    // Fill (white)
    c2d.fillStyle = "#ffffff";
    c2d.fillText(ctx.titleZh, 60, 380);

    // Drop-shadow ghost of headline (palette.surface, offset down + right)
    c2d.fillStyle = palette.surface;
    c2d.fillText(ctx.titleZh, 60 + 6, 380 + 6 + Math.round(titleSize * 0.18));
    c2d.fillStyle = "#ffffff";
    c2d.fillText(ctx.titleZh, 60, 380);

    // EN strapline below
    c2d.font = `700 22px ${FONT_ZH_TRENDY}`;
    c2d.fillStyle = palette.paper;
    c2d.fillText(ctx.titleEn.toUpperCase(), 60, 430);

    // Bottom: venue dense
    c2d.fillStyle = "#ffffff";
    c2d.textAlign = "left";
    c2d.font = `700 30px ${FONT_ZH}`;
    c2d.fillText(ctx.venue, 60, H - 130);
    c2d.font = `600 26px ${FONT_ZH}`;
    c2d.fillStyle = "rgba(255,255,255,0.85)";
    c2d.fillText(ctx.timeZh, 60, H - 90);

    // Bottom social strip — palette.surface band with white CTA pill
    c2d.fillStyle = palette.surface;
    c2d.fillRect(0, H - 50, W, 50);
    drawBrandCta(c2d, {
      x: W - 30,
      y: H - 25,
      align: "right",
      palette,
      font: FONT_ZH_TRENDY,
      style: "pill",
      fontSize: 22,
      accent: palette.paper,
      textColour: palette.text,
    });
  });

  return compositeOnBase(bg, [
    { input: stamp, top: 80, left: W - stampSize - 60 },
    { input: textOverlay, top: 0, left: 0 },
  ]);
};
