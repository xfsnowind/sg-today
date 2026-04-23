import sharp from "sharp";
import { createCanvas } from "@napi-rs/canvas";
import { mkdirSync, existsSync } from "node:fs";
import type { Platform } from "./types.js";
import { PLATFORM_DIMENSIONS, BRAND_ORANGE, BRAND_ORANGE_LIGHT } from "./types.js";

// --- Utility functions ---

export function hexToRgb(hex: string): { r: number; g: number; b: number } {
  const n = parseInt(hex.replace("#", ""), 16);
  return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255 };
}

export async function createGradientBuffer(
  width: number,
  height: number,
  colorTop: string,
  colorBottom: string,
): Promise<Buffer> {
  const canvas = createCanvas(width, height);
  const ctx = canvas.getContext("2d");
  const gradient = ctx.createLinearGradient(0, 0, width, height);
  gradient.addColorStop(0, colorTop);
  gradient.addColorStop(1, colorBottom);
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, width, height);
  return Buffer.from(canvas.toBuffer("image/png"));
}

export async function downloadImage(url: string): Promise<Buffer | null> {
  if (!url) return null;
  try {
    const res = await fetch(url, {
      signal: AbortSignal.timeout(10_000),
      headers: { "User-Agent": "SGToday/1.0" },
    });
    if (!res.ok) return null;
    return Buffer.from(await res.arrayBuffer());
  } catch {
    return null;
  }
}

export function ensureOutputDir(outputDir: string): void {
  if (!existsSync(outputDir)) {
    mkdirSync(outputDir, { recursive: true });
  }
}

// --- Text rendering via @napi-rs/canvas ---

type DrawFn = (
  ctx: ReturnType<ReturnType<typeof createCanvas>["getContext"]>,
  w: number,
  h: number,
) => void;

export function renderText(width: number, height: number, draw: DrawFn): Buffer {
  const canvas = createCanvas(width, height);
  const ctx = canvas.getContext("2d");
  draw(ctx, width, height);
  return Buffer.from(canvas.toBuffer("image/png"));
}

// --- Composition helpers ---

export async function compositeOnBase(
  base: Buffer,
  overlays: Array<{ input: Buffer; top?: number; left?: number }>,
): Promise<Buffer> {
  let pipeline = sharp(base);
  if (overlays.length > 0) {
    pipeline = pipeline.composite(
      overlays.map((o) => ({
        input: o.input,
        top: o.top ?? 0,
        left: o.left ?? 0,
      })),
    );
  }
  return pipeline.png().toBuffer();
}

// --- Word wrap helper ---

function wrapText(
  ctx: ReturnType<ReturnType<typeof createCanvas>["getContext"]>,
  text: string,
  maxWidth: number,
): string[] {
  const chars = text.split("");
  const lines: string[] = [];
  let currentLine = "";

  for (const char of chars) {
    const testLine = currentLine + char;
    const metrics = ctx.measureText(testLine);
    if (metrics.width > maxWidth && currentLine.length > 0) {
      lines.push(currentLine);
      currentLine = char;
    } else {
      currentLine = testLine;
    }
  }
  if (currentLine) lines.push(currentLine);
  return lines;
}

// --- Image generators ---

export async function createCoverImage(
  platform: Platform,
  title: string,
  dateRange: string,
  eventImageBuffer: Buffer | null,
): Promise<Buffer> {
  const { width, height } = PLATFORM_DIMENSIONS[platform];

  // Base: event image blurred, or orange gradient
  let base: Buffer;
  if (eventImageBuffer) {
    const resized = await sharp(eventImageBuffer)
      .resize(width, height, { fit: "cover" })
      .blur(20)
      .toBuffer();
    const overlay = await sharp({
      create: { width, height, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0.45 } },
    })
      .png()
      .toBuffer();
    base = await compositeOnBase(resized, [{ input: overlay }]);
  } else {
    base = await createGradientBuffer(width, height, BRAND_ORANGE, BRAND_ORANGE_LIGHT);
  }

  const fontFamily = platform === "rednote" ? "Noto Sans CJK SC, sans-serif" : "Outfit, sans-serif";
  const textLayer = renderText(width, height, (ctx, w, h) => {
    ctx.fillStyle = "white";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.font = `bold 64px ${fontFamily}`;

    const lines = wrapText(ctx, title, w - 120);
    const lineHeight = 80;
    const startY = h / 2 - ((lines.length - 1) * lineHeight) / 2;
    for (let i = 0; i < lines.length; i++) {
      ctx.fillText(lines[i], w / 2, startY + i * lineHeight);
    }

    // Date range
    ctx.font = `32px ${fontFamily}`;
    ctx.globalAlpha = 0.7;
    ctx.fillText(dateRange, w / 2, h - 120);

    // Watermark
    ctx.font = `24px ${fontFamily}`;
    ctx.globalAlpha = 0.5;
    ctx.textAlign = "right";
    ctx.fillText("sgtoday.sg", w - 40, h - 40);
  });

  return compositeOnBase(base, [{ input: textLayer }]);
}

export async function createEventSlide(
  platform: Platform,
  index: number,
  total: number,
  title: string,
  venue: string,
  time: string,
  price: string,
  eventImageBuffer: Buffer | null,
  gradientColors: [string, string],
  categoryEmoji: string,
): Promise<Buffer> {
  const { width, height } = PLATFORM_DIMENSIONS[platform];
  const imageHeight = Math.round(height * 0.6);
  const panelHeight = height - imageHeight;

  // Top: event image or gradient
  let topPart: Buffer;
  if (eventImageBuffer) {
    topPart = await sharp(eventImageBuffer).resize(width, imageHeight, { fit: "cover" }).toBuffer();
  } else {
    const gradBuf = await createGradientBuffer(
      width,
      imageHeight,
      gradientColors[0],
      gradientColors[1],
    );
    const emojiLayer = renderText(width, imageHeight, (ctx, w, h) => {
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.font = "120px sans-serif";
      ctx.globalAlpha = 0.2;
      ctx.fillText(categoryEmoji, w / 2, h / 2);
    });
    topPart = await compositeOnBase(gradBuf, [{ input: emojiLayer }]);
  }

  // Bottom: white panel with text
  const panelBase = await sharp({
    create: {
      width,
      height: panelHeight,
      channels: 4,
      background: { r: 255, g: 255, b: 255, alpha: 1 },
    },
  })
    .png()
    .toBuffer();

  const fontFamily = platform === "rednote" ? "Noto Sans CJK SC, sans-serif" : "Outfit, sans-serif";
  const panelText = renderText(width, panelHeight, (ctx, w) => {
    ctx.fillStyle = "#1a1a1a";
    ctx.textAlign = "left";

    ctx.font = `bold 44px ${fontFamily}`;
    const lines = wrapText(ctx, title, w - 100);
    for (let i = 0; i < Math.min(lines.length, 2); i++) {
      ctx.fillText(lines[i], 50, 70 + i * 56);
    }

    ctx.font = `32px ${fontFamily}`;
    ctx.fillStyle = "#666";
    const infoY = 70 + Math.min(lines.length, 2) * 56 + 30;
    ctx.fillText(`📍 ${venue}`, 50, infoY);
    ctx.fillText(`🕐 ${time}`, 50, infoY + 48);
    ctx.fillText(`💰 ${price}`, 50, infoY + 96);
  });

  const panelFinal = await compositeOnBase(panelBase, [{ input: panelText }]);

  // Number badge
  const badgeLayer = renderText(width, height, (ctx) => {
    ctx.fillStyle = BRAND_ORANGE;
    ctx.beginPath();
    ctx.arc(60, 60, 32, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "white";
    ctx.font = "bold 22px sans-serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(`${index}/${total}`, 60, 60);
  });

  // Compose: top image + bottom panel + badge
  const combined = await sharp({
    create: { width, height, channels: 4, background: { r: 255, g: 255, b: 255, alpha: 1 } },
  })
    .png()
    .toBuffer();

  return compositeOnBase(combined, [
    { input: topPart, top: 0, left: 0 },
    { input: panelFinal, top: imageHeight, left: 0 },
    { input: badgeLayer, top: 0, left: 0 },
  ]);
}

export async function createCtaImage(platform: Platform): Promise<Buffer> {
  const { width, height } = PLATFORM_DIMENSIONS[platform];
  const base = await createGradientBuffer(width, height, BRAND_ORANGE, BRAND_ORANGE_LIGHT);

  const isRednote = platform === "rednote";
  const fontFamily = isRednote ? "Noto Sans CJK SC, sans-serif" : "Outfit, sans-serif";
  const ctaLine1 = isRednote ? "收藏这篇笔记！" : "Save this post!";
  const ctaLine2 = isRednote ? "关注 @SGToday" : "Follow @sgtoday.sg";
  const urlLine = isRednote ? "更多活动 👉 sgtoday.sg" : "More events → sgtoday.sg";

  const textLayer = renderText(width, height, (ctx, w, h) => {
    ctx.fillStyle = "white";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";

    ctx.font = `bold 64px ${fontFamily}`;
    ctx.fillText(ctaLine1, w / 2, h / 2 - 80);

    ctx.font = `48px ${fontFamily}`;
    ctx.fillText(ctaLine2, w / 2, h / 2 + 20);

    ctx.font = `36px ${fontFamily}`;
    ctx.globalAlpha = 0.85;
    ctx.fillText(urlLine, w / 2, h / 2 + 120);
  });

  return compositeOnBase(base, [{ input: textLayer }]);
}
