/**
 * Generates the 9-slide Instagram launch carousel for SG Today.
 *
 * Story arc — "open SG Today, swipe through your Sunday":
 *   1. Cover    — "Singapore, today." + phone peeking from bottom
 *   2. Home     — afternoon view, 103 events
 *   3. Workshops — hands-on this afternoon
 *   4. Family   — 11 family-friendly picks
 *   5. After Dark — tonight's lineup
 *   6. Weekend  — plot Saturday & Sunday
 *   7. Events   — variety scroll
 *   8. How it works — text-heavy "20+ sources daily"
 *   9. CTA      — link in bio
 *
 * Output: apps/web/public/brand/ig-{1..9}-{name}.jpg
 */

import sharp from "sharp";
import { createCanvas, loadImage, type Image } from "@napi-rs/canvas";
import { mkdir } from "node:fs/promises";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const SHOTS = resolve(__dirname, "../../web/public/brand");
const OUT_DIR = SHOTS;

const ORANGE = "#ff6b35";
const ORANGE_LIGHT = "#ff8f4a";
const ORANGE_DEEP = "#e85a26";
const CREAM = "#fff5ed";
const INK = "#1a1a1a";
const NAVY = "#1a2238";

type Ctx = ReturnType<ReturnType<typeof createCanvas>["getContext"]>;

function drawTLogo(ctx: Ctx, x: number, y: number, size: number, bg: string, fg: string) {
  ctx.fillStyle = bg;
  ctx.beginPath();
  ctx.roundRect(x, y, size, size, size * 0.22);
  ctx.fill();
  const padding = size * 0.16;
  const inner = size - padding * 2;
  const top = y + padding + inner * 0.18;
  ctx.fillStyle = fg;
  ctx.fillRect(x + padding + inner * 0.14, top, inner * 0.72, inner * 0.16);
  ctx.fillRect(x + padding + inner * 0.37, top, inner * 0.26, inner * 0.7);
}

function drawHeader(ctx: Ctx, color = "white") {
  drawTLogo(ctx, 70, 70, 56, color, ORANGE);
  ctx.fillStyle = color;
  ctx.font = `800 30px Helvetica, Arial, sans-serif`;
  ctx.textAlign = "left";
  ctx.textBaseline = "middle";
  ctx.fillText("SG Today", 70 + 56 + 14, 70 + 28);
}

function drawFooterUrl(ctx: Ctx, y = 1000, accent = "white", inkBg = INK) {
  const pillText = "sgtoday.sg";
  ctx.font = `800 32px Helvetica, Arial, sans-serif`;
  const m = ctx.measureText(pillText);
  const pillH = 60;
  const pillW = m.width + pillH;
  const x = (1080 - pillW) / 2;
  ctx.fillStyle = inkBg;
  ctx.beginPath();
  ctx.roundRect(x, y, pillW, pillH, pillH / 2);
  ctx.fill();
  ctx.fillStyle = accent;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(pillText, x + pillW / 2, y + pillH / 2 + 2);
}

interface PhoneOpts {
  screenshot: Image;
  /** Phone center X coordinate */
  cx: number;
  /** Phone center Y coordinate */
  cy: number;
  /** Phone width (height auto = phoneW * 2.05) */
  width: number;
  /** Tilt in degrees (positive = clockwise) */
  tilt: number;
  /** Optional Y offset of the screenshot inside the screen (px, negative = scroll up) */
  scrollOffset?: number;
}

function drawPhoneMockup(ctx: Ctx, opts: PhoneOpts) {
  const phoneW = opts.width;
  const phoneH = opts.width * 2.05;
  const x = opts.cx - phoneW / 2;
  const y = opts.cy - phoneH / 2;
  const cornerR = phoneW * 0.13;
  const padding = phoneW * 0.035;

  ctx.save();
  ctx.translate(opts.cx, opts.cy);
  ctx.rotate((opts.tilt * Math.PI) / 180);
  ctx.translate(-opts.cx, -opts.cy);

  // Drop shadow
  ctx.fillStyle = "rgba(0,0,0,0.20)";
  ctx.beginPath();
  ctx.roundRect(x + 14, y + 22, phoneW, phoneH, cornerR);
  ctx.fill();

  // Phone body
  ctx.fillStyle = "#0a0a0a";
  ctx.beginPath();
  ctx.roundRect(x, y, phoneW, phoneH, cornerR);
  ctx.fill();

  // Screen
  const screenX = x + padding;
  const screenY = y + padding;
  const screenW = phoneW - padding * 2;
  const screenH = phoneH - padding * 2;
  ctx.save();
  ctx.beginPath();
  ctx.roundRect(screenX, screenY, screenW, screenH, cornerR - padding);
  ctx.clip();
  const sw = opts.screenshot.width;
  const sh = opts.screenshot.height;
  const scale = screenW / sw;
  const drawH = sh * scale;
  const offsetY = opts.scrollOffset ?? 0;
  ctx.drawImage(opts.screenshot, screenX, screenY + offsetY, screenW, drawH);
  ctx.restore();

  // Notch
  ctx.fillStyle = "#0a0a0a";
  ctx.beginPath();
  ctx.roundRect(opts.cx - phoneW * 0.14, y + padding * 0.5, phoneW * 0.28, padding * 1.6, padding);
  ctx.fill();

  ctx.restore();
}

interface SlideOpts {
  filename: string;
  screenshot: Image;
  /** Background style — varies per slide for rhythm */
  bg: "diagonal-orange" | "split-warm" | "split-cool" | "deep-orange" | "cream";
  eyebrow: string;
  headline: string;
  sub?: string;
  /** Where the phone sits */
  phonePosition: "center" | "right" | "left";
  /** Phone tilt */
  tilt: number;
  /** Where the headline sits relative to phone */
  textPosition: "top" | "left" | "right";
  scrollOffset?: number;
  textColor?: "white" | "ink";
}

async function writeSlide(opts: SlideOpts) {
  const size = 1080;
  const c = createCanvas(size, size);
  const ctx = c.getContext("2d");

  // Background
  switch (opts.bg) {
    case "diagonal-orange": {
      ctx.fillStyle = ORANGE;
      ctx.fillRect(0, 0, size, size);
      ctx.fillStyle = CREAM;
      ctx.beginPath();
      ctx.moveTo(0, size * 0.62);
      ctx.lineTo(size, size * 0.5);
      ctx.lineTo(size, size);
      ctx.lineTo(0, size);
      ctx.closePath();
      ctx.fill();
      break;
    }
    case "split-warm": {
      const g = ctx.createLinearGradient(0, 0, size, size);
      g.addColorStop(0, ORANGE);
      g.addColorStop(1, ORANGE_LIGHT);
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, size, size);
      // Cream block bottom-right
      ctx.fillStyle = CREAM;
      ctx.beginPath();
      ctx.moveTo(size * 0.4, size);
      ctx.lineTo(size, size * 0.45);
      ctx.lineTo(size, size);
      ctx.closePath();
      ctx.fill();
      break;
    }
    case "split-cool": {
      ctx.fillStyle = NAVY;
      ctx.fillRect(0, 0, size, size);
      ctx.fillStyle = ORANGE;
      ctx.beginPath();
      ctx.moveTo(size * 0.55, 0);
      ctx.lineTo(size, 0);
      ctx.lineTo(size, size);
      ctx.lineTo(size * 0.4, size);
      ctx.closePath();
      ctx.fill();
      break;
    }
    case "deep-orange": {
      const g = ctx.createRadialGradient(size / 2, size / 2, 100, size / 2, size / 2, size * 0.7);
      g.addColorStop(0, ORANGE_DEEP);
      g.addColorStop(1, "#7a2916");
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, size, size);
      break;
    }
    case "cream": {
      ctx.fillStyle = CREAM;
      ctx.fillRect(0, 0, size, size);
      // Subtle dot grid
      ctx.fillStyle = "rgba(255,107,53,0.08)";
      for (let x = 60; x < size; x += 60) {
        for (let y = 60; y < size; y += 60) {
          ctx.beginPath();
          ctx.arc(x, y, 3, 0, Math.PI * 2);
          ctx.fill();
        }
      }
      break;
    }
  }

  // Decorative big circle (subtle)
  ctx.fillStyle = "rgba(255,255,255,0.10)";
  ctx.beginPath();
  ctx.arc(size * 0.95, size * 0.05, 280, 0, Math.PI * 2);
  ctx.fill();

  // Header
  const headerColor = opts.textColor === "ink" ? INK : "white";
  drawHeader(ctx, headerColor);

  // Phone
  const phoneW = 380;
  let phoneX = size / 2;
  if (opts.phonePosition === "right") phoneX = size * 0.7;
  if (opts.phonePosition === "left") phoneX = size * 0.3;
  drawPhoneMockup(ctx, {
    screenshot: opts.screenshot,
    cx: phoneX,
    cy: size / 2 + 40,
    width: phoneW,
    tilt: opts.tilt,
    scrollOffset: opts.scrollOffset,
  });

  // Text overlay
  const textColor = opts.textColor === "ink" ? INK : "white";
  const subColor = textColor === INK ? "rgba(0,0,0,0.7)" : "rgba(255,255,255,0.88)";
  ctx.fillStyle = textColor;

  if (opts.textPosition === "top") {
    // Full-width zone above the phone
    const headlineLines = wrapToLines(
      ctx,
      opts.headline,
      size - 160,
      `900 80px Helvetica, Arial, sans-serif`,
    );
    ctx.textAlign = "left";
    ctx.textBaseline = "top";
    ctx.font = `800 26px Helvetica, Arial, sans-serif`;
    ctx.fillText(opts.eyebrow.toUpperCase(), 80, 180);
    ctx.font = `900 80px Helvetica, Arial, sans-serif`;
    let y = 220;
    for (const line of headlineLines) {
      ctx.fillText(line, 80, y);
      y += 88;
    }
  } else {
    // Phone alongside — text in narrow column (380px)
    const isLeft = opts.textPosition === "left";
    const x = isLeft ? 70 : size - 70;
    ctx.textAlign = isLeft ? "left" : "right";
    ctx.textBaseline = "top";

    const headlineLines = wrapToLines(
      ctx,
      opts.headline,
      380,
      `900 56px Helvetica, Arial, sans-serif`,
    );
    const subLines = opts.sub
      ? wrapToLines(ctx, opts.sub, 380, `500 26px Helvetica, Arial, sans-serif`)
      : [];

    ctx.font = `800 24px Helvetica, Arial, sans-serif`;
    ctx.fillText(opts.eyebrow.toUpperCase(), x, 290);

    ctx.font = `900 56px Helvetica, Arial, sans-serif`;
    let y = 330;
    for (const line of headlineLines) {
      ctx.fillText(line, x, y);
      y += 64;
    }

    if (opts.sub) {
      y += 30;
      ctx.fillStyle = subColor;
      ctx.font = `500 26px Helvetica, Arial, sans-serif`;
      for (const line of subLines) {
        ctx.fillText(line, x, y);
        y += 32;
      }
    }
  }

  // Footer URL pill
  drawFooterUrl(ctx, size - 130, "white", INK);

  await writeJpg(c, opts.filename);
}

/** Wrap text into an array of lines that fit within maxWidth, honouring \n breaks. */
function wrapToLines(ctx: Ctx, text: string, maxWidth: number, font: string): string[] {
  const prevFont = ctx.font;
  ctx.font = font;
  const out: string[] = [];
  for (const block of text.split("\n")) {
    const words = block.split(" ");
    let line = "";
    for (const w of words) {
      const test = line ? `${line} ${w}` : w;
      if (ctx.measureText(test).width > maxWidth && line) {
        out.push(line);
        line = w;
      } else {
        line = test;
      }
    }
    if (line) out.push(line);
  }
  ctx.font = prevFont;
  return out;
}

async function writeJpg(canvas: ReturnType<typeof createCanvas>, filename: string) {
  const out = resolve(OUT_DIR, filename);
  await sharp(canvas.toBuffer("image/png"))
    .flatten({ background: "#ffffff" })
    .jpeg({ quality: 92, mozjpeg: true })
    .toFile(out);
  console.log(`✓ ${filename}`);
}

// ─── Slide 1: Cover ────────────────────────────────────────────────────────
async function slide1Cover(home: Image) {
  const size = 1080;
  const c = createCanvas(size, size);
  const ctx = c.getContext("2d");

  // Diagonal split: orange top, cream bottom
  ctx.fillStyle = ORANGE;
  ctx.fillRect(0, 0, size, size);
  ctx.fillStyle = CREAM;
  ctx.beginPath();
  ctx.moveTo(0, size);
  ctx.lineTo(0, size * 0.78);
  ctx.lineTo(size, size * 0.85);
  ctx.lineTo(size, size);
  ctx.closePath();
  ctx.fill();

  // Decorative big circle
  ctx.fillStyle = "rgba(255,255,255,0.12)";
  ctx.beginPath();
  ctx.arc(size * 0.95, size * 0.05, 320, 0, Math.PI * 2);
  ctx.fill();

  drawHeader(ctx, "white");

  // Big headline
  ctx.fillStyle = "white";
  ctx.textAlign = "left";
  ctx.textBaseline = "top";
  ctx.font = `900 138px Helvetica, Arial, sans-serif`;
  ctx.fillText("Singapore,", 80, 240);
  ctx.font = `italic 900 138px Georgia, "Times New Roman", serif`;
  ctx.fillText("today.", 80, 380);
  ctx.font = `500 32px Helvetica, Arial, sans-serif`;
  ctx.fillStyle = "rgba(255,255,255,0.92)";
  ctx.fillText("A daily field guide to events,", 80, 540);
  ctx.fillText("from morning to after dark.", 80, 580);

  // Phone peeking from bottom-right
  drawPhoneMockup(ctx, {
    screenshot: home,
    cx: size * 0.72,
    cy: size * 1.05,
    width: 460,
    tilt: -8,
  });

  // Swipe hint
  ctx.fillStyle = "white";
  ctx.font = `700 24px Helvetica, Arial, sans-serif`;
  ctx.textAlign = "left";
  ctx.fillText("→ swipe", 80, 980);

  await writeJpg(c, "ig-1-cover.jpg");
}

// ─── Slide 9: CTA ──────────────────────────────────────────────────────────
async function slide9Cta(home: Image) {
  const size = 1080;
  const c = createCanvas(size, size);
  const ctx = c.getContext("2d");

  const g = ctx.createLinearGradient(0, 0, 0, size);
  g.addColorStop(0, ORANGE_DEEP);
  g.addColorStop(1, ORANGE);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);

  // Decorative
  ctx.fillStyle = "rgba(255,255,255,0.12)";
  ctx.beginPath();
  ctx.arc(size * 0.05, size * 0.05, 280, 0, Math.PI * 2);
  ctx.fill();

  drawHeader(ctx, "white");

  // Phone tilted left, partial off-screen on the right
  drawPhoneMockup(ctx, {
    screenshot: home,
    cx: size * 0.95,
    cy: size * 0.5,
    width: 380,
    tilt: 12,
  });

  // Big CTA text on left
  ctx.fillStyle = "white";
  ctx.textAlign = "left";
  ctx.textBaseline = "top";
  ctx.font = `800 28px Helvetica, Arial, sans-serif`;
  ctx.fillText("OPEN IT TODAY", 80, 280);
  ctx.font = `900 130px Helvetica, Arial, sans-serif`;
  ctx.fillText("Tap.", 80, 330);
  ctx.fillText("Swipe.", 80, 470);
  ctx.font = `italic 900 130px Georgia, "Times New Roman", serif`;
  ctx.fillText("Go.", 80, 610);

  // Big URL pill
  const pillText = "sgtoday.sg";
  ctx.font = `900 50px Helvetica, Arial, sans-serif`;
  const m = ctx.measureText(pillText);
  const pillH = 88;
  const pillW = m.width + pillH;
  const px = 80;
  const py = 850;
  ctx.fillStyle = "white";
  ctx.beginPath();
  ctx.roundRect(px, py, pillW, pillH, pillH / 2);
  ctx.fill();
  ctx.fillStyle = ORANGE_DEEP;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(pillText, px + pillW / 2, py + pillH / 2 + 2);

  ctx.fillStyle = "rgba(255,255,255,0.85)";
  ctx.font = `600 26px Helvetica, Arial, sans-serif`;
  ctx.textAlign = "left";
  ctx.fillText("link in bio ↑", 80, 960);

  await writeJpg(c, "ig-9-cta.jpg");
}

async function main() {
  await mkdir(OUT_DIR, { recursive: true });

  const home = await loadImage(resolve(SHOTS, "screenshot-home.png"));
  const events = await loadImage(resolve(SHOTS, "screenshot-events.png"));
  const workshops = await loadImage(resolve(SHOTS, "screenshot-workshops.png"));
  const family = await loadImage(resolve(SHOTS, "screenshot-family.png"));
  const afterdark = await loadImage(resolve(SHOTS, "screenshot-afterdark.png"));
  const weekend = await loadImage(resolve(SHOTS, "screenshot-weekend.png"));

  await slide1Cover(home);

  await writeSlide({
    filename: "ig-2-home.jpg",
    screenshot: home,
    bg: "split-warm",
    eyebrow: "What's on today",
    headline: "103 things to do.",
    sub: "Concerts, classes, exhibitions, family days.",
    phonePosition: "right",
    tilt: -5,
    textPosition: "left",
  });

  await writeSlide({
    filename: "ig-3-workshops.jpg",
    screenshot: workshops,
    bg: "diagonal-orange",
    eyebrow: "This afternoon",
    headline: "Hands-on,\neverywhere.",
    sub: "29 workshops & classes scheduled today.",
    phonePosition: "left",
    tilt: 6,
    textPosition: "right",
  });

  await writeSlide({
    filename: "ig-4-family.jpg",
    screenshot: family,
    bg: "split-warm",
    eyebrow: "With the kids",
    headline: "Family-friendly picks.",
    sub: "Filter by family — done in two taps.",
    phonePosition: "right",
    tilt: -4,
    textPosition: "left",
  });

  await writeSlide({
    filename: "ig-5-afterdark.jpg",
    screenshot: afterdark,
    bg: "deep-orange",
    eyebrow: "After dark",
    headline: "Tonight's lineup.",
    sub: "11 gigs, talks and shows after 7pm.",
    phonePosition: "left",
    tilt: 5,
    textPosition: "right",
    textColor: "white",
  });

  await writeSlide({
    filename: "ig-6-weekend.jpg",
    screenshot: weekend,
    bg: "split-cool",
    eyebrow: "Plan ahead",
    headline: "Weekend, sorted.",
    sub: "76 events Saturday + Sunday.",
    phonePosition: "right",
    tilt: -3,
    textPosition: "left",
    textColor: "white",
  });

  await writeSlide({
    filename: "ig-7-events.jpg",
    screenshot: events,
    bg: "diagonal-orange",
    eyebrow: "Or just scroll",
    headline: "One feed.\nWhole city.",
    sub: "Library workshops, gallery talks, sport meet-ups.",
    phonePosition: "left",
    tilt: 6,
    textPosition: "right",
  });

  await writeSlide({
    filename: "ig-8-howitworks.jpg",
    screenshot: home,
    bg: "cream",
    eyebrow: "How",
    headline: "20+ sources.\nDaily refresh.",
    sub: "Eventbrite, SISTIC, NLB, OnePA, Esplanade, Sentosa, Gardens by the Bay & more — auto-aggregated.",
    phonePosition: "right",
    tilt: -6,
    textPosition: "left",
    textColor: "ink",
  });

  await slide9Cta(home);

  console.log(`\nCarousel written to ${OUT_DIR}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
