/**
 * Generates JPG brand assets (icons, profile pictures, social banners) from
 * the SG Today T-logo at multiple sizes. Output goes to apps/web/public/brand/.
 *
 * Usage: pnpm tsx scripts/generate-brand-images.ts
 */

import sharp from "sharp";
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

async function writePng(filename: string, svg: string) {
  const out = resolve(OUT_DIR, filename);
  await sharp(Buffer.from(svg)).png({ compressionLevel: 9 }).toFile(out);
  console.log(`✓ ${filename}`);
}

async function main() {
  await mkdir(OUT_DIR, { recursive: true });

  // Square profile-style icons (rounded background, gradient) — for social profile pics
  for (const size of [400, 512, 1024, 1500]) {
    await writeJpg(`profile-${size}.jpg`, profileSvg(size));
  }

  // App icon style (rounded square, solid orange) — for store listings, favicons
  for (const size of [180, 192, 256, 384, 512, 1024]) {
    await writeJpg(`icon-${size}.jpg`, iconSvg(size, { rounded: true }));
    await writePng(`icon-${size}.png`, iconSvg(size, { rounded: true }));
  }

  // Open Graph / social sharing
  await writeJpg("og-image.jpg", ogSvg(1200, 630), 90);
  await writeJpg("twitter-card.jpg", ogSvg(1200, 600), 90);

  // Banners / covers
  await writeJpg("twitter-header.jpg", bannerSvg(1500, 500), 90);
  await writeJpg("facebook-cover.jpg", bannerSvg(820, 312), 90);
  await writeJpg("linkedin-banner.jpg", bannerSvg(1584, 396), 90);

  console.log(`\nAll assets written to ${OUT_DIR}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
