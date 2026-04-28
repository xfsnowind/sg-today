/**
 * Generates JPG brand assets (icons, profile pictures, social banners) from
 * the SG Today T-logo at multiple sizes. Output goes to apps/web/public/brand/.
 *
 * Usage: pnpm tsx scripts/generate-brand-images.ts
 */

import sharp from "sharp";
import { createCanvas } from "@napi-rs/canvas";
import QRCode from "qrcode";
import { mkdir } from "node:fs/promises";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const OUT_DIR = resolve(__dirname, "../../web/public/brand");

const ORANGE = "#ff6b35";
const ORANGE_LIGHT = "#ff8f4a";
const ORANGE_GLOW = "#ffb47a";

function iconSvg(size: number, opts: { rounded?: boolean; padding?: number } = {}): string {
  const padding = opts.padding ?? size * 0.16;
  const radius = opts.rounded === false ? 0 : size * 0.22;
  const inner = size - padding * 2;
  const top = padding + inner * 0.18;
  const barWidth = inner * 0.72;
  const barHeight = inner * 0.16;
  const stemWidth = inner * 0.26;
  const stemHeight = inner * 0.7;
  const barX = padding + (inner - barWidth) / 2;
  const stemX = padding + (inner - stemWidth) / 2;

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}">
    <rect width="${size}" height="${size}" rx="${radius}" ry="${radius}" fill="${ORANGE}"/>
    <rect x="${barX}" y="${top}" width="${barWidth}" height="${barHeight}" fill="white"/>
    <rect x="${stemX}" y="${top}" width="${stemWidth}" height="${stemHeight}" fill="white"/>
  </svg>`;
}

function profileSvg(size: number): string {
  const padding = size * 0.18;
  const inner = size - padding * 2;
  const top = padding + inner * 0.2;
  const barWidth = inner * 0.7;
  const barHeight = inner * 0.15;
  const stemWidth = inner * 0.24;
  const stemHeight = inner * 0.66;
  const barX = padding + (inner - barWidth) / 2;
  const stemX = padding + (inner - stemWidth) / 2;

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}">
    <defs>
      <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0%" stop-color="${ORANGE}"/>
        <stop offset="60%" stop-color="${ORANGE_LIGHT}"/>
        <stop offset="100%" stop-color="${ORANGE_GLOW}"/>
      </linearGradient>
    </defs>
    <rect width="${size}" height="${size}" fill="url(#bg)"/>
    <circle cx="${size * 0.85}" cy="${size * 0.15}" r="${size * 0.2}" fill="rgba(255,255,255,0.12)"/>
    <circle cx="${size * 0.1}" cy="${size * 0.95}" r="${size * 0.25}" fill="rgba(255,255,255,0.08)"/>
    <rect x="${barX}" y="${top}" width="${barWidth}" height="${barHeight}" fill="white"/>
    <rect x="${stemX}" y="${top}" width="${stemWidth}" height="${stemHeight}" fill="white"/>
  </svg>`;
}

function bannerSvg(width: number, height: number): string {
  const cx = width * 0.18;
  const cy = height / 2;
  const logo = Math.min(height * 0.55, width * 0.12);
  const padding = logo * 0.16;
  const inner = logo - padding * 2;
  const top = cy - logo / 2 + padding + inner * 0.18;
  const barWidth = inner * 0.72;
  const barHeight = inner * 0.16;
  const stemWidth = inner * 0.26;
  const stemHeight = inner * 0.7;
  const logoX = cx - logo / 2;
  const barX = logoX + padding + (inner - barWidth) / 2;
  const stemX = logoX + padding + (inner - stemWidth) / 2;
  const titleX = cx + logo * 0.7;
  const titleSize = height * 0.22;
  const subSize = height * 0.11;

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">
    <defs>
      <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0%" stop-color="${ORANGE}"/>
        <stop offset="60%" stop-color="${ORANGE_LIGHT}"/>
        <stop offset="100%" stop-color="${ORANGE_GLOW}"/>
      </linearGradient>
    </defs>
    <rect width="${width}" height="${height}" fill="url(#bg)"/>
    <circle cx="${width * 0.92}" cy="${height * 0.15}" r="${height * 0.5}" fill="rgba(255,255,255,0.12)"/>
    <circle cx="${width * 0.05}" cy="${height * 0.95}" r="${height * 0.6}" fill="rgba(255,255,255,0.08)"/>
    <rect x="${logoX}" y="${cy - logo / 2}" width="${logo}" height="${logo}" rx="${logo * 0.22}" ry="${logo * 0.22}" fill="white"/>
    <rect x="${barX}" y="${top}" width="${barWidth}" height="${barHeight}" fill="${ORANGE}"/>
    <rect x="${stemX}" y="${top}" width="${stemWidth}" height="${stemHeight}" fill="${ORANGE}"/>
    <text x="${titleX}" y="${cy - subSize * 0.2}" font-family="Helvetica, Arial, sans-serif" font-size="${titleSize}" font-weight="900" fill="white" letter-spacing="-2">SG Today</text>
    <text x="${titleX}" y="${cy + titleSize * 0.7}" font-family="Helvetica, Arial, sans-serif" font-size="${subSize}" font-weight="500" fill="rgba(255,255,255,0.92)">Things to do in Singapore today · sgtoday.sg</text>
  </svg>`;
}

function ogSvg(width: number, height: number): string {
  const padding = 80;
  const logo = 96;
  const logoX = padding;
  const logoY = padding;
  const inner = logo - logo * 0.16 * 2;
  const innerPad = logo * 0.16;
  const barWidth = inner * 0.72;
  const barHeight = inner * 0.16;
  const stemWidth = inner * 0.26;
  const stemHeight = inner * 0.7;
  const top = logoY + innerPad + inner * 0.18;
  const barX = logoX + innerPad + (inner - barWidth) / 2;
  const stemX = logoX + innerPad + (inner - stemWidth) / 2;

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">
    <defs>
      <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0%" stop-color="${ORANGE}"/>
        <stop offset="50%" stop-color="${ORANGE_LIGHT}"/>
        <stop offset="100%" stop-color="${ORANGE_GLOW}"/>
      </linearGradient>
    </defs>
    <rect width="${width}" height="${height}" fill="url(#bg)"/>
    <circle cx="${width - 120}" cy="-120" r="360" fill="rgba(255,255,255,0.12)"/>
    <circle cx="-100" cy="${height + 160}" r="420" fill="rgba(255,255,255,0.08)"/>

    <rect x="${logoX}" y="${logoY}" width="${logo}" height="${logo}" rx="22" ry="22" fill="white"/>
    <rect x="${barX}" y="${top}" width="${barWidth}" height="${barHeight}" fill="${ORANGE}"/>
    <rect x="${stemX}" y="${top}" width="${stemWidth}" height="${stemHeight}" fill="${ORANGE}"/>
    <text x="${logoX + logo + 24}" y="${logoY + 70}" font-family="Helvetica, Arial, sans-serif" font-size="56" font-weight="800" fill="white" letter-spacing="-1">SG Today</text>

    <text x="${padding}" y="${height / 2 + 20}" font-family="Helvetica, Arial, sans-serif" font-size="92" font-weight="900" fill="white" letter-spacing="-2">Things to do</text>
    <text x="${padding}" y="${height / 2 + 120}" font-family="Helvetica, Arial, sans-serif" font-size="92" font-weight="900" fill="white" letter-spacing="-2">in Singapore today</text>
    <text x="${padding}" y="${height / 2 + 175}" font-family="Helvetica, Arial, sans-serif" font-size="32" font-weight="500" fill="rgba(255,255,255,0.92)">Concerts · Exhibitions · Family · Workshops</text>

    <rect x="${padding}" y="${height - padding - 56}" width="200" height="56" rx="28" ry="28" fill="rgba(0,0,0,0.2)"/>
    <text x="${padding + 24}" y="${height - padding - 18}" font-family="Helvetica, Arial, sans-serif" font-size="28" font-weight="600" fill="white">sgtoday.sg</text>
    <text x="${width - padding}" y="${height - padding - 18}" text-anchor="end" font-family="Helvetica, Arial, sans-serif" font-size="24" font-weight="500" fill="rgba(255,255,255,0.85)">20+ sources · Updated daily</text>
  </svg>`;
}

async function writeJpg(filename: string, svg: string, quality = 92) {
  const out = resolve(OUT_DIR, filename);
  await sharp(Buffer.from(svg))
    .flatten({ background: "#ffffff" })
    .jpeg({ quality, mozjpeg: true })
    .toFile(out);
  console.log(`✓ ${filename}`);
}

function drawTLogo(
  ctx: ReturnType<ReturnType<typeof createCanvas>["getContext"]>,
  x: number,
  y: number,
  size: number,
  bg: string,
  fg: string,
) {
  const radius = size * 0.22;
  ctx.fillStyle = bg;
  ctx.beginPath();
  ctx.roundRect(x, y, size, size, radius);
  ctx.fill();
  const padding = size * 0.16;
  const inner = size - padding * 2;
  const top = y + padding + inner * 0.18;
  const barWidth = inner * 0.72;
  const barHeight = inner * 0.16;
  const stemWidth = inner * 0.26;
  const stemHeight = inner * 0.7;
  ctx.fillStyle = fg;
  ctx.fillRect(x + padding + (inner - barWidth) / 2, top, barWidth, barHeight);
  ctx.fillRect(x + padding + (inner - stemWidth) / 2, top, stemWidth, stemHeight);
}

async function writeRedNoteBanner(filename: string, width: number, height: number) {
  const canvas = createCanvas(width, height);
  const ctx = canvas.getContext("2d");

  const gradient = ctx.createLinearGradient(0, 0, width, height);
  gradient.addColorStop(0, ORANGE);
  gradient.addColorStop(0.6, ORANGE_LIGHT);
  gradient.addColorStop(1, ORANGE_GLOW);
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, width, height);

  ctx.fillStyle = "rgba(255,255,255,0.12)";
  ctx.beginPath();
  ctx.arc(width * 0.92, height * 0.1, height * 0.45, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = "rgba(255,255,255,0.08)";
  ctx.beginPath();
  ctx.arc(width * 0.05, height * 0.95, height * 0.55, 0, Math.PI * 2);
  ctx.fill();

  const cnFontStack =
    '"PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "Helvetica Neue", Helvetica, Arial, sans-serif';

  // Vertical layout (top → bottom): logo → SG Today → 新加坡每日活动指南 → 类别 → URL pill
  const cx = width / 2;
  const logoSize = Math.min(height * 0.26, 180);
  const titleSize = Math.round(height * 0.11);
  const taglineSize = Math.round(height * 0.075);
  const catSize = Math.round(height * 0.05);
  const pillFontSize = Math.round(height * 0.065);
  const pillH = pillFontSize * 1.9;

  const gap1 = height * 0.06; // logo → title
  const gap2 = height * 0.07; // title → tagline
  const gap3 = height * 0.06; // tagline → categories
  const gap4 = height * 0.06; // categories → pill

  const totalH = logoSize + gap1 + titleSize + gap2 + taglineSize + gap3 + catSize + gap4 + pillH;
  let y = (height - totalH) / 2;

  drawTLogo(ctx, cx - logoSize / 2, y, logoSize, "white", ORANGE);
  y += logoSize + gap1;

  ctx.textAlign = "center";
  ctx.textBaseline = "top";
  ctx.fillStyle = "white";
  ctx.font = `900 ${titleSize}px ${cnFontStack}`;
  ctx.fillText("SG Today", cx, y);
  y += titleSize + gap2;

  ctx.font = `700 ${taglineSize}px ${cnFontStack}`;
  ctx.fillStyle = "rgba(255,255,255,0.98)";
  ctx.fillText("新加坡每日活动指南", cx, y);
  y += taglineSize + gap3;

  ctx.font = `500 ${catSize}px ${cnFontStack}`;
  ctx.fillStyle = "rgba(255,255,255,0.92)";
  ctx.fillText("演唱会  ·  展览  ·  美食  ·  亲子", cx, y);
  y += catSize + gap4;

  // URL pill
  const pillText = "sgtoday.sg";
  ctx.font = `700 ${pillFontSize}px ${cnFontStack}`;
  const metrics = ctx.measureText(pillText);
  const pillW = metrics.width + pillH;
  const pillX = cx - pillW / 2;
  ctx.fillStyle = "rgba(0,0,0,0.28)";
  ctx.beginPath();
  ctx.roundRect(pillX, y, pillW, pillH, pillH / 2);
  ctx.fill();
  ctx.fillStyle = "white";
  ctx.textBaseline = "middle";
  ctx.fillText(pillText, cx, y + pillH / 2);

  const out = resolve(OUT_DIR, filename);
  await sharp(canvas.toBuffer("image/png"))
    .flatten({ background: "#ffffff" })
    .jpeg({ quality: 92, mozjpeg: true })
    .toFile(out);
  console.log(`✓ ${filename}`);
}

async function writePng(filename: string, svg: string) {
  const out = resolve(OUT_DIR, filename);
  await sharp(Buffer.from(svg)).png({ compressionLevel: 9 }).toFile(out);
  console.log(`✓ ${filename}`);
}

interface IgCardOpts {
  /** Big eyebrow ("Music & concerts") */
  eyebrow: string;
  /** Main hook ("All the gigs in town") */
  headline: string;
  /** Optional supporting copy */
  sub?: string;
  /** Accent color hex used for the small accent block */
  accent: string;
}

async function writeIgCard(filename: string, opts: IgCardOpts) {
  const size = 1080;
  const canvas = createCanvas(size, size);
  const ctx = canvas.getContext("2d");

  // Brand orange gradient background
  const grad = ctx.createLinearGradient(0, 0, size, size);
  grad.addColorStop(0, ORANGE);
  grad.addColorStop(0.5, ORANGE_LIGHT);
  grad.addColorStop(1, ORANGE_GLOW);
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);

  // Decorative circles
  ctx.fillStyle = "rgba(255,255,255,0.10)";
  ctx.beginPath();
  ctx.arc(size * 0.92, size * 0.08, size * 0.4, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = "rgba(255,255,255,0.08)";
  ctx.beginPath();
  ctx.arc(size * 0.08, size * 0.95, size * 0.45, 0, Math.PI * 2);
  ctx.fill();

  // Header: small T logo + "SG Today"
  const logoSize = 72;
  const logoX = 80;
  const logoY = 80;
  drawTLogo(ctx, logoX, logoY, logoSize, "white", ORANGE);
  ctx.fillStyle = "white";
  ctx.font = `800 36px Helvetica, Arial, sans-serif`;
  ctx.textAlign = "left";
  ctx.textBaseline = "middle";
  ctx.fillText("SG Today", logoX + logoSize + 18, logoY + logoSize / 2);

  // Accent bar
  ctx.fillStyle = opts.accent;
  ctx.fillRect(80, 280, 90, 10);

  // Eyebrow (small uppercase label)
  ctx.fillStyle = "rgba(255,255,255,0.92)";
  ctx.font = `700 30px Helvetica, Arial, sans-serif`;
  ctx.textAlign = "left";
  ctx.textBaseline = "top";
  ctx.fillText(opts.eyebrow.toUpperCase(), 80, 320);

  // Headline (large, multi-line if needed)
  const headlineSize = 110;
  ctx.fillStyle = "white";
  ctx.font = `900 ${headlineSize}px Helvetica, Arial, sans-serif`;
  const maxWidth = size - 160;
  wrapText(ctx, opts.headline, 80, 380, maxWidth, headlineSize * 1.05);

  // Sub copy
  if (opts.sub) {
    ctx.fillStyle = "rgba(255,255,255,0.85)";
    ctx.font = `500 36px Helvetica, Arial, sans-serif`;
    wrapText(ctx, opts.sub, 80, size - 280, maxWidth, 48);
  }

  // Footer URL pill
  const pillText = "sgtoday.sg";
  ctx.font = `700 36px Helvetica, Arial, sans-serif`;
  const m = ctx.measureText(pillText);
  const pillH = 64;
  const pillW = m.width + pillH;
  const pillX = 80;
  const pillY = size - 80 - pillH;
  ctx.fillStyle = "rgba(0,0,0,0.25)";
  ctx.beginPath();
  ctx.roundRect(pillX, pillY, pillW, pillH, pillH / 2);
  ctx.fill();
  ctx.fillStyle = "white";
  ctx.textBaseline = "middle";
  ctx.fillText(pillText, pillX + pillH / 2, pillY + pillH / 2 + 2);

  const out = resolve(OUT_DIR, filename);
  await sharp(canvas.toBuffer("image/png"))
    .flatten({ background: "#ffffff" })
    .jpeg({ quality: 92, mozjpeg: true })
    .toFile(out);
  console.log(`✓ ${filename}`);
}

function wrapText(
  ctx: ReturnType<ReturnType<typeof createCanvas>["getContext"]>,
  text: string,
  x: number,
  y: number,
  maxWidth: number,
  lineHeight: number,
) {
  const words = text.split(" ");
  let line = "";
  let cy = y;
  for (let i = 0; i < words.length; i++) {
    const test = line ? `${line} ${words[i]}` : words[i];
    const metrics = ctx.measureText(test);
    if (metrics.width > maxWidth && line) {
      ctx.fillText(line, x, cy);
      line = words[i];
      cy += lineHeight;
    } else {
      line = test;
    }
  }
  if (line) ctx.fillText(line, x, cy);
}

async function writeIgCtaCard(filename: string) {
  const size = 1080;
  const canvas = createCanvas(size, size);
  const ctx = canvas.getContext("2d");

  // Solid brand background
  const grad = ctx.createLinearGradient(0, 0, size, size);
  grad.addColorStop(0, ORANGE);
  grad.addColorStop(1, ORANGE_LIGHT);
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);

  // Big T logo center
  const logoSize = 280;
  drawTLogo(ctx, (size - logoSize) / 2, 200, logoSize, "white", ORANGE);

  // Headline
  ctx.fillStyle = "white";
  ctx.textAlign = "center";
  ctx.textBaseline = "top";
  ctx.font = `900 84px Helvetica, Arial, sans-serif`;
  ctx.fillText("Singapore,", size / 2, 540);
  ctx.fillText("today.", size / 2, 540 + 90);

  ctx.fillStyle = "rgba(255,255,255,0.9)";
  ctx.font = `500 36px Helvetica, Arial, sans-serif`;
  ctx.fillText("Daily event guide · 20+ sources", size / 2, 740);

  // Big URL pill
  const pillText = "sgtoday.sg";
  ctx.font = `800 56px Helvetica, Arial, sans-serif`;
  const m = ctx.measureText(pillText);
  const pillH = 96;
  const pillW = m.width + pillH;
  const pillX = (size - pillW) / 2;
  const pillY = size - 200;
  ctx.fillStyle = "white";
  ctx.beginPath();
  ctx.roundRect(pillX, pillY, pillW, pillH, pillH / 2);
  ctx.fill();
  ctx.fillStyle = ORANGE;
  ctx.textBaseline = "middle";
  ctx.fillText(pillText, size / 2, pillY + pillH / 2 + 2);

  // Link in bio hint
  ctx.fillStyle = "rgba(255,255,255,0.85)";
  ctx.font = `600 30px Helvetica, Arial, sans-serif`;
  ctx.textBaseline = "top";
  ctx.fillText("link in bio ↑", size / 2, pillY + pillH + 24);

  const out = resolve(OUT_DIR, filename);
  await sharp(canvas.toBuffer("image/png"))
    .flatten({ background: "#ffffff" })
    .jpeg({ quality: 92, mozjpeg: true })
    .toFile(out);
  console.log(`✓ ${filename}`);
}

async function writeQrCard(filename: string, url: string) {
  const size = 1080;
  const qrSize = 620;
  const qrPanelSize = 700;
  const panelX = (size - qrPanelSize) / 2;
  const panelY = 200;

  // Generate QR code as PNG buffer
  const qrPng = await QRCode.toBuffer(url, {
    type: "png",
    margin: 1,
    width: qrSize,
    color: { dark: "#1a1a1a", light: "#ffffff" },
    errorCorrectionLevel: "H",
  });

  const canvas = createCanvas(size, size);
  const ctx = canvas.getContext("2d");

  // Brand background
  const grad = ctx.createLinearGradient(0, 0, size, size);
  grad.addColorStop(0, ORANGE);
  grad.addColorStop(1, ORANGE_LIGHT);
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);

  // Header
  const logoSize = 72;
  drawTLogo(ctx, 80, 80, logoSize, "white", ORANGE);
  ctx.fillStyle = "white";
  ctx.font = `800 36px Helvetica, Arial, sans-serif`;
  ctx.textAlign = "left";
  ctx.textBaseline = "middle";
  ctx.fillText("SG Today", 80 + logoSize + 18, 80 + logoSize / 2);

  // White rounded panel for QR
  ctx.fillStyle = "white";
  ctx.beginPath();
  ctx.roundRect(panelX, panelY, qrPanelSize, qrPanelSize, 32);
  ctx.fill();

  // Caption text under the panel (drawn before composite, so it's on the orange background)
  const captionY = panelY + qrPanelSize + 30;
  ctx.fillStyle = "white";
  ctx.textAlign = "center";
  ctx.textBaseline = "top";
  ctx.font = `700 36px Helvetica, Arial, sans-serif`;
  ctx.fillText("Scan to open", size / 2, captionY);
  ctx.font = `800 60px Helvetica, Arial, sans-serif`;
  ctx.fillText("sgtoday.sg", size / 2, captionY + 50);

  const out = resolve(OUT_DIR, filename);
  // Composite QR centered inside the white panel
  const baseBuffer = canvas.toBuffer("image/png");
  await sharp(baseBuffer)
    .composite([
      {
        input: qrPng,
        top: Math.round(panelY + (qrPanelSize - qrSize) / 2),
        left: Math.round(panelX + (qrPanelSize - qrSize) / 2),
      },
    ])
    .flatten({ background: "#ffffff" })
    .jpeg({ quality: 92, mozjpeg: true })
    .toFile(out);
  console.log(`✓ ${filename}`);
}

async function main() {
  // Subfolders organise assets by purpose so apps/web/public/brand stays
  // navigable. See the matching ls in the brand re-org commit.
  for (const dir of ["profile", "icons", "social-cards", "instagram"]) {
    await mkdir(resolve(OUT_DIR, dir), { recursive: true });
  }

  // Square profile-style icons (rounded background, gradient) — for social profile pics
  for (const size of [400, 512, 1024, 1500]) {
    await writeJpg(`profile/profile-${size}.jpg`, profileSvg(size));
  }

  // App icon style (rounded square, solid orange) — for store listings, favicons
  for (const size of [180, 192, 256, 384, 512, 1024]) {
    await writeJpg(`icons/icon-${size}.jpg`, iconSvg(size, { rounded: true }));
    await writePng(`icons/icon-${size}.png`, iconSvg(size, { rounded: true }));
  }

  // Open Graph / social sharing
  await writeJpg("social-cards/og-image.jpg", ogSvg(1200, 630), 90);
  await writeJpg("social-cards/twitter-card.jpg", ogSvg(1200, 600), 90);

  // Banners / covers
  await writeJpg("social-cards/twitter-header.jpg", bannerSvg(1500, 500), 90);
  await writeJpg("social-cards/facebook-cover.jpg", bannerSvg(820, 312), 90);
  await writeJpg("social-cards/linkedin-banner.jpg", bannerSvg(1584, 396), 90);

  // RedNote (小红书) profile banner — Chinese text, rendered via canvas
  await writeRedNoteBanner("social-cards/rednote-banner.jpg", 1125, 633);
  await writeRedNoteBanner("social-cards/rednote-cover.jpg", 1080, 1080);

  // Instagram carousel — 1080×1080 category cards
  await writeIgCard("instagram/ig-2-music.jpg", {
    eyebrow: "Music & concerts",
    headline: "Every gig in town,",
    sub: "Today's lineup. Updated daily.",
    accent: "#ffd166",
  });
  await writeIgCard("instagram/ig-3-arts.jpg", {
    eyebrow: "Art & exhibitions",
    headline: "What's open at the museums,",
    sub: "Live status — open now or closed.",
    accent: "#06d6a0",
  });
  await writeIgCard("instagram/ig-4-family.jpg", {
    eyebrow: "Family & kids",
    headline: "Weekend plans, sorted.",
    sub: "Workshops, shows, and outdoor fun.",
    accent: "#118ab2",
  });
  await writeIgCard("instagram/ig-5-food.jpg", {
    eyebrow: "Food festivals & markets",
    headline: "Eat your way through SG,",
    sub: "Pop-ups, hawker fests, night markets.",
    accent: "#ef476f",
  });
  await writeIgCard("instagram/ig-6-sports.jpg", {
    eyebrow: "Sports & wellness",
    headline: "Move, stretch, race.",
    sub: "Park runs, yoga, sports events.",
    accent: "#073b4c",
  });
  await writeIgCard("instagram/ig-7-free.jpg", {
    eyebrow: "Free things to do",
    headline: "$0. No catch.",
    sub: "Filter to free events in one tap.",
    accent: "#06d6a0",
  });

  // Instagram CTA closer
  await writeIgCtaCard("instagram/ig-9-cta.jpg");

  // QR card — for posters, RedNote, WeChat moments
  await writeQrCard("profile/qr-sgtoday.jpg", "https://sgtoday.sg");

  console.log(`\nAll assets written to ${OUT_DIR}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
