/**
 * FINAL 7-slide Instagram launch carousel for SG Today.
 *
 * Story arc — "Stuck on the couch? Open one tab. Done.":
 *   1. Hook       — O Before/After (bored couch photo + chaos vs SG Today)
 *   2. Drama      — M Newspaper headline ("103 events for one Sunday")
 *   3. Density    — I Stat tiles (6 SG-photo category blocks)
 *   4. Proof 1    — B Phone (real home screenshot)
 *   5. Spotlight  — K Featured event (Merlion night photo on event card)
 *   6. Proof 2    — B Phone (After Dark / Weekend filter screenshot)
 *   7. CTA        — Tap. Swipe. Go. (phone bleeds off right)
 *
 * Output: apps/web/public/brand/ig-{1..7}-{name}.jpg
 */

import sharp from "sharp";
import { createCanvas, loadImage, type Image } from "@napi-rs/canvas";
import { mkdir, readFile } from "node:fs/promises";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

async function loadLocalImage(path: string): Promise<Image> {
  return loadImage(await readFile(path));
}

const __dirname = dirname(fileURLToPath(import.meta.url));
const PUBLIC = resolve(__dirname, "../../web/public/brand");
// Brand assets are organised by purpose under public/brand/ (see the
// brand re-org commit). Carousel slides land under public/brand/instagram/.
const OUT_DIR = resolve(PUBLIC, "instagram");
const PHOTOS = resolve(PUBLIC, "photos");
const SCREENSHOTS = resolve(PUBLIC, "screenshots");

// Instagram feed: 1080×1350 portrait (4:5) — recommended aspect ratio
const CANVAS_W = 1080;
const CANVAS_H = 1350;

const ORANGE = "#ff6b35";
const ORANGE_DEEP = "#e85a26";
const CREAM = "#fff5ed";
const INK = "#1a1a1a";
const NAVY = "#1a2238";
const TEAL = "#06d6a0";
const GOLD = "#ffd166";
const PINK = "#ef476f";
const SKY = "#118ab2";

type Ctx = ReturnType<ReturnType<typeof createCanvas>["getContext"]>;

// ─── Shared helpers ────────────────────────────────────────────────────────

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

function drawHeader(ctx: Ctx, color = "white", logoBg = "white", logoFg = ORANGE) {
  drawTLogo(ctx, 70, 70, 56, logoBg, logoFg);
  ctx.fillStyle = color;
  ctx.font = `800 30px Helvetica, Arial, sans-serif`;
  ctx.textAlign = "left";
  ctx.textBaseline = "middle";
  ctx.fillText("SG Today", 70 + 56 + 14, 70 + 28);
}

function drawCover(ctx: Ctx, img: Image, x: number, y: number, w: number, h: number) {
  const imgRatio = img.width / img.height;
  const dstRatio = w / h;
  let sx = 0,
    sy = 0,
    sw = img.width,
    sh = img.height;
  if (imgRatio > dstRatio) {
    sw = img.height * dstRatio;
    sx = (img.width - sw) / 2;
  } else {
    sh = img.width / dstRatio;
    sy = (img.height - sh) / 2;
  }
  ctx.drawImage(img, sx, sy, sw, sh, x, y, w, h);
}

async function writeJpg(c: ReturnType<typeof createCanvas>, filename: string) {
  const out = resolve(OUT_DIR, filename);
  await sharp(c.toBuffer("image/png"))
    .flatten({ background: "#ffffff" })
    .jpeg({ quality: 92, mozjpeg: true })
    .toFile(out);
  console.log(`✓ ${filename}`);
}

interface PhoneOpts {
  screenshot: Image;
  cx: number;
  cy: number;
  width: number;
  tilt: number;
  /** 0..1 fraction of the screenshot's top to skip — used to crop out the date
   * line ("What's on today (Sun, 26 Apr)") so the carousel image stays
   * evergreen. Defaults to 0 (show from the top). */
  cropTopFraction?: number;
  /** 0..1 fraction of the screenshot's bottom to skip — used to crop out
   * occurrence rows that bake in concrete dates ("Sun, 26 Apr · 11:00 am"). */
  cropBottomFraction?: number;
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

  ctx.fillStyle = "rgba(0,0,0,0.20)";
  ctx.beginPath();
  ctx.roundRect(x + 14, y + 22, phoneW, phoneH, cornerR);
  ctx.fill();

  ctx.fillStyle = "#0a0a0a";
  ctx.beginPath();
  ctx.roundRect(x, y, phoneW, phoneH, cornerR);
  ctx.fill();

  const screenX = x + padding;
  const screenY = y + padding;
  const screenW = phoneW - padding * 2;
  ctx.save();
  ctx.beginPath();
  ctx.roundRect(screenX, screenY, screenW, phoneH - padding * 2, cornerR - padding);
  ctx.clip();
  const sw = opts.screenshot.width;
  const sh = opts.screenshot.height;
  const scale = screenW / sw;
  const cropTop = Math.max(0, Math.min(0.5, opts.cropTopFraction ?? 0));
  const cropBottom = Math.max(0, Math.min(0.5, opts.cropBottomFraction ?? 0));
  const srcY = sh * cropTop;
  const srcH = sh * (1 - cropTop - cropBottom);
  const drawH = srcH * scale;
  ctx.drawImage(opts.screenshot, 0, srcY, sw, srcH, screenX, screenY, screenW, drawH);
  ctx.restore();

  ctx.fillStyle = "#0a0a0a";
  ctx.beginPath();
  ctx.roundRect(opts.cx - phoneW * 0.14, y + padding * 0.5, phoneW * 0.28, padding * 1.6, padding);
  ctx.fill();

  ctx.restore();
}

// ─── Slide 1: Hook (O Before/After) ────────────────────────────────────────

async function slide1Hook(bored: Image) {
  const size = CANVAS_W;
  const H = CANVAS_H;
  const c = createCanvas(size, H);
  const ctx = c.getContext("2d");

  // LEFT — bored photo
  ctx.save();
  ctx.beginPath();
  ctx.rect(0, 0, size / 2, H);
  ctx.clip();
  drawCover(ctx, bored, 0, 0, size / 2, H);
  const leftGrad = ctx.createLinearGradient(0, 0, 0, H);
  leftGrad.addColorStop(0, "rgba(243, 234, 216, 0.45)");
  leftGrad.addColorStop(1, "rgba(243, 234, 216, 0.20)");
  ctx.fillStyle = leftGrad;
  ctx.fillRect(0, 0, size / 2, H);
  ctx.restore();

  // RIGHT — orange
  ctx.fillStyle = ORANGE;
  ctx.fillRect(size / 2, 0, size / 2, H);

  // LEFT text — title smaller (was over-dominant), one line per word fits comfortably
  ctx.fillStyle = INK;
  ctx.textAlign = "left";
  ctx.textBaseline = "top";
  ctx.font = `900 36px Helvetica, Arial, sans-serif`;
  ctx.fillText("BEFORE", 50, 70);
  ctx.font = `italic 900 76px Georgia, "Times New Roman", serif`;
  ctx.fillText("Stuck on", 50, 130);
  ctx.fillText("the couch?", 50, 220);

  // ??? floating
  ctx.save();
  ctx.translate(380, 470);
  ctx.rotate(-0.15);
  ctx.fillStyle = ORANGE_DEEP;
  ctx.font = `900 150px Georgia, "Times New Roman", serif`;
  ctx.textAlign = "center";
  ctx.fillText("???", 0, 0);
  ctx.restore();

  // Tabs — BIGGER (was 260×50 / 22px → now 320×60 / 28px)
  const tabs = [
    { x: 10, y: 620, txt: "eventbrite.sg", rot: -8 },
    { x: 60, y: 690, txt: "sistic.com.sg", rot: 5 },
    { x: 10, y: 760, txt: "instagram", rot: -4 },
    { x: 60, y: 830, txt: "telegram", rot: 4 },
    { x: 10, y: 900, txt: "?? ?? ??", rot: -6 },
  ];
  for (const t of tabs) {
    ctx.save();
    ctx.translate(t.x + 160, t.y + 30);
    ctx.rotate((t.rot * Math.PI) / 180);
    ctx.fillStyle = "white";
    ctx.strokeStyle = INK;
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.roundRect(-160, -30, 320, 60, 10);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = INK;
    ctx.font = `700 28px Helvetica, Arial, sans-serif`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(t.txt, 0, 1);
    ctx.restore();
  }

  // RIGHT text
  ctx.fillStyle = "white";
  ctx.textAlign = "left";
  ctx.textBaseline = "top";
  ctx.font = `900 36px Helvetica, Arial, sans-serif`;
  ctx.fillText("AFTER", size / 2 + 50, 70);
  ctx.font = `900 76px Helvetica, Arial, sans-serif`;
  ctx.fillText("One open", size / 2 + 50, 130);
  ctx.fillText("tab.", size / 2 + 50, 220);

  // Browser mockup — taller to fit bigger interior content
  const browserX = size / 2 + 60;
  const browserY = 320;
  const browserW = size / 2 - 120;
  const browserH = 920;

  ctx.fillStyle = "rgba(0,0,0,0.25)";
  ctx.beginPath();
  ctx.roundRect(browserX + 8, browserY + 16, browserW, browserH, 16);
  ctx.fill();

  ctx.fillStyle = "white";
  ctx.beginPath();
  ctx.roundRect(browserX, browserY, browserW, browserH, 16);
  ctx.fill();

  ctx.fillStyle = "#eee";
  ctx.beginPath();
  ctx.roundRect(browserX, browserY, browserW, 38, 16);
  ctx.fill();
  ctx.fillStyle = "#ff5f57";
  ctx.beginPath();
  ctx.arc(browserX + 18, browserY + 19, 6, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = "#febc2e";
  ctx.beginPath();
  ctx.arc(browserX + 36, browserY + 19, 6, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = "#28c840";
  ctx.beginPath();
  ctx.arc(browserX + 54, browserY + 19, 6, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = "white";
  ctx.beginPath();
  ctx.roundRect(browserX + 80, browserY + 8, browserW - 100, 22, 11);
  ctx.fill();
  ctx.fillStyle = INK;
  ctx.font = `700 16px Helvetica, Arial, sans-serif`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText("sgtoday.sg", browserX + browserW / 2, browserY + 19);

  // Bigger logo + brand name inside the frame
  drawTLogo(ctx, browserX + 24, browserY + 60, 56, ORANGE, "white");
  ctx.fillStyle = INK;
  ctx.font = `900 38px Helvetica, Arial, sans-serif`;
  ctx.textAlign = "left";
  ctx.textBaseline = "top";
  ctx.fillText("SG Today", browserX + 92, browserY + 75);

  // Bigger headline
  ctx.fillStyle = INK;
  ctx.font = `900 52px Helvetica, Arial, sans-serif`;
  ctx.fillText("What's on", browserX + 24, browserY + 150);
  ctx.fillStyle = ORANGE;
  ctx.fillText("today.", browserX + 24, browserY + 210);

  // Event rows — 5 rows fill the taller browser frame
  const rows = [
    { time: "10am", title: "Botanical Postcards", color: GOLD },
    { time: "11am", title: "Watercolour Workshop", color: PINK },
    { time: "2pm", title: "Family Storytime", color: TEAL },
    { time: "7pm", title: "Practical Philosophy", color: SKY },
    { time: "8pm", title: "Les Misérables", color: ORANGE_DEEP },
  ];
  let ry = browserY + 320;
  for (const r of rows) {
    ctx.fillStyle = r.color;
    ctx.fillRect(browserX + 24, ry, 8, 64);
    ctx.fillStyle = ORANGE;
    ctx.font = `900 26px Helvetica, Arial, sans-serif`;
    ctx.textBaseline = "top";
    ctx.fillText(r.time, browserX + 46, ry);
    ctx.fillStyle = INK;
    ctx.font = `800 30px Helvetica, Arial, sans-serif`;
    ctx.fillText(r.title, browserX + 46, ry + 30);
    ry += 102;
  }

  // Divider + arrow — center on canvas
  ctx.strokeStyle = INK;
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.moveTo(size / 2, 0);
  ctx.lineTo(size / 2, H);
  ctx.stroke();
  ctx.fillStyle = ORANGE;
  ctx.beginPath();
  ctx.arc(size / 2, H / 2, 60, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = "white";
  ctx.font = `900 60px Helvetica, Arial, sans-serif`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText("→", size / 2, H / 2 + 4);

  ctx.fillStyle = INK;
  ctx.font = `900 36px Helvetica, Arial, sans-serif`;
  ctx.fillText("sgtoday.sg", size / 2, H - 36);

  await writeJpg(c, "ig-1-hook.jpg");
}

// ─── Slide 2: Drama (M Newspaper) ──────────────────────────────────────────

async function slide2Drama(music: Image, arts: Image, workshops: Image) {
  const size = CANVAS_W;
  const H = CANVAS_H;
  const c = createCanvas(size, H);
  const ctx = c.getContext("2d");

  ctx.fillStyle = "#f8f3e8";
  ctx.fillRect(0, 0, size, H);

  ctx.fillStyle = INK;
  ctx.font = `italic 900 110px Georgia, "Times New Roman", serif`;
  ctx.textAlign = "center";
  ctx.textBaseline = "top";
  ctx.fillText("SG Today", size / 2, 60);
  ctx.font = `italic 500 22px Georgia, "Times New Roman", serif`;
  ctx.fillStyle = "#555";
  ctx.fillText("All the news fit to do · Singapore", size / 2, 180);

  ctx.strokeStyle = INK;
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(80, 220);
  ctx.lineTo(size - 80, 220);
  ctx.stroke();
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(80, 230);
  ctx.lineTo(size - 80, 230);
  ctx.stroke();

  ctx.fillStyle = INK;
  ctx.font = `900 78px Helvetica, Arial, sans-serif`;
  ctx.textAlign = "center";
  ctx.fillText("103 EVENTS", size / 2, 270);
  ctx.font = `italic 900 78px Georgia, "Times New Roman", serif`;
  ctx.fillStyle = ORANGE;
  ctx.fillText("for one day.", size / 2, 350);

  const cols = [
    { eyebrow: "MUSIC", count: "11", note: "concerts, gigs", img: music },
    { eyebrow: "ARTS", count: "32", note: "talks, shows, tours", img: arts },
    { eyebrow: "WORKSHOPS", count: "29", note: "hands-on classes", img: workshops },
  ];

  const colW = (size - 160) / 3;
  cols.forEach((col, i) => {
    const x = 80 + i * colW;
    const photoH = 320;
    ctx.save();
    ctx.beginPath();
    ctx.roundRect(x + 16, 480, colW - 32, photoH, 12);
    ctx.clip();
    drawCover(ctx, col.img, x + 16, 480, colW - 32, photoH);
    ctx.restore();

    ctx.strokeStyle = INK;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(x + 16, 820);
    ctx.lineTo(x + colW - 16, 820);
    ctx.stroke();

    ctx.fillStyle = ORANGE;
    ctx.font = `900 28px Helvetica, Arial, sans-serif`;
    ctx.textAlign = "left";
    ctx.fillText(col.eyebrow, x + 16, 840);

    ctx.fillStyle = INK;
    ctx.font = `900 96px Helvetica, Arial, sans-serif`;
    ctx.fillText(col.count, x + 16, 884);

    ctx.font = `italic 500 26px Georgia, "Times New Roman", serif`;
    ctx.fillStyle = "#555";
    ctx.fillText(col.note, x + 16, 1000);
  });

  ctx.strokeStyle = INK;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(80, H - 110);
  ctx.lineTo(size - 80, H - 110);
  ctx.stroke();

  ctx.fillStyle = INK;
  ctx.font = `italic 600 22px Georgia, "Times New Roman", serif`;
  ctx.textAlign = "left";
  ctx.fillText("Continued in your phone →", 80, H - 70);
  ctx.font = `900 24px Helvetica, Arial, sans-serif`;
  ctx.textAlign = "right";
  ctx.fillText("sgtoday.sg", size - 80, H - 70);

  await writeJpg(c, "ig-2-drama.jpg");
}

// ─── Slide 3: Density (I Stat tiles) ───────────────────────────────────────

interface TilePhotos {
  music: Image;
  arts: Image;
  workshops: Image;
  family: Image;
  food: Image;
  sports: Image;
}

async function slide3Density(photos: TilePhotos) {
  const size = CANVAS_W;
  const H = CANVAS_H;
  const c = createCanvas(size, H);
  const ctx = c.getContext("2d");

  ctx.fillStyle = CREAM;
  ctx.fillRect(0, 0, size, H);

  drawHeader(ctx, INK, INK, "white");

  ctx.fillStyle = ORANGE;
  ctx.textAlign = "left";
  ctx.textBaseline = "top";
  ctx.font = `800 26px Helvetica, Arial, sans-serif`;
  ctx.fillText("TODAY", 80, 200);
  ctx.fillStyle = INK;
  ctx.font = `900 78px Helvetica, Arial, sans-serif`;
  ctx.fillText("103 events.", 80, 240);
  ctx.font = `italic 900 78px Georgia, "Times New Roman", serif`;
  ctx.fillStyle = ORANGE;
  ctx.fillText("Pick yours.", 80, 320);

  const tiles = [
    { color: ORANGE, label: "MUSIC", count: "11", img: photos.music },
    { color: NAVY, label: "ARTS", count: "32", img: photos.arts },
    { color: TEAL, label: "WORKSHOPS", count: "29", img: photos.workshops },
    { color: GOLD, label: "FAMILY", count: "11", img: photos.family },
    { color: PINK, label: "FOOD", count: "8", img: photos.food },
    { color: SKY, label: "SPORTS", count: "12", img: photos.sports },
  ];

  const tileW = 290;
  const tileH = 280;
  const gap = 26;
  const totalW = tileW * 3 + gap * 2;
  const startX = (size - totalW) / 2;
  const startY = 480;

  tiles.forEach((tile, i) => {
    const col = i % 3;
    const row = Math.floor(i / 3);
    const x = startX + col * (tileW + gap);
    const y = startY + row * (tileH + gap);

    ctx.save();
    ctx.beginPath();
    ctx.roundRect(x, y, tileW, tileH, 16);
    ctx.clip();
    drawCover(ctx, tile.img, x, y, tileW, tileH);

    ctx.fillStyle = tile.color;
    ctx.globalAlpha = 0.3;
    ctx.fillRect(x, y, tileW, tileH);
    ctx.globalAlpha = 1;

    const grad = ctx.createLinearGradient(x, y, x, y + tileH);
    grad.addColorStop(0, "rgba(0,0,0,0)");
    grad.addColorStop(0.5, "rgba(0,0,0,0.15)");
    grad.addColorStop(1, "rgba(0,0,0,0.65)");
    ctx.fillStyle = grad;
    ctx.fillRect(x, y, tileW, tileH);
    ctx.restore();

    ctx.fillStyle = "white";
    ctx.textBaseline = "top";
    ctx.textAlign = "left";
    ctx.font = `700 22px Helvetica, Arial, sans-serif`;
    ctx.fillText(tile.label, x + 24, y + 24);
    ctx.font = `900 110px Helvetica, Arial, sans-serif`;
    ctx.fillText(tile.count, x + 24, y + 60);
  });

  ctx.fillStyle = INK;
  ctx.font = `800 28px Helvetica, Arial, sans-serif`;
  ctx.textAlign = "left";
  ctx.textBaseline = "middle";
  ctx.fillText("→ sgtoday.sg", 80, H - 70);

  await writeJpg(c, "ig-3-density.jpg");
}

// ─── Slide 4: Proof 1 (B Phone home) ───────────────────────────────────────

async function slide4Proof(home: Image) {
  const size = CANVAS_W;
  const H = CANVAS_H;
  const c = createCanvas(size, H);
  const ctx = c.getContext("2d");

  // Diagonal split: orange top, cream bottom
  ctx.fillStyle = ORANGE;
  ctx.fillRect(0, 0, size, H);
  ctx.fillStyle = CREAM;
  ctx.beginPath();
  ctx.moveTo(0, H * 0.65);
  ctx.lineTo(size, H * 0.55);
  ctx.lineTo(size, H);
  ctx.lineTo(0, H);
  ctx.closePath();
  ctx.fill();

  ctx.fillStyle = "rgba(255,255,255,0.10)";
  ctx.beginPath();
  ctx.arc(size * 0.95, H * 0.04, 280, 0, Math.PI * 2);
  ctx.fill();

  drawHeader(ctx, "white");

  // Phone right-tilted — crop the top date line ("What's on today (Sun, 26 Apr)")
  // so the slide stays evergreen.
  drawPhoneMockup(ctx, {
    screenshot: home,
    cx: size * 0.7,
    cy: H * 0.5,
    width: 420,
    tilt: -5,
    cropTopFraction: 0.25,
  });

  // Text — left side
  ctx.fillStyle = "white";
  ctx.textAlign = "left";
  ctx.textBaseline = "top";
  ctx.font = `800 26px Helvetica, Arial, sans-serif`;
  ctx.fillText("WHAT'S ON TODAY", 70, 290);
  ctx.font = `900 64px Helvetica, Arial, sans-serif`;
  ctx.fillText("103", 70, 330);
  ctx.fillText("things to", 70, 410);
  ctx.font = `italic 900 64px Georgia, "Times New Roman", serif`;
  ctx.fillText("do.", 70, 490);

  ctx.fillStyle = "rgba(255,255,255,0.95)";
  ctx.font = `600 36px Helvetica, Arial, sans-serif`;
  ctx.fillText("Concerts, workshops,", 70, 620);
  ctx.fillText("family days, free events.", 70, 670);

  // Footer URL pill
  const pillText = "sgtoday.sg";
  ctx.font = `800 32px Helvetica, Arial, sans-serif`;
  const m = ctx.measureText(pillText);
  const pillH = 60;
  const pillW = m.width + pillH;
  const px = (size - pillW) / 2;
  const py = H - 130;
  ctx.fillStyle = INK;
  ctx.beginPath();
  ctx.roundRect(px, py, pillW, pillH, pillH / 2);
  ctx.fill();
  ctx.fillStyle = "white";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(pillText, px + pillW / 2, py + pillH / 2 + 2);

  await writeJpg(c, "ig-4-proof.jpg");
}

// ─── Slide 5: Spotlight (K Marina Bay event card) ──────────────────────────

async function slide5Spotlight(eventPhoto: Image) {
  const size = CANVAS_W;
  const H = CANVAS_H;
  const c = createCanvas(size, H);
  const ctx = c.getContext("2d");

  // Cream background with soft warm gradient (replaces dark)
  const bgGrad = ctx.createLinearGradient(0, 0, size, H);
  bgGrad.addColorStop(0, CREAM);
  bgGrad.addColorStop(1, "#ffe8d6");
  ctx.fillStyle = bgGrad;
  ctx.fillRect(0, 0, size, H);

  // Decorative orange semi-circles for visual interest
  ctx.fillStyle = "rgba(255, 107, 53, 0.10)";
  ctx.beginPath();
  ctx.arc(size * 0.92, H * 0.06, 240, 0, Math.PI * 2);
  ctx.fill();
  ctx.beginPath();
  ctx.arc(size * 0.05, H * 0.96, 280, 0, Math.PI * 2);
  ctx.fill();

  drawHeader(ctx, INK, INK, "white");

  ctx.fillStyle = ORANGE;
  ctx.font = `900 28px Helvetica, Arial, sans-serif`;
  ctx.textAlign = "left";
  ctx.textBaseline = "top";
  ctx.fillText("FEATURED · TONIGHT", 80, 200);

  const cardX = 80;
  const cardY = 280;
  const cardW = size - 160;
  const cardH = 820;
  const photoH = 480;
  const cornerR = 32;

  ctx.fillStyle = "rgba(0,0,0,0.55)";
  ctx.beginPath();
  ctx.roundRect(cardX + 12, cardY + 18, cardW, cardH, cornerR);
  ctx.fill();

  ctx.save();
  ctx.beginPath();
  ctx.moveTo(cardX + cornerR, cardY);
  ctx.lineTo(cardX + cardW - cornerR, cardY);
  ctx.quadraticCurveTo(cardX + cardW, cardY, cardX + cardW, cardY + cornerR);
  ctx.lineTo(cardX + cardW, cardY + photoH);
  ctx.lineTo(cardX, cardY + photoH);
  ctx.lineTo(cardX, cardY + cornerR);
  ctx.quadraticCurveTo(cardX, cardY, cardX + cornerR, cardY);
  ctx.closePath();
  ctx.clip();
  drawCover(ctx, eventPhoto, cardX, cardY, cardW, photoH);
  ctx.restore();

  ctx.fillStyle = "white";
  ctx.beginPath();
  ctx.roundRect(cardX + 24, cardY + 24, 158, 52, 26);
  ctx.fill();
  ctx.fillStyle = ORANGE;
  ctx.font = `900 22px Helvetica, Arial, sans-serif`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText("MUSIC · 8PM", cardX + 24 + 79, cardY + 24 + 26);

  ctx.fillStyle = ORANGE;
  ctx.beginPath();
  ctx.roundRect(cardX + cardW - 130, cardY + 24, 106, 52, 26);
  ctx.fill();
  ctx.fillStyle = "white";
  ctx.font = `900 28px Helvetica, Arial, sans-serif`;
  ctx.fillText("$88", cardX + cardW - 130 + 53, cardY + 24 + 26);

  const infoY = cardY + photoH;
  const infoH = cardH - photoH;
  ctx.save();
  ctx.beginPath();
  ctx.moveTo(cardX, infoY);
  ctx.lineTo(cardX + cardW, infoY);
  ctx.lineTo(cardX + cardW, cardY + cardH - cornerR);
  ctx.quadraticCurveTo(cardX + cardW, cardY + cardH, cardX + cardW - cornerR, cardY + cardH);
  ctx.lineTo(cardX + cornerR, cardY + cardH);
  ctx.quadraticCurveTo(cardX, cardY + cardH, cardX, cardY + cardH - cornerR);
  ctx.closePath();
  ctx.clip();
  ctx.fillStyle = ORANGE;
  ctx.fillRect(cardX, infoY, cardW, infoH);
  ctx.restore();

  ctx.fillStyle = "white";
  ctx.textAlign = "left";
  ctx.textBaseline = "top";
  ctx.font = `900 60px Helvetica, Arial, sans-serif`;
  ctx.fillText("Les Misérables", cardX + 32, infoY + 32);
  ctx.font = `italic 900 60px Georgia, "Times New Roman", serif`;
  ctx.fillText("Arena Tour.", cardX + 32, infoY + 110);

  ctx.fillStyle = "rgba(255,255,255,0.92)";
  ctx.font = `700 22px Helvetica, Arial, sans-serif`;
  ctx.fillText("Singapore Indoor Stadium", cardX + 32, infoY + 200);

  // Bottom hint — needs to be readable on cream now (use INK)
  ctx.fillStyle = INK;
  ctx.font = `700 24px Helvetica, Arial, sans-serif`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText("+ 102 more events on SG Today", size / 2, H - 130);

  ctx.font = `900 30px Helvetica, Arial, sans-serif`;
  ctx.fillStyle = ORANGE;
  ctx.fillText("→ sgtoday.sg", size / 2, H - 60);

  await writeJpg(c, "ig-5-spotlight.jpg");
}

// ─── Slide 6: Proof 2 (B Phone weekend/family) ─────────────────────────────

async function slide6Proof2(weekend: Image) {
  const size = CANVAS_W;
  const H = CANVAS_H;
  const c = createCanvas(size, H);
  const ctx = c.getContext("2d");

  // Navy + orange split
  ctx.fillStyle = NAVY;
  ctx.fillRect(0, 0, size, H);
  ctx.fillStyle = ORANGE;
  ctx.beginPath();
  ctx.moveTo(size * 0.55, 0);
  ctx.lineTo(size, 0);
  ctx.lineTo(size, H);
  ctx.lineTo(size * 0.4, H);
  ctx.closePath();
  ctx.fill();

  ctx.fillStyle = "rgba(255,255,255,0.10)";
  ctx.beginPath();
  ctx.arc(size * 0.95, H * 0.04, 280, 0, Math.PI * 2);
  ctx.fill();

  drawHeader(ctx, "white");

  // Phone right — crop top "What's on this weekend" header (concept-only —
  // not a date) and the bottom occurrence row ("Sun, 26 Apr · 11:00 am") so
  // the slide stays evergreen.
  drawPhoneMockup(ctx, {
    screenshot: weekend,
    cx: size * 0.7,
    cy: H * 0.5,
    width: 420,
    tilt: -3,
    cropTopFraction: 0.05,
    cropBottomFraction: 0.18,
  });

  // Text left
  ctx.fillStyle = "white";
  ctx.textAlign = "left";
  ctx.textBaseline = "top";
  ctx.font = `800 26px Helvetica, Arial, sans-serif`;
  ctx.fillText("PLAN AHEAD", 70, 290);
  ctx.font = `900 64px Helvetica, Arial, sans-serif`;
  ctx.fillText("Weekend,", 70, 330);
  ctx.font = `italic 900 64px Georgia, "Times New Roman", serif`;
  ctx.fillText("sorted.", 70, 410);

  ctx.fillStyle = "rgba(255,255,255,0.95)";
  ctx.font = `600 36px Helvetica, Arial, sans-serif`;
  ctx.fillText("76 events Saturday + Sunday.", 70, 600);
  ctx.fillText("Filter by family, music, free.", 70, 650);

  // Footer URL pill
  const pillText = "sgtoday.sg";
  ctx.font = `800 32px Helvetica, Arial, sans-serif`;
  const m = ctx.measureText(pillText);
  const pillH = 60;
  const pillW = m.width + pillH;
  const px = 70;
  const py = H - 130;
  ctx.fillStyle = "white";
  ctx.beginPath();
  ctx.roundRect(px, py, pillW, pillH, pillH / 2);
  ctx.fill();
  ctx.fillStyle = INK;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(pillText, px + pillW / 2, py + pillH / 2 + 2);

  await writeJpg(c, "ig-6-proof2.jpg");
}

// ─── Slide 7: CTA ──────────────────────────────────────────────────────────

async function slide7Cta(heroPhoto: Image, accentPhoto: Image) {
  const size = CANVAS_W;
  const H = CANVAS_H;
  const c = createCanvas(size, H);
  const ctx = c.getContext("2d");

  // Cream background
  ctx.fillStyle = CREAM;
  ctx.fillRect(0, 0, size, H);

  // Hero photo banner across top (Marina Bay night = "this could be your night")
  const photoH = 420;
  ctx.save();
  ctx.beginPath();
  ctx.rect(0, 0, size, photoH);
  ctx.clip();
  drawCover(ctx, heroPhoto, 0, 0, size, photoH);
  // Bottom fade so photo blends into cream
  const fade = ctx.createLinearGradient(0, photoH - 120, 0, photoH);
  fade.addColorStop(0, "rgba(255, 245, 237, 0)");
  fade.addColorStop(1, "rgba(255, 245, 237, 1)");
  ctx.fillStyle = fade;
  ctx.fillRect(0, photoH - 120, size, 120);
  ctx.restore();

  // White header on top of photo
  drawHeader(ctx, "white", "white", ORANGE);

  // Eyebrow + caption on photo
  ctx.fillStyle = "white";
  ctx.font = `900 28px Helvetica, Arial, sans-serif`;
  ctx.textAlign = "left";
  ctx.textBaseline = "top";
  ctx.fillText("YOUR TURN — TONIGHT", 80, 200);
  ctx.font = `italic 900 56px Georgia, "Times New Roman", serif`;
  ctx.fillText("This. Tonight.", 80, 240);

  // Big headline below photo
  ctx.fillStyle = INK;
  ctx.font = `italic 900 80px Georgia, "Times New Roman", serif`;
  ctx.textBaseline = "top";
  ctx.fillText("Stop scrolling.", 80, photoH + 50);
  ctx.fillStyle = ORANGE;
  ctx.font = `900 80px Helvetica, Arial, sans-serif`;
  ctx.fillText("Start going.", 80, photoH + 140);

  // 3-step checklist — bigger
  const steps = ["Tap the link in bio", "Bookmark sgtoday.sg", "Open before you head out"];
  const checkY = photoH + 290;
  steps.forEach((step, i) => {
    const y = checkY + i * 78;
    ctx.fillStyle = ORANGE;
    ctx.beginPath();
    ctx.arc(120, y + 22, 30, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "white";
    ctx.font = `900 30px Helvetica, Arial, sans-serif`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(`${i + 1}`, 120, y + 23);
    ctx.fillStyle = INK;
    ctx.font = `700 36px Helvetica, Arial, sans-serif`;
    ctx.textAlign = "left";
    ctx.textBaseline = "middle";
    ctx.fillText(step, 172, y + 22);
  });

  // Polaroid accent photo (bottom-right) — bigger
  const polW = 280;
  const polH = 330;
  const polX = size - polW - 60;
  const polY = H - polH - 80;
  ctx.save();
  ctx.translate(polX + polW / 2, polY + polH / 2);
  ctx.rotate(0.08);
  // Shadow
  ctx.fillStyle = "rgba(0,0,0,0.20)";
  ctx.beginPath();
  ctx.roundRect(-polW / 2 + 6, -polH / 2 + 10, polW, polH, 4);
  ctx.fill();
  // White frame
  ctx.fillStyle = "white";
  ctx.beginPath();
  ctx.roundRect(-polW / 2, -polH / 2, polW, polH, 4);
  ctx.fill();
  // Photo inside frame
  ctx.save();
  ctx.beginPath();
  ctx.rect(-polW / 2 + 12, -polH / 2 + 12, polW - 24, polH - 60);
  ctx.clip();
  drawCover(ctx, accentPhoto, -polW / 2 + 12, -polH / 2 + 12, polW - 24, polH - 60);
  ctx.restore();
  // Caption
  ctx.fillStyle = ORANGE;
  ctx.font = `italic 700 22px Georgia, "Times New Roman", serif`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText("see you out there", 0, polH / 2 - 28);
  // Tape
  ctx.fillStyle = "rgba(255, 209, 102, 0.7)";
  ctx.fillRect(-30, -polH / 2 - 8, 60, 14);
  ctx.restore();

  // URL pill bottom-left
  const pillText = "sgtoday.sg";
  ctx.font = `900 40px Helvetica, Arial, sans-serif`;
  const m = ctx.measureText(pillText);
  const pillH = 72;
  const pillW = m.width + pillH;
  const px = 80;
  const py = H - pillH - 100;
  ctx.fillStyle = INK;
  ctx.beginPath();
  ctx.roundRect(px, py, pillW, pillH, pillH / 2);
  ctx.fill();
  ctx.fillStyle = ORANGE;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(pillText, px + pillW / 2, py + pillH / 2 + 2);

  // tiny "↑ link in bio" hint above pill
  ctx.fillStyle = INK;
  ctx.font = `700 22px Helvetica, Arial, sans-serif`;
  ctx.textAlign = "left";
  ctx.textBaseline = "bottom";
  ctx.fillText("↑ link in bio", px, py - 12);

  await writeJpg(c, "ig-7-cta.jpg");
}

// ─── Main ──────────────────────────────────────────────────────────────────

async function main() {
  await mkdir(OUT_DIR, { recursive: true });

  // Photos
  const bored = await loadLocalImage(resolve(PHOTOS, "bored.jpg"));
  const sgMarinaNight = await loadLocalImage(resolve(PHOTOS, "sg-marina2.jpg"));
  const sgHawker = await loadLocalImage(resolve(PHOTOS, "sg-hawker.jpg"));
  const sgSportshub = await loadLocalImage(resolve(PHOTOS, "sg-sportshub.jpg"));
  const museum = await loadLocalImage(resolve(PHOTOS, "museum.jpg"));
  const workshop = await loadLocalImage(resolve(PHOTOS, "workshop.jpg"));

  // Real screenshots (mobile-emulated, captured via chrome-devtools MCP)
  const home = await loadLocalImage(resolve(SCREENSHOTS, "screenshot-home.png"));
  // weekend screenshot also used elsewhere
  const weekend = await loadLocalImage(resolve(SCREENSHOTS, "screenshot-weekend.png"));

  await slide1Hook(bored);
  await slide2Drama(sgMarinaNight, museum, workshop);
  await slide3Density({
    music: sgMarinaNight,
    arts: museum,
    workshops: workshop,
    family: sgSportshub,
    food: sgHawker,
    sports: sgSportshub,
  });
  await slide4Proof(home);
  await slide5Spotlight(sgMarinaNight);
  await slide6Proof2(weekend);
  await slide7Cta(sgMarinaNight, sgHawker);

  console.log(`\n7-slide carousel written to ${OUT_DIR}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
