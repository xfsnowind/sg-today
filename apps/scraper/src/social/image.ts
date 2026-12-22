import sharp from "sharp";
import { createCanvas, loadImage } from "@napi-rs/canvas";
import { mkdirSync, existsSync } from "node:fs";
import type { Platform } from "./types.js";
import { PLATFORM_DIMENSIONS, BRAND_ORANGE, BRAND_ORANGE_LIGHT } from "./types.js";
import { unescapeHtml } from "./image-enricher.js";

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

/**
 * Whether the bytes start like a JPEG, PNG, GIF, WebP, AVIF, TIFF or SVG. Decided
 * on the bytes, not the content-type: sharp sniffs the bytes too, and some CDNs
 * send a real image as application/octet-stream or with no content-type at all
 * (#347).
 */
function looksLikeImage(b: Buffer): boolean {
  const ascii = (from: number, to: number) => b.toString("latin1", from, to);
  return (
    (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) ||
    ascii(0, 8) === "\x89PNG\r\n\x1a\n" ||
    ascii(0, 4) === "GIF8" ||
    (ascii(0, 4) === "RIFF" && ascii(8, 12) === "WEBP") ||
    ascii(0, 4) === "II*\0" ||
    ascii(0, 4) === "MM\0*" ||
    isAvif(b) ||
    isSvg(ascii(0, 4096))
  );
}

/**
 * An ISO-BMFF `ftyp` box naming `avif`/`avis` as its major brand or as one of its
 * compatible brands: many encoders write major brand `mif1`/`miaf` and list
 * `avif` only among the compatible ones.
 */
function isAvif(b: Buffer): boolean {
  if (b.length < 16 || b.toString("latin1", 4, 8) !== "ftyp") return false;
  const end = Math.min(b.readUInt32BE(0), b.length);
  // Major brand at 8, minor version at 12, compatible brands from 16.
  for (let at = 8; at + 4 <= end; at += at === 8 ? 8 : 4) {
    const brand = b.toString("latin1", at, at + 4);
    if (brand === "avif" || brand === "avis") return true;
  }
  return false;
}

/**
 * An SVG document: after an optional BOM and XML declaration, then whitespace,
 * comments and an SVG doctype, the first element is `<svg`. An HTML page (a soft 404 or a
 * bot challenge) starts with `<!DOCTYPE html>` or `<html>` instead, even when it
 * carries an inline `<svg>` further down.
 */
function isSvg(head: string): boolean {
  // XML allows the declaration only at the very start (after a BOM).
  let rest = head.replace(/^(?:\xef\xbb\xbf)?(?:<\?xml[^>]*\?>)?/, "");
  for (;;) {
    rest = rest.trimStart();
    const prolog = /^(?:<!--[\s\S]*?-->|<!DOCTYPE\s+svg\b[^>]*>)/i.exec(rest);
    if (!prolog) break;
    rest = rest.slice(prolog[0].length);
  }
  return /^<svg[\s>/]/.test(rest);
}

export async function downloadImage(url: string): Promise<Buffer | null> {
  if (!url) return null;
  try {
    // Some sources store the URL HTML-escaped (esplanade: "&amp;hash=…" → 404).
    const res = await fetch(unescapeHtml(url), {
      signal: AbortSignal.timeout(10_000),
      headers: { "User-Agent": "SGToday/1.0" },
    });
    if (!res.ok) return null;
    const buf = Buffer.from(await res.arrayBuffer());
    if (!looksLikeImage(buf)) {
      // A soft 404, a bot-challenge page, a CMS answering with its home page.
      const type = res.headers.get("content-type") ?? "no content-type";
      console.warn(`  ✗ ${url}: ${res.status} ${type} (${buf.length} bytes) is not an image`);
      return null;
    }
    return buf;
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

// --- Strip emoji + decode common HTML entities (canvas can't render emoji) ---

const HTML_ENTITIES: Record<string, string> = {
  "&amp;": "&",
  "&lt;": "<",
  "&gt;": ">",
  "&quot;": '"',
  "&apos;": "'",
  "&nbsp;": " ",
  "&#39;": "'",
  "&hellip;": "…",
  "&mdash;": "—",
  "&ndash;": "–",
};

function decodeHtmlEntities(text: string): string {
  return text.replace(
    /&(amp|lt|gt|quot|apos|nbsp|#39|hellip|mdash|ndash);/g,
    (m) => HTML_ENTITIES[m] ?? m,
  );
}

function stripEmoji(text: string): string {
  return decodeHtmlEntities(text)
    .replace(
      /[\u{1F600}-\u{1F64F}\u{1F300}-\u{1F5FF}\u{1F680}-\u{1F6FF}\u{1F1E0}-\u{1F1FF}\u{2600}-\u{27BF}\u{FE00}-\u{FE0F}\u{1F900}-\u{1F9FF}\u{1FA00}-\u{1FA6F}\u{1FA70}-\u{1FAFF}\u{2702}-\u{27B0}\u{200D}\u{20E3}\u{FE0F}]/gu,
      "",
    )
    .replace(/\s{2,}/g, " ")
    .trim();
}

// --- Letter-spaced text (canvas has no letter-spacing prop) ---

function drawSpacedText(
  ctx: ReturnType<ReturnType<typeof createCanvas>["getContext"]>,
  text: string,
  x: number,
  y: number,
  spacing: number,
): void {
  let cursor = x;
  for (const ch of text) {
    ctx.fillText(ch, cursor, y);
    cursor += ctx.measureText(ch).width + spacing;
  }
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

  const fontFamily =
    platform === "rednote"
      ? '"Hiragino Sans GB", "Heiti TC", "Noto Sans CJK SC", sans-serif'
      : 'Outfit, "Hiragino Sans GB", "Heiti TC", "Noto Sans CJK SC", sans-serif';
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

// --- Editorial-style image card: white-framed rounded image w/ shadow ---

async function renderImageCard(
  imageBuffer: Buffer,
  maxW: number,
  maxH: number,
): Promise<{ buffer: Buffer; width: number; height: number }> {
  // Card is sized to the image's aspect ratio (within the available box) so
  // the white frame wraps the image tightly — no cream/matte dead space
  // inside the card.
  const img = await loadImage(imageBuffer);
  const imgRatio = img.width / img.height;

  const frame = 14;
  const innerMaxW = maxW - frame * 2;
  const innerMaxH = maxH - frame * 2;
  const boxRatio = innerMaxW / innerMaxH;

  let innerW: number, innerH: number;
  if (imgRatio > boxRatio) {
    innerW = innerMaxW;
    innerH = innerW / imgRatio;
  } else {
    innerH = innerMaxH;
    innerW = innerH * imgRatio;
  }
  innerW = Math.round(innerW);
  innerH = Math.round(innerH);
  const cardW = innerW + frame * 2;
  const cardH = innerH + frame * 2;

  // Add shadow margin so the drop shadow doesn't clip at bottom/right
  const shadowMargin = 24;
  const totalW = cardW + shadowMargin;
  const totalH = cardH + shadowMargin;
  const canvas = createCanvas(totalW, totalH);
  const ctx = canvas.getContext("2d");

  const corner = 28;
  // Soft drop shadow — multi-layer fake (canvas shadowBlur is unreliable here)
  for (let i = 6; i >= 0; i--) {
    ctx.fillStyle = `rgba(0,0,0,${0.04 + i * 0.012})`;
    ctx.beginPath();
    ctx.roundRect(8 + i, 12 + i, cardW - i * 1.5, cardH - i * 1.5, corner);
    ctx.fill();
  }

  // White frame
  ctx.fillStyle = "white";
  ctx.beginPath();
  ctx.roundRect(0, 0, cardW, cardH, corner);
  ctx.fill();

  // Inner clip + image (fills the inner box exactly — no gap)
  const innerCorner = corner - 8;
  ctx.save();
  ctx.beginPath();
  ctx.roundRect(frame, frame, innerW, innerH, innerCorner);
  ctx.clip();
  ctx.drawImage(img, frame, frame, innerW, innerH);
  ctx.restore();

  return {
    buffer: Buffer.from(canvas.toBuffer("image/png")),
    width: totalW,
    height: totalH,
  };
}

const CATEGORY_LABELS_EN: Record<string, string> = {
  music: "MUSIC",
  food: "FOOD",
  arts: "ARTS",
  sports: "SPORTS",
  family: "FAMILY",
  free: "FREE",
  workshops: "WORKSHOP",
  others: "EVENT",
};

const CATEGORY_LABELS_ZH: Record<string, string> = {
  music: "音乐演出",
  food: "美食",
  arts: "艺术",
  sports: "运动",
  family: "亲子",
  free: "免费",
  workshops: "工作坊",
  others: "活动",
};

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
  categoryKey?: string,
): Promise<Buffer> {
  // Design intent (rev 3 — editorial):
  // 1. Source image is wrapped in a white-framed rounded "card" with a soft
  //    drop shadow so it reads as a deliberate object on the page, not a
  //    floating fragment. Image is fit-inside (never cropped).
  // 2. Top has a floating index badge + category pill — magazine-page corner
  //    accents rather than a full coloured band.
  // 3. Halo around the card uses a saturated, darkened version of the same
  //    image plus a low-contrast dot pattern so dead space reads as texture,
  //    not emptiness.
  // 4. Bottom card has an L-shape orange accent and an outlined price chip
  //    so the meta row has rhythm.
  const { width, height } = PLATFORM_DIMENSIONS[platform];
  const cardHeight = platform === "rednote" ? 290 : 270;
  const cardTop = height - cardHeight;
  const fontFamily =
    platform === "rednote"
      ? '"Hiragino Sans GB", "Heiti TC", "Noto Sans CJK SC", sans-serif'
      : 'Outfit, "Hiragino Sans GB", "Heiti TC", "Noto Sans CJK SC", sans-serif';

  // --- Layer 0: blurred bg ---
  // Always composite a dark tint on top so light-coloured source images don't
  // produce a washed-out, low-contrast slide. Combined w/ the brightness:0.55
  // modulate it gives every slide a consistent moody feel that lets the
  // white-framed image card stand out.
  let baseBg: Buffer;
  if (eventImageBuffer) {
    const blurred = await sharp(eventImageBuffer)
      .resize(width, height, { fit: "cover" })
      .blur(45)
      .modulate({ saturation: 1.3, brightness: 0.55 })
      .toBuffer();
    const tint = await sharp({
      create: {
        width,
        height,
        channels: 4,
        background: { r: 12, g: 14, b: 22, alpha: 0.42 },
      },
    })
      .png()
      .toBuffer();
    baseBg = await compositeOnBase(blurred, [{ input: tint }]);
  } else {
    baseBg = await createGradientBuffer(width, height, gradientColors[0], gradientColors[1]);
  }

  const overlays: Array<{ input: Buffer; top: number; left: number }> = [];

  // --- Layer 1: decorative pattern in the halo. The image card sits in the
  // upper ⅔ of the canvas — the halo around it is a blurred dark wash that
  // would otherwise read as empty. We sprinkle dots, a brand-orange corner
  // ribbon (top-left), and a hairline grid in the upper-right to give the
  // negative space a bit of editorial texture (no text labels).
  const dotsLayer = renderText(width, height, (ctx, w, _h) => {
    // White pin-prick dots — gentle texture, not noise.
    ctx.globalAlpha = 0.18;
    ctx.fillStyle = "white";
    const dots = [
      { x: 80, y: 240, r: 4 },
      { x: w - 100, y: 280, r: 6 },
      { x: 200, y: 380, r: 3 },
      { x: w - 70, y: 580, r: 4 },
      { x: 60, y: 760, r: 5 },
      { x: w / 2 - 200, y: 920, r: 3 },
      { x: w - 180, y: 980, r: 4 },
      { x: 140, y: 1140, r: 3 },
      { x: w - 60, y: 1180, r: 5 },
      { x: w / 2 + 40, y: 200, r: 3 },
    ];
    for (const d of dots) {
      ctx.beginPath();
      ctx.arc(d.x, d.y, d.r, 0, Math.PI * 2);
      ctx.fill();
    }

    // Brand-orange corner ribbon (top-left): two diagonal bars suggesting a
    // page-corner fold. Visible against the dark halo without dominating.
    ctx.globalAlpha = 0.85;
    ctx.fillStyle = BRAND_ORANGE;
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(120, 0);
    ctx.lineTo(0, 120);
    ctx.closePath();
    ctx.fill();
    ctx.globalAlpha = 0.45;
    ctx.beginPath();
    ctx.moveTo(0, 30);
    ctx.lineTo(150, 0);
    ctx.lineTo(180, 0);
    ctx.lineTo(0, 60);
    ctx.closePath();
    ctx.fill();

    // Top-right hairline grid (issue header texture).
    ctx.globalAlpha = 0.22;
    ctx.strokeStyle = "white";
    ctx.lineWidth = 1;
    for (let i = 0; i < 4; i++) {
      ctx.beginPath();
      ctx.moveTo(w - 220 + i * 50, 30);
      ctx.lineTo(w - 220 + i * 50, 110);
      ctx.stroke();
    }
    for (let i = 0; i < 3; i++) {
      ctx.beginPath();
      ctx.moveTo(w - 230, 30 + i * 30);
      ctx.lineTo(w - 30, 30 + i * 30);
      ctx.stroke();
    }

    // Brand-orange micro accents along the halo edges.
    ctx.globalAlpha = 0.6;
    ctx.fillStyle = BRAND_ORANGE;
    const accents = [
      { x: 100, y: 1080, r: 5 },
      { x: w - 240, y: 230, r: 4 },
      { x: 320, y: 1040, r: 3 },
      { x: w - 80, y: 1100, r: 4 },
      { x: 50, y: 540, r: 3 },
    ];
    for (const a of accents) {
      ctx.beginPath();
      ctx.arc(a.x, a.y, a.r, 0, Math.PI * 2);
      ctx.fill();
    }
  });
  overlays.push({ input: dotsLayer, top: 0, left: 0 });

  // --- Layer 2: image card (sized tightly to image aspect ratio) ---
  if (eventImageBuffer) {
    const margin = 50;
    const cardAreaTop = 60;
    const cardAreaBottom = cardTop - 30;
    const imageBoxW = width - margin * 2;
    const imageBoxH = cardAreaBottom - cardAreaTop;

    const card = await renderImageCard(eventImageBuffer, imageBoxW, imageBoxH);
    const left = margin + Math.round((imageBoxW - card.width) / 2);
    const top = cardAreaTop + Math.round((imageBoxH - card.height) / 2);
    overlays.push({ input: card.buffer, top, left });
  }

  // --- Layer 4: bottom info card (magazine editorial) ---
  const cardLayer = renderText(width, cardHeight, (ctx, w, h) => {
    // Card body
    ctx.fillStyle = "#0F1119";
    ctx.fillRect(0, 0, w, h);

    // Top brand-orange seam (full-width, 5px) — visually couples card to image
    ctx.fillStyle = BRAND_ORANGE;
    ctx.fillRect(0, 0, w, 5);

    const padL = 44;
    const padR = 44;

    // --- Eyebrow row: orange short bar + uppercase kicker (left) + index (right)
    // Weekday lives in the time row; we deliberately keep the kicker to just
    // the category so the day-of-week isn't repeated.
    const eyebrowTop = 32;
    const labelMap = platform === "rednote" ? CATEGORY_LABELS_ZH : CATEGORY_LABELS_EN;
    const catLabel = labelMap[categoryKey ?? "others"] ?? "";
    const kicker = catLabel || (platform === "rednote" ? "活动" : "EVENT");

    // Short orange bar
    const barW = 32;
    const barH = 4;
    ctx.fillStyle = BRAND_ORANGE;
    ctx.fillRect(padL, eyebrowTop + 8, barW, barH);

    ctx.textAlign = "left";
    ctx.textBaseline = "alphabetic";
    ctx.font = `bold 18px ${fontFamily}`;
    ctx.fillStyle = BRAND_ORANGE;
    // Letter-spacing fake: draw chars one at a time with extra px between them
    drawSpacedText(ctx, kicker, padL + barW + 14, eyebrowTop + 16, 2);

    // --- Title — big, bold, max 2 lines
    ctx.textAlign = "left";
    ctx.textBaseline = "top";
    ctx.fillStyle = "white";
    const titleSize = platform === "rednote" ? 46 : 44;
    ctx.font = `bold ${titleSize}px ${fontFamily}`;
    const titleMaxW = w - padL - padR;
    const lines = wrapText(ctx, stripEmoji(title), titleMaxW);
    const titleLines = lines.slice(0, 2);
    if (lines.length > 2) titleLines[1] = titleLines[1].slice(0, -1) + "…";
    const titleLineHeight = titleSize + 8;
    const titleTop = eyebrowTop + 38;
    for (let i = 0; i < titleLines.length; i++) {
      ctx.fillText(titleLines[i], padL, titleTop + i * titleLineHeight);
    }

    // --- Bottom row: time + venue (left) and big price (right, bold colored)
    const rowY = titleTop + titleLines.length * titleLineHeight + 26;
    ctx.textBaseline = "middle";

    // Big price text (no chip) — bold colored magazine-style
    const isFree = price === "Free";
    const priceColor = isFree ? "#22c55e" : BRAND_ORANGE;
    const priceText = isFree && platform === "rednote" ? "免费" : price;
    const priceFontSize = platform === "rednote" ? 38 : 36;
    ctx.font = `900 ${priceFontSize}px ${fontFamily}`;
    ctx.textAlign = "right";
    ctx.fillStyle = priceColor;
    const priceY = rowY + priceFontSize / 2 - 8;
    ctx.fillText(priceText, w - padR, priceY);
    const priceW = ctx.measureText(priceText).width;
    // Underline accent under the price
    ctx.fillStyle = priceColor;
    ctx.fillRect(w - padR - priceW, priceY + priceFontSize / 2 + 2, priceW, 3);

    // Time + venue, left side — bumped from 24→30px.
    ctx.textAlign = "left";
    ctx.font = `600 30px ${fontFamily}`;
    ctx.fillStyle = "rgba(255,255,255,0.95)";
    ctx.fillText(time, padL, priceY);
    const timeW = ctx.measureText(time).width;
    let cursorX = padL + timeW;
    if (venue && venue !== "Singapore") {
      const sepGap = 18;
      ctx.fillStyle = "rgba(255,255,255,0.35)";
      ctx.beginPath();
      ctx.arc(cursorX + sepGap / 2, priceY, 3, 0, Math.PI * 2);
      ctx.fill();
      cursorX += sepGap;
      ctx.fillStyle = "rgba(255,255,255,0.65)";
      const maxVenueW = w - padR - priceW - 32 - cursorX;
      let venueText = venue;
      if (ctx.measureText(venueText).width > maxVenueW) {
        while (venueText.length > 4 && ctx.measureText(venueText + "…").width > maxVenueW) {
          venueText = venueText.slice(0, -1);
        }
        venueText += "…";
      }
      ctx.fillText(venueText, cursorX, priceY);
    }

    // CTA pill — brand-coloured chip with arrow telling the user where
    // to go. Replaces the old subdued watermark.
    const ctaText = "sgtoday.sg →";
    ctx.font = `800 26px ${fontFamily}`;
    ctx.textAlign = "left";
    ctx.textBaseline = "middle";
    const ctaW = ctx.measureText(ctaText).width;
    const padX = 18;
    const padY = 12;
    const chipW = ctaW + padX * 2;
    const chipH = 26 + padY * 2;
    const chipX = w - 28 - chipW;
    const chipY = h - 24 - chipH;
    ctx.fillStyle = BRAND_ORANGE;
    ctx.beginPath();
    ctx.roundRect(chipX, chipY, chipW, chipH, chipH / 2);
    ctx.fill();
    ctx.fillStyle = "#ffffff";
    ctx.fillText(ctaText, chipX + padX, chipY + chipH / 2);
  });
  overlays.push({ input: cardLayer, top: cardTop, left: 0 });

  return compositeOnBase(baseBg, overlays);
}

export async function createCtaImage(platform: Platform): Promise<Buffer> {
  const { width, height } = PLATFORM_DIMENSIONS[platform];
  const base = await createGradientBuffer(width, height, BRAND_ORANGE, BRAND_ORANGE_LIGHT);

  const isRednote = platform === "rednote";
  const fontFamily = isRednote
    ? '"Hiragino Sans GB", "Heiti TC", "Noto Sans CJK SC", sans-serif'
    : 'Outfit, "Hiragino Sans GB", "Heiti TC", "Noto Sans CJK SC", sans-serif';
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
