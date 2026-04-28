/**
 * RedNote (小红书) carousel — Chinese version of the 7-slide story.
 *
 * Same layouts as generate-ig-final.ts, with Chinese copy and
 * Chinese-capable font stack (PingFang SC / Hiragino Sans GB /
 * Microsoft YaHei). Italic-serif effects dropped where they don't
 * render Chinese; replaced with bold sans for native 小红书 feel.
 *
 * Output: apps/web/public/brand/rn-{1..7}-{name}.jpg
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
// brand re-org commit). RedNote carousel slides land under public/brand/rednote/.
const OUT_DIR = resolve(PUBLIC, "rednote");
const PHOTOS = resolve(PUBLIC, "photos");
const SCREENSHOTS = resolve(PUBLIC, "screenshots");

// Xiaohongshu (RedNote) feed: 1080×1440 portrait (3:4) — recommended aspect ratio
const CANVAS_W = 1080;
const CANVAS_H = 1440;

const ORANGE = "#ff6b35";
const ORANGE_DEEP = "#e85a26";
const CREAM = "#fff5ed";
const INK = "#1a1a1a";
const NAVY = "#1a2238";
const TEAL = "#06d6a0";
const GOLD = "#ffd166";
const PINK = "#ef476f";
const SKY = "#118ab2";

// Chinese font stack — prefer native macOS PingFang + open-source Source Han fallbacks
const CN_SANS =
  '"PingFang SC", "Heiti SC", "Source Han Sans CN", "Noto Sans SC", "AlibabaPuHuiTi-Regular", "Hiragino Sans GB", "Microsoft YaHei", sans-serif';
const CN_SERIF =
  '"Songti SC", "STSongti", "Source Han Serif SC", "Noto Serif SC", "STKaiti", Georgia, serif';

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
  ctx.font = `800 30px ${CN_SANS}`;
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

// ─── Slide 1: Hook (Before/After) ───────────────────────────────────────────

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

  // LEFT text — Chinese
  ctx.fillStyle = INK;
  ctx.textAlign = "left";
  ctx.textBaseline = "top";
  ctx.font = `900 44px ${CN_SANS}`;
  ctx.fillText("之前", 50, 70);
  ctx.font = `900 100px ${CN_SANS}`;
  ctx.fillText("周末", 50, 140);
  ctx.fillText("躺平?", 50, 260);

  // ??? floating
  ctx.save();
  ctx.translate(380, 470);
  ctx.rotate(-0.15);
  ctx.fillStyle = ORANGE_DEEP;
  ctx.font = `900 150px ${CN_SERIF}`;
  ctx.textAlign = "center";
  ctx.fillText("???", 0, 0);
  ctx.restore();

  // Tabs — BIGGER (320×60 / 28px)
  const tabs = [
    { x: 10, y: 620, txt: "eventbrite.sg", rot: -8 },
    { x: 60, y: 690, txt: "sistic.com.sg", rot: 5 },
    { x: 10, y: 760, txt: "Instagram", rot: -4 },
    { x: 60, y: 830, txt: "小红书", rot: 4 },
    { x: 10, y: 900, txt: "??? ???", rot: -6 },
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
    ctx.font = `700 32px ${CN_SANS}`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(t.txt, 0, 1);
    ctx.restore();
  }

  // RIGHT text — keep the bottom of "网站" clear of the browser mockup below.
  ctx.fillStyle = "white";
  ctx.textAlign = "left";
  ctx.textBaseline = "top";
  ctx.font = `900 44px ${CN_SANS}`;
  ctx.fillText("现在", size / 2 + 50, 50);
  ctx.font = `900 100px ${CN_SANS}`;
  ctx.fillText("一个", size / 2 + 50, 110);
  ctx.fillText("网站", size / 2 + 50, 220);

  // Browser mockup — taller for bigger interior content; nudged down so its
  // chrome bar does not overlap the "网站" headline above it.
  const browserX = size / 2 + 60;
  const browserY = 360;
  const browserW = size / 2 - 120;
  const browserH = 970;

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
  ctx.font = `700 16px ${CN_SANS}`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText("sgtoday.sg", browserX + browserW / 2, browserY + 19);

  drawTLogo(ctx, browserX + 24, browserY + 60, 56, ORANGE, "white");
  ctx.fillStyle = INK;
  ctx.font = `900 38px ${CN_SANS}`;
  ctx.textAlign = "left";
  ctx.textBaseline = "top";
  ctx.fillText("SG Today", browserX + 92, browserY + 75);

  ctx.fillStyle = INK;
  ctx.font = `900 60px ${CN_SANS}`;
  ctx.fillText("今日狮城", browserX + 24, browserY + 150);
  ctx.fillStyle = ORANGE;
  ctx.fillText("103 场活动", browserX + 24, browserY + 220);

  // Event rows — 5 rows fill the taller browser frame
  const rows = [
    { time: "10:00", title: "植物水彩明信片", color: GOLD },
    { time: "11:00", title: "水彩明信片工作坊", color: PINK },
    { time: "14:00", title: "亲子故事会", color: TEAL },
    { time: "19:00", title: "实用哲学读书会", color: SKY },
    { time: "20:00", title: "悲惨世界·新加坡场", color: ORANGE_DEEP },
  ];
  let ry = browserY + 340;
  for (const r of rows) {
    ctx.fillStyle = r.color;
    ctx.fillRect(browserX + 24, ry, 10, 78);
    ctx.fillStyle = ORANGE;
    ctx.font = `900 30px ${CN_SANS}`;
    ctx.textBaseline = "top";
    ctx.fillText(r.time, browserX + 50, ry);
    ctx.fillStyle = INK;
    ctx.font = `800 34px ${CN_SANS}`;
    ctx.fillText(r.title, browserX + 50, ry + 36);
    ry += 116;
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
  ctx.font = `900 60px ${CN_SANS}`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText("→", size / 2, H / 2 + 4);

  ctx.fillStyle = INK;
  ctx.font = `900 42px ${CN_SANS}`;
  ctx.fillText("sgtoday.sg", size / 2, H - 40);

  await writeJpg(c, "rn-1-hook.jpg");
}

// ─── Slide 2: Drama (Newspaper) ────────────────────────────────────────────

async function slide2Drama(music: Image, arts: Image, workshops: Image) {
  const size = CANVAS_W;
  const H = CANVAS_H;
  const c = createCanvas(size, H);
  const ctx = c.getContext("2d");

  ctx.fillStyle = "#f8f3e8";
  ctx.fillRect(0, 0, size, H);

  // Masthead — Chinese serif
  ctx.fillStyle = INK;
  ctx.font = `900 124px ${CN_SERIF}`;
  ctx.textAlign = "center";
  ctx.textBaseline = "top";
  ctx.fillText("今日狮城", size / 2, 60);
  ctx.font = `500 28px ${CN_SERIF}`;
  ctx.fillStyle = "#555";
  ctx.fillText("新加坡每日活动指南", size / 2, 220);

  ctx.strokeStyle = INK;
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(80, 270);
  ctx.lineTo(size - 80, 270);
  ctx.stroke();
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(80, 280);
  ctx.lineTo(size - 80, 280);
  ctx.stroke();

  ctx.fillStyle = INK;
  ctx.font = `900 92px ${CN_SANS}`;
  ctx.textAlign = "center";
  ctx.fillText("103 场活动", size / 2, 320);
  ctx.font = `900 92px ${CN_SERIF}`;
  ctx.fillStyle = ORANGE;
  ctx.fillText("等你的周末。", size / 2, 420);

  const cols = [
    { eyebrow: "音乐", count: "11", note: "演唱会、Live", img: music },
    { eyebrow: "艺文", count: "32", note: "讲座、展览、导览", img: arts },
    { eyebrow: "课程", count: "29", note: "动手工作坊", img: workshops },
  ];

  const colW = (size - 160) / 3;
  cols.forEach((col, i) => {
    const x = 80 + i * colW;
    const photoH = 360;
    ctx.save();
    ctx.beginPath();
    ctx.roundRect(x + 16, 540, colW - 32, photoH, 12);
    ctx.clip();
    drawCover(ctx, col.img, x + 16, 540, colW - 32, photoH);
    ctx.restore();

    ctx.strokeStyle = INK;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(x + 16, 920);
    ctx.lineTo(x + colW - 16, 920);
    ctx.stroke();

    ctx.fillStyle = ORANGE;
    ctx.font = `900 38px ${CN_SANS}`;
    ctx.textAlign = "left";
    ctx.fillText(col.eyebrow, x + 16, 944);

    ctx.fillStyle = INK;
    ctx.font = `900 104px ${CN_SANS}`;
    ctx.fillText(col.count, x + 16, 994);

    ctx.font = `500 32px ${CN_SERIF}`;
    ctx.fillStyle = "#555";
    ctx.fillText(col.note, x + 16, 1116);
  });

  ctx.strokeStyle = INK;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(80, H - 110);
  ctx.lineTo(size - 80, H - 110);
  ctx.stroke();

  ctx.fillStyle = INK;
  ctx.font = `600 28px ${CN_SERIF}`;
  ctx.textAlign = "left";
  ctx.fillText("完整列表 → 上网站", 80, H - 70);
  ctx.font = `900 30px ${CN_SANS}`;
  ctx.textAlign = "right";
  ctx.fillText("sgtoday.sg", size - 80, H - 70);

  await writeJpg(c, "rn-2-drama.jpg");
}

// ─── Slide 3: Density (Stat tiles) ─────────────────────────────────────────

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
  ctx.font = `800 32px ${CN_SANS}`;
  ctx.fillText("今日", 80, 200);
  ctx.fillStyle = INK;
  ctx.font = `900 92px ${CN_SANS}`;
  ctx.fillText("103 场活动", 80, 250);
  ctx.font = `900 92px ${CN_SERIF}`;
  ctx.fillStyle = ORANGE;
  ctx.fillText("任你挑。", 80, 360);

  const tiles = [
    { color: ORANGE, label: "音乐", count: "11", img: photos.music },
    { color: NAVY, label: "艺文", count: "32", img: photos.arts },
    { color: TEAL, label: "课程", count: "29", img: photos.workshops },
    { color: GOLD, label: "亲子", count: "11", img: photos.family },
    { color: PINK, label: "美食", count: "8", img: photos.food },
    { color: SKY, label: "运动", count: "12", img: photos.sports },
  ];

  const tileW = 290;
  const tileH = 320;
  const gap = 30;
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
    ctx.font = `800 40px ${CN_SANS}`;
    ctx.fillText(tile.label, x + 28, y + 26);
    ctx.font = `900 150px ${CN_SANS}`;
    ctx.fillText(tile.count, x + 28, y + 130);
  });

  ctx.fillStyle = INK;
  ctx.font = `800 34px ${CN_SANS}`;
  ctx.textAlign = "left";
  ctx.textBaseline = "middle";
  ctx.fillText("→ sgtoday.sg", 80, H - 70);

  await writeJpg(c, "rn-3-density.jpg");
}

// ─── Slide 4: Proof 1 (Phone home) ─────────────────────────────────────────

async function slide4Proof(home: Image) {
  const size = CANVAS_W;
  const H = CANVAS_H;
  const c = createCanvas(size, H);
  const ctx = c.getContext("2d");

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

  // Crop the top date line ("What's on today (Sun, 26 Apr)") so the slide
  // stays evergreen.
  drawPhoneMockup(ctx, {
    screenshot: home,
    cx: size * 0.7,
    cy: H * 0.5,
    width: 440,
    tilt: -5,
    cropTopFraction: 0.25,
  });

  ctx.fillStyle = "white";
  ctx.textAlign = "left";
  ctx.textBaseline = "top";
  ctx.font = `800 36px ${CN_SANS}`;
  ctx.fillText("今日新加坡", 70, 290);
  ctx.font = `900 96px ${CN_SANS}`;
  ctx.fillText("103 个", 70, 340);
  ctx.fillText("好去处", 70, 450);

  ctx.fillStyle = "rgba(255,255,255,0.95)";
  ctx.font = `600 40px ${CN_SANS}`;
  ctx.fillText("演唱会 · 工作坊", 70, 640);
  ctx.fillText("展览 · 亲子 · 免费", 70, 700);

  // Footer URL pill
  const pillText = "sgtoday.sg";
  ctx.font = `800 38px ${CN_SANS}`;
  const m = ctx.measureText(pillText);
  const pillH = 72;
  const pillW = m.width + pillH;
  const px = (size - pillW) / 2;
  const py = H - 140;
  ctx.fillStyle = INK;
  ctx.beginPath();
  ctx.roundRect(px, py, pillW, pillH, pillH / 2);
  ctx.fill();
  ctx.fillStyle = "white";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(pillText, px + pillW / 2, py + pillH / 2 + 2);

  await writeJpg(c, "rn-4-proof.jpg");
}

// ─── Slide 5: Spotlight (Marina Bay event card) ────────────────────────────

async function slide5Spotlight(eventPhoto: Image) {
  const size = CANVAS_W;
  const H = CANVAS_H;
  const c = createCanvas(size, H);
  const ctx = c.getContext("2d");

  // Cream + warm gradient
  const bgGrad = ctx.createLinearGradient(0, 0, size, H);
  bgGrad.addColorStop(0, CREAM);
  bgGrad.addColorStop(1, "#ffe8d6");
  ctx.fillStyle = bgGrad;
  ctx.fillRect(0, 0, size, H);

  ctx.fillStyle = "rgba(255, 107, 53, 0.10)";
  ctx.beginPath();
  ctx.arc(size * 0.92, H * 0.06, 240, 0, Math.PI * 2);
  ctx.fill();
  ctx.beginPath();
  ctx.arc(size * 0.05, H * 0.96, 280, 0, Math.PI * 2);
  ctx.fill();

  drawHeader(ctx, INK, INK, "white");

  ctx.fillStyle = ORANGE;
  ctx.font = `900 36px ${CN_SANS}`;
  ctx.textAlign = "left";
  ctx.textBaseline = "top";
  ctx.fillText("今晚精选 · 8PM", 80, 200);

  const cardX = 80;
  const cardY = 280;
  const cardW = size - 160;
  const cardH = 900;
  const photoH = 540;
  const cornerR = 32;

  ctx.fillStyle = "rgba(0,0,0,0.30)";
  ctx.beginPath();
  ctx.roundRect(cardX + 12, cardY + 18, cardW, cardH, cornerR);
  ctx.fill();

  // Photo top half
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

  // Time badge
  ctx.fillStyle = "white";
  ctx.beginPath();
  ctx.roundRect(cardX + 24, cardY + 24, 140, 52, 26);
  ctx.fill();
  ctx.fillStyle = ORANGE;
  ctx.font = `900 22px ${CN_SANS}`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText("音乐 · 8PM", cardX + 24 + 70, cardY + 24 + 26);

  // Price
  ctx.fillStyle = ORANGE;
  ctx.beginPath();
  ctx.roundRect(cardX + cardW - 130, cardY + 24, 106, 52, 26);
  ctx.fill();
  ctx.fillStyle = "white";
  ctx.font = `900 28px ${CN_SANS}`;
  ctx.fillText("$88", cardX + cardW - 130 + 53, cardY + 24 + 26);

  // Bottom orange info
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
  ctx.font = `900 78px ${CN_SANS}`;
  ctx.fillText("悲惨世界", cardX + 32, infoY + 36);
  ctx.font = `900 62px ${CN_SANS}`;
  ctx.fillText("新加坡巡演", cardX + 32, infoY + 142);

  ctx.fillStyle = "rgba(255,255,255,0.92)";
  ctx.font = `700 28px ${CN_SANS}`;
  ctx.fillText("国家室内体育馆", cardX + 32, infoY + 240);

  ctx.fillStyle = INK;
  ctx.font = `700 32px ${CN_SANS}`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText("+ 102 场活动尽在 SG Today", size / 2, H - 140);

  ctx.font = `900 38px ${CN_SANS}`;
  ctx.fillStyle = ORANGE;
  ctx.fillText("→ sgtoday.sg", size / 2, H - 70);

  await writeJpg(c, "rn-5-spotlight.jpg");
}

// ─── Slide 6: Proof 2 (Phone weekend) ──────────────────────────────────────

async function slide6Proof2(weekend: Image) {
  const size = CANVAS_W;
  const H = CANVAS_H;
  const c = createCanvas(size, H);
  const ctx = c.getContext("2d");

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

  // Crop the top weekend header (concept-only, no date) and the bottom
  // occurrence row (which bakes in a concrete date) to keep the slide evergreen.
  drawPhoneMockup(ctx, {
    screenshot: weekend,
    cx: size * 0.7,
    cy: H * 0.5,
    width: 440,
    tilt: -3,
    cropTopFraction: 0.05,
    cropBottomFraction: 0.18,
  });

  ctx.fillStyle = "white";
  ctx.textAlign = "left";
  ctx.textBaseline = "top";
  ctx.font = `800 36px ${CN_SANS}`;
  ctx.fillText("提前规划", 70, 290);
  ctx.font = `900 96px ${CN_SANS}`;
  ctx.fillText("周末", 70, 340);
  ctx.fillText("全搞定", 70, 450);

  ctx.fillStyle = "rgba(255,255,255,0.95)";
  ctx.font = `600 40px ${CN_SANS}`;
  ctx.fillText("周六 + 周日 76 场", 70, 620);
  ctx.fillText("按家庭/音乐/免费筛选", 70, 680);

  // Footer URL pill
  const pillText = "sgtoday.sg";
  ctx.font = `800 38px ${CN_SANS}`;
  const m = ctx.measureText(pillText);
  const pillH = 72;
  const pillW = m.width + pillH;
  const px = 70;
  const py = H - 140;
  ctx.fillStyle = "white";
  ctx.beginPath();
  ctx.roundRect(px, py, pillW, pillH, pillH / 2);
  ctx.fill();
  ctx.fillStyle = INK;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(pillText, px + pillW / 2, py + pillH / 2 + 2);

  await writeJpg(c, "rn-6-proof2.jpg");
}

// ─── Slide 7: CTA (with photo) ─────────────────────────────────────────────

async function slide7Cta(heroPhoto: Image, accentPhoto: Image) {
  const size = CANVAS_W;
  const H = CANVAS_H;
  const c = createCanvas(size, H);
  const ctx = c.getContext("2d");

  ctx.fillStyle = CREAM;
  ctx.fillRect(0, 0, size, H);

  // Hero photo banner top
  const photoH = 420;
  ctx.save();
  ctx.beginPath();
  ctx.rect(0, 0, size, photoH);
  ctx.clip();
  drawCover(ctx, heroPhoto, 0, 0, size, photoH);
  const fade = ctx.createLinearGradient(0, photoH - 120, 0, photoH);
  fade.addColorStop(0, "rgba(255, 245, 237, 0)");
  fade.addColorStop(1, "rgba(255, 245, 237, 1)");
  ctx.fillStyle = fade;
  ctx.fillRect(0, photoH - 120, size, 120);
  ctx.restore();

  drawHeader(ctx, "white", "white", ORANGE);

  ctx.fillStyle = "white";
  ctx.font = `900 36px ${CN_SANS}`;
  ctx.textAlign = "left";
  ctx.textBaseline = "top";
  ctx.fillText("今晚 · 该出门啦", 80, 200);
  ctx.font = `900 68px ${CN_SANS}`;
  ctx.fillText("今晚,出发。", 80, 248);

  // Headline below photo
  ctx.fillStyle = INK;
  ctx.font = `900 96px ${CN_SANS}`;
  ctx.textBaseline = "top";
  ctx.fillText("放下手机,", 80, photoH + 50);
  ctx.fillStyle = ORANGE;
  ctx.fillText("出门走。", 80, photoH + 170);

  // Stats strip — fills the void between headline and steps
  const statsY = photoH + 320;
  const stats = [
    { num: "103", label: "今日活动" },
    { num: "14", label: "数据来源" },
    { num: "免费", label: "随手筛选" },
  ];
  const statW = (size - 160) / 3;
  stats.forEach((s, i) => {
    const sx = 80 + i * statW + statW / 2;
    ctx.fillStyle = ORANGE;
    ctx.font = `900 64px ${CN_SANS}`;
    ctx.textAlign = "center";
    ctx.textBaseline = "top";
    ctx.fillText(s.num, sx, statsY);
    ctx.fillStyle = INK;
    ctx.font = `600 26px ${CN_SANS}`;
    ctx.fillText(s.label, sx, statsY + 80);
  });
  // dividers between stats
  ctx.strokeStyle = "rgba(26,26,26,0.18)";
  ctx.lineWidth = 2;
  for (let i = 1; i < stats.length; i++) {
    const dx = 80 + i * statW;
    ctx.beginPath();
    ctx.moveTo(dx, statsY + 8);
    ctx.lineTo(dx, statsY + 100);
    ctx.stroke();
  }

  // 3-step checklist — Chinese, bigger
  const steps = ["收藏这条笔记", "打开 sgtoday.sg", "出门前刷一下,不踩雷"];
  const checkY = statsY + 180;
  steps.forEach((step, i) => {
    const y = checkY + i * 78;
    ctx.fillStyle = ORANGE;
    ctx.beginPath();
    ctx.arc(120, y + 22, 30, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "white";
    ctx.font = `900 30px ${CN_SANS}`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(`${i + 1}`, 120, y + 23);
    ctx.fillStyle = INK;
    ctx.font = `700 34px ${CN_SANS}`;
    ctx.textAlign = "left";
    ctx.textBaseline = "middle";
    ctx.fillText(step, 172, y + 22);
  });

  // Polaroid accent
  const polW = 220;
  const polH = 260;
  const polX = size - polW - 60;
  const polY = H - polH - 80;
  ctx.save();
  ctx.translate(polX + polW / 2, polY + polH / 2);
  ctx.rotate(0.08);
  ctx.fillStyle = "rgba(0,0,0,0.20)";
  ctx.beginPath();
  ctx.roundRect(-polW / 2 + 6, -polH / 2 + 10, polW, polH, 4);
  ctx.fill();
  ctx.fillStyle = "white";
  ctx.beginPath();
  ctx.roundRect(-polW / 2, -polH / 2, polW, polH, 4);
  ctx.fill();
  ctx.save();
  ctx.beginPath();
  ctx.rect(-polW / 2 + 12, -polH / 2 + 12, polW - 24, polH - 60);
  ctx.clip();
  drawCover(ctx, accentPhoto, -polW / 2 + 12, -polH / 2 + 12, polW - 24, polH - 60);
  ctx.restore();
  ctx.fillStyle = ORANGE;
  ctx.font = `700 22px ${CN_SERIF}`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText("狮城见", 0, polH / 2 - 24);
  ctx.fillStyle = "rgba(255, 209, 102, 0.7)";
  ctx.fillRect(-30, -polH / 2 - 8, 60, 14);
  ctx.restore();

  // URL pill bottom-left
  const pillText = "sgtoday.sg";
  ctx.font = `900 46px ${CN_SANS}`;
  const m = ctx.measureText(pillText);
  const pillH = 84;
  const pillW = m.width + pillH;
  const px = 80;
  const py = H - pillH - 90;
  ctx.fillStyle = INK;
  ctx.beginPath();
  ctx.roundRect(px, py, pillW, pillH, pillH / 2);
  ctx.fill();
  ctx.fillStyle = ORANGE;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(pillText, px + pillW / 2, py + pillH / 2 + 2);

  ctx.fillStyle = INK;
  ctx.font = `700 26px ${CN_SANS}`;
  ctx.textAlign = "left";
  ctx.textBaseline = "bottom";
  ctx.fillText("↑ 浏览器打开访问", px, py - 14);

  await writeJpg(c, "rn-7-cta.jpg");
}

// ─── Main ──────────────────────────────────────────────────────────────────

async function main() {
  await mkdir(OUT_DIR, { recursive: true });

  const bored = await loadLocalImage(resolve(PHOTOS, "bored.jpg"));
  const sgMarinaNight = await loadLocalImage(resolve(PHOTOS, "sg-marina2.jpg"));
  const sgHawker = await loadLocalImage(resolve(PHOTOS, "sg-hawker.jpg"));
  const sgSportshub = await loadLocalImage(resolve(PHOTOS, "sg-sportshub.jpg"));
  const museum = await loadLocalImage(resolve(PHOTOS, "museum.jpg"));
  const workshop = await loadLocalImage(resolve(PHOTOS, "workshop.jpg"));

  const home = await loadLocalImage(resolve(SCREENSHOTS, "screenshot-home.png"));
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

  console.log(`\n7-slide RedNote carousel written to ${OUT_DIR}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
