// Content-aware image fitting.
//
// `cover` (the sharp default we used everywhere previously) crops the image
// to fill the box, which is great for photos that have empty sky/floor at
// the edges and disastrous for promotional posters where every edge carries
// meaning ("Blooming Together", date, sponsor logos, ticket pricing).
//
// `analyzeImageContent` looks at the pixel band that *would* be cropped
// under cover-fit and asks: is anything important in it? It samples a tiny
// thumbnail, identifies the image's background colour from the four corners,
// then measures what fraction of the would-be-cropped band differs
// meaningfully from that background. Below a threshold → cover is safe.
// Above → fall back to contain so the full image is preserved with paper
// letterboxing.
//
// fitImage applies the recommendation. Caller can force `cover` or
// `contain` via opts.fit when a layout intentionally needs one (e.g.
// collage's circular cutout, grid's 4-up varied crops).
import sharp from "sharp";
import type { LayoutPalette } from "./types.js";

const SAMPLE_DIM = 32;
// Two pixels count as "the same colour" if their RGB Manhattan distance is
// under this — generous enough to absorb JPEG noise, tight enough to flag
// real content like text or logos.
const BG_COLOUR_TOLERANCE = 80;
// How much of the image's surface area cover-fit would cut. When the source
// is roughly the slide ratio we'd lose almost nothing under cover, so the
// content threshold can be loose. When it's much wider/taller than the
// slide we'd lose half the image to cropping — only allow cover when the
// edges are essentially empty.
function densityThresholdForCropFraction(cropFraction: number): number {
  // cropFraction 0.0 (square-ish) → 0.6 (very lax)
  // cropFraction 0.3 (typical 2:1 photo on portrait slide) → 0.35
  // cropFraction 0.5 (extreme) → 0.20
  if (cropFraction <= 0.05) return 0.6;
  if (cropFraction >= 0.5) return 0.2;
  return 0.6 - (cropFraction - 0.05) * (0.4 / 0.45);
}

export interface ImageContentReport {
  recommendedFit: "cover" | "contain";
  edgeContentDensity: number;
  backgroundHex: string;
  imageRatio: number;
  cropAxis: "horizontal" | "vertical" | "none";
}

interface PixelRGB {
  r: number;
  g: number;
  b: number;
}

function readPixel(data: Buffer, channels: number, x: number, y: number, w: number): PixelRGB {
  const i = (y * w + x) * channels;
  return { r: data[i], g: data[i + 1], b: data[i + 2] };
}

function colourDistance(a: PixelRGB, b: PixelRGB): number {
  return Math.abs(a.r - b.r) + Math.abs(a.g - b.g) + Math.abs(a.b - b.b);
}

function rgbToHex(p: PixelRGB): string {
  const c = (n: number) =>
    Math.max(0, Math.min(255, Math.round(n)))
      .toString(16)
      .padStart(2, "0");
  return `#${c(p.r)}${c(p.g)}${c(p.b)}`;
}

export async function analyzeImageContent(
  base: Buffer,
  slideW: number,
  slideH: number,
): Promise<ImageContentReport> {
  // Resize image keeping its aspect ratio so the sample buffer reflects the
  // *original* edges (not pre-cropped). We can't use fit:cover here — we'd
  // be analyzing the very band we want to inspect.
  const meta = await sharp(base).metadata();
  const imgW = meta.width ?? SAMPLE_DIM;
  const imgH = meta.height ?? SAMPLE_DIM;
  const imageRatio = imgW / imgH;
  const slideRatio = slideW / slideH;

  // Sample at a small but proportional dim
  const sampleW = imageRatio >= 1 ? SAMPLE_DIM : Math.round(SAMPLE_DIM * imageRatio);
  const sampleH = imageRatio >= 1 ? Math.round(SAMPLE_DIM / imageRatio) : SAMPLE_DIM;
  const safeSampleW = Math.max(8, sampleW);
  const safeSampleH = Math.max(8, sampleH);

  const { data, info } = await sharp(base)
    .resize(safeSampleW, safeSampleH, { fit: "fill" })
    .removeAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  const w = info.width;
  const h = info.height;
  const c = info.channels;

  // Background colour from 4 corners (avg)
  const c1 = readPixel(data, c, 0, 0, w);
  const c2 = readPixel(data, c, w - 1, 0, w);
  const c3 = readPixel(data, c, 0, h - 1, w);
  const c4 = readPixel(data, c, w - 1, h - 1, w);
  const bg: PixelRGB = {
    r: Math.round((c1.r + c2.r + c3.r + c4.r) / 4),
    g: Math.round((c1.g + c2.g + c3.g + c4.g) / 4),
    b: Math.round((c1.b + c2.b + c3.b + c4.b) / 4),
  };

  // Determine which band cover-fit would crop. If image is wider than the
  // slide ratio (e.g. landscape photo on a portrait slide) → left+right
  // bands get cropped. If taller → top+bottom.
  let cropAxis: "horizontal" | "vertical" | "none" = "none";
  let bandPixels: PixelRGB[] = [];

  if (Math.abs(imageRatio - slideRatio) < 0.02) {
    // Aspect ratios are close — cover and contain produce nearly the same
    // result. Cover is safe.
    return {
      recommendedFit: "cover",
      edgeContentDensity: 0,
      backgroundHex: rgbToHex(bg),
      imageRatio,
      cropAxis: "none",
    };
  }

  // Heuristic gate before density analysis: when cover would crop more than
  // ~30% of the image surface, the loss is so dramatic that even
  // photographic bases come out feeling "cut wrong" (event-1 bonsai loses
  // most of its leaves; event-7 dog/boat trims the whole boat). Force
  // contain in those cases regardless of edge density.
  let cropFraction = 0;
  if (imageRatio > slideRatio) {
    // Wider than slide → cover crops left/right strips. Inspect
    // the leftmost + rightmost bands (~ (1 - slideRatio/imageRatio)/2 of width).
    cropAxis = "horizontal";
    cropFraction = (1 - slideRatio / imageRatio) / 2;
    const bandWidth = Math.max(1, Math.round(w * cropFraction));
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < bandWidth; x++) {
        bandPixels.push(readPixel(data, c, x, y, w));
        bandPixels.push(readPixel(data, c, w - 1 - x, y, w));
      }
    }
  } else {
    // Taller than slide → cover crops top/bottom strips.
    cropAxis = "vertical";
    cropFraction = (1 - imageRatio / slideRatio) / 2;
    const bandHeight = Math.max(1, Math.round(h * cropFraction));
    for (let y = 0; y < bandHeight; y++) {
      for (let x = 0; x < w; x++) {
        bandPixels.push(readPixel(data, c, x, y, w));
        bandPixels.push(readPixel(data, c, x, h - 1 - y, w));
      }
    }
  }

  // Density = fraction of band pixels that differ from bg by > tolerance
  let nonBgCount = 0;
  for (const p of bandPixels) {
    if (colourDistance(p, bg) > BG_COLOUR_TOLERANCE) nonBgCount++;
  }
  const density = bandPixels.length === 0 ? 0 : nonBgCount / bandPixels.length;

  // Hard gate first: if cover would crop > 30% per side, the user-perceived
  // loss is too high for any density decision to rescue.
  if (cropFraction > 0.3) {
    return {
      recommendedFit: "contain",
      edgeContentDensity: density,
      backgroundHex: rgbToHex(bg),
      imageRatio,
      cropAxis,
    };
  }

  const threshold = densityThresholdForCropFraction(cropFraction);

  return {
    recommendedFit: density < threshold ? "cover" : "contain",
    edgeContentDensity: density,
    backgroundHex: rgbToHex(bg),
    imageRatio,
    cropAxis,
  };
}

export interface FitImageOptions {
  // 2026-05-10: default flipped from "auto" → "contain". The user requested
  // that no source image ever be cropped — even when content-density
  // analysis judged the cropped band visually empty, edge-case posters
  // and group photos were still losing meaningful pixels. "auto" remains
  // available for callers that opt back in.
  fit?: "auto" | "cover" | "contain";
  // When contain is selected the letterbox is filled with this colour.
  // Defaults to palette.paper when palette is supplied; otherwise white.
  letterboxColour?: string;
  // How the contain letterbox is filled. "solid" (default) uses
  // letterboxColour / palette.paper. "blur" uses a darkened, heavily blurred
  // cover-fit of the same source as a backdrop — preserves the full image
  // (no edge crop) without leaving a flat-colour band that breaks
  // full-bleed-style layouts (block, overlay, whitespace, duotone, magazine,
  // quote, stamp).
  letterboxStyle?: "solid" | "blur";
}

export async function fitImage(
  base: Buffer,
  width: number,
  height: number,
  palette?: LayoutPalette,
  opts: FitImageOptions = {},
): Promise<Buffer> {
  let fit: "cover" | "contain";
  if (opts.fit === undefined) {
    fit = "contain";
  } else if (opts.fit === "auto") {
    const report = await analyzeImageContent(base, width, height);
    fit = report.recommendedFit;
  } else {
    fit = opts.fit;
  }

  if (fit === "cover") {
    return sharp(base).resize(width, height, { fit: "cover" }).toBuffer();
  }

  // contain branch.
  if (opts.letterboxStyle === "blur") {
    // Backdrop: cover-fit + heavy blur + darken so the focal contain'd image
    // pops off it. Same source means the colours stay coherent.
    const backdrop = await sharp(base)
      .resize(width, height, { fit: "cover" })
      .blur(40)
      .modulate({ brightness: 0.55, saturation: 1.1 })
      .toBuffer();
    // Foreground: contain with transparent letterbox so the backdrop shows.
    const fg = await sharp(base)
      .resize(width, height, {
        fit: "contain",
        background: { r: 0, g: 0, b: 0, alpha: 0 },
      })
      .png()
      .toBuffer();
    return sharp(backdrop)
      .composite([{ input: fg, top: 0, left: 0 }])
      .png()
      .toBuffer();
  }

  // contain: scale image inside the box, fill remainder with letterboxColour.
  const fillHex = opts.letterboxColour ?? palette?.paper ?? "#ffffff";
  return sharp(base)
    .resize(width, height, {
      fit: "contain",
      background: hexToBackground(fillHex),
    })
    .toBuffer();
}

function hexToBackground(hex: string): { r: number; g: number; b: number; alpha: number } {
  // Accept #rrggbb only — the layout palettes use solid hex strings.
  const clean = hex.replace("#", "");
  const n = parseInt(
    clean.length === 3
      ? clean
          .split("")
          .map((c) => c + c)
          .join("")
      : clean,
    16,
  );
  return {
    r: (n >> 16) & 255,
    g: (n >> 8) & 255,
    b: n & 255,
    alpha: 1,
  };
}
