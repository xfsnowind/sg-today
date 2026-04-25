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

// --- Strip emoji (canvas can't render them) ---

function stripEmoji(text: string): string {
  return text
    .replace(
      /[\u{1F600}-\u{1F64F}\u{1F300}-\u{1F5FF}\u{1F680}-\u{1F6FF}\u{1F1E0}-\u{1F1FF}\u{2600}-\u{27BF}\u{FE00}-\u{FE0F}\u{1F900}-\u{1F9FF}\u{1FA00}-\u{1FA6F}\u{1FA70}-\u{1FAFF}\u{2702}-\u{27B0}\u{200D}\u{20E3}\u{FE0F}]/gu,
      "",
    )
    .replace(/\s{2,}/g, " ")
    .trim();
}

// --- Word wrap helper ---

function wrapText(
  ctx: ReturnType<ReturnType<typeof createCanvas>["getContext"]>,
  text: string,
  maxWidth: number,
): string[] {
  // Split into segments: CJK characters are individually wrappable,
  // Latin words wrap at spaces/hyphens to avoid mid-word breaks.
  const segments: string[] = [];
  // Match runs of CJK chars individually, or runs of non-CJK (latin words/spaces)
  const regex =
    /([\u4e00-\u9fff\u3000-\u303f\uff00-\uffef])|([^\u4e00-\u9fff\u3000-\u303f\uff00-\uffef]+)/g;
  let match;
  while ((match = regex.exec(text)) !== null) {
    if (match[1]) {
      // Single CJK character
      segments.push(match[1]);
    } else {
      // Latin text: split at spaces but keep spaces attached to preceding word
      const words = match[2].split(/(?<=\s)/);
      segments.push(...words);
    }
  }

  const lines: string[] = [];
  let currentLine = "";

  for (const segment of segments) {
    const testLine = currentLine + segment;
    const metrics = ctx.measureText(testLine);
    if (metrics.width > maxWidth && currentLine.length > 0) {
      lines.push(currentLine.trimEnd());
      currentLine = segment.trimStart();
    } else {
      currentLine = testLine;
    }
  }
  if (currentLine.trim()) lines.push(currentLine.trimEnd());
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

    const lines = wrapText(ctx, stripEmoji(title), w - 120);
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
  _categoryEmoji: string,
): Promise<Buffer> {
  const { width, height } = PLATFORM_DIMENSIONS[platform];
  const cardMargin = 40;
  const cardWidth = width - cardMargin * 2;
  const cardHeight = platform === "rednote" ? 340 : 320;
  const cardTop = height - cardHeight - cardMargin;
  const cardRadius = 24;
  const fontFamily = platform === "rednote" ? "Noto Sans CJK SC, sans-serif" : "Outfit, sans-serif";

  // Layer 0: Full-bleed event image (or gradient fallback)
  // For landscape images (aspect ratio > 1.3), use blurred background + centered original
  // to avoid heavy cropping that makes the image unrecognizable.
  let fullImage: Buffer;
  if (eventImageBuffer) {
    const meta = await sharp(eventImageBuffer).metadata();
    const srcW = meta.width ?? width;
    const srcH = meta.height ?? height;
    const isLandscape = srcW / srcH > 1.3;

    if (isLandscape) {
      // Blurred full-bleed background
      const blurBg = await sharp(eventImageBuffer)
        .resize(width, height, { fit: "cover" })
        .blur(30)
        .toBuffer();
      const darkOverlay = await sharp({
        create: { width, height, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0.3 } },
      })
        .png()
        .toBuffer();
      // Original image fitted inside canvas (with padding for the card area)
      const fitHeight = cardTop - 40; // leave space above card
      const fitted = await sharp(eventImageBuffer)
        .resize(width - 80, fitHeight, { fit: "inside" })
        .toBuffer();
      const fittedMeta = await sharp(fitted).metadata();
      const fittedW = fittedMeta.width ?? 0;
      const fittedH = fittedMeta.height ?? 0;
      const offsetLeft = Math.round((width - fittedW) / 2);
      const offsetTop = Math.round((cardTop - fittedH) / 2);
      fullImage = await compositeOnBase(blurBg, [
        { input: darkOverlay },
        { input: fitted, top: offsetTop, left: offsetLeft },
      ]);
    } else {
      fullImage = await sharp(eventImageBuffer).resize(width, height, { fit: "cover" }).toBuffer();
    }
  } else {
    fullImage = await createGradientBuffer(width, height, gradientColors[0], gradientColors[1]);
  }

  // Layer 1: Bottom gradient scrim (transparent → dark)
  const scrimHeight = Math.round(height / 2);
  const scrimLayer = renderText(width, scrimHeight, (ctx, w, h) => {
    const gradient = ctx.createLinearGradient(0, 0, 0, h);
    gradient.addColorStop(0, "rgba(0, 0, 0, 0)");
    gradient.addColorStop(1, "rgba(0, 0, 0, 0.6)");
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, w, h);
  });

  // Layer 2: Floating card with all text/shapes
  const cardLayer = renderText(cardWidth, cardHeight, (ctx, w, h) => {
    // Card background
    ctx.beginPath();
    ctx.roundRect(0, 0, w, h, cardRadius);
    ctx.fillStyle = "rgba(0, 0, 0, 0.72)";
    ctx.fill();

    // Left accent bar
    ctx.fillStyle = BRAND_ORANGE;
    ctx.fillRect(0, cardRadius, 5, h - cardRadius * 2);
    // Round the accent into the card corners
    ctx.beginPath();
    ctx.roundRect(0, 0, 5, h, [cardRadius, 0, 0, cardRadius]);
    ctx.fillStyle = BRAND_ORANGE;
    ctx.fill();

    // Number pill badge (top-right)
    const pillText = `${index}/${total}`;
    const pillW = 76;
    const pillH = 34;
    const pillX = w - pillW - 20;
    const pillY = 18;
    ctx.beginPath();
    ctx.roundRect(pillX, pillY, pillW, pillH, pillH / 2);
    ctx.fillStyle = BRAND_ORANGE;
    ctx.fill();
    ctx.fillStyle = "white";
    ctx.font = `bold 20px ${fontFamily}`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(pillText, pillX + pillW / 2, pillY + pillH / 2);

    // Title (max 2 lines)
    ctx.textAlign = "left";
    ctx.textBaseline = "top";
    ctx.fillStyle = "white";
    ctx.font = `bold 42px ${fontFamily}`;
    const cleanTitle = stripEmoji(title);
    const titleMaxW = w - 24 - 20 - pillW - 30; // left pad + right pad + pill area
    const lines = wrapText(ctx, cleanTitle, titleMaxW);
    const titleLines = lines.slice(0, 2);
    // Add ellipsis if truncated
    if (lines.length > 2) {
      titleLines[1] = titleLines[1].slice(0, -1) + "...";
    }
    const lineHeight = 54;
    for (let i = 0; i < titleLines.length; i++) {
      ctx.fillText(titleLines[i], 24, 20 + i * lineHeight);
    }

    // Divider line
    const dividerY = 20 + titleLines.length * lineHeight + 12;
    ctx.fillStyle = "rgba(255, 255, 255, 0.15)";
    ctx.fillRect(24, dividerY, w - 48, 1);

    // Info items with orange dot prefix
    const infoStartY = dividerY + 24;
    ctx.font = `30px ${fontFamily}`;
    ctx.textBaseline = "middle";

    const infoItems = [
      { label: venue, color: "rgba(255, 255, 255, 0.85)" },
      { label: time, color: "rgba(255, 255, 255, 0.85)" },
      { label: price, color: price === "Free" ? "#4ade80" : "rgba(255, 255, 255, 0.85)" },
    ];

    for (let i = 0; i < infoItems.length; i++) {
      const y = infoStartY + i * 42;
      // Orange dot
      ctx.beginPath();
      ctx.arc(36, y, 5, 0, Math.PI * 2);
      ctx.fillStyle = BRAND_ORANGE;
      ctx.fill();
      // Text
      ctx.fillStyle = infoItems[i].color;
      ctx.fillText(infoItems[i].label, 52, y);
    }

    // Watermark
    ctx.font = `18px ${fontFamily}`;
    ctx.fillStyle = "rgba(255, 255, 255, 0.35)";
    ctx.textAlign = "right";
    ctx.textBaseline = "bottom";
    ctx.fillText("sgtoday.sg", w - 20, h - 14);
  });

  // Composite: full image → scrim → floating card
  return compositeOnBase(fullImage, [
    { input: scrimLayer, top: height - scrimHeight, left: 0 },
    { input: cardLayer, top: cardTop, left: cardMargin },
  ]);
}

export async function createCtaImage(platform: Platform): Promise<Buffer> {
  const { width, height } = PLATFORM_DIMENSIONS[platform];
  const base = await createGradientBuffer(width, height, BRAND_ORANGE, BRAND_ORANGE_LIGHT);

  const isRednote = platform === "rednote";
  const fontFamily = isRednote ? "Noto Sans CJK SC, sans-serif" : "Outfit, sans-serif";
  const ctaLine1 = isRednote ? "收藏这篇笔记！" : "Save this post!";
  const ctaLine2 = isRednote ? "关注 @SGToday" : "Follow @sgtoday.sg";
  const urlLine = "更多活动 → sgtoday.sg";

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
