// Image-driven palette derivation.
//
// Pipeline:
//   1. Downsample the base image to a 64×64 raw RGBA buffer (sharp).
//   2. For each pixel, convert RGB → HSL.
//   3. Vote into 12 hue bins (30° each), weighted by saturation × a
//      brightness-bandpass factor that suppresses near-black / near-white /
//      near-grey pixels (which carry no real colour signal).
//   4. The winning bin's mean RGB = brand colour.
//   5. closestPreset() finds the named preset whose brand sits nearest in
//      hue space — handy when callers prefer named presets to a raw hex.
//
// Why saturation-weighted, not naive "most frequent colour": tourism / event
// posters often have huge greyish skies, beige walls, or cream backgrounds
// that would dominate a histogram by area. Saturation weighting means a
// small but vivid focal element (a red lantern, a green bonsai, a hot-pink
// stage light) wins, which is what we want for the slide's accent colour.
import sharp from "sharp";
import type { LayoutPalette } from "./types.js";
import { PALETTES, type PaletteName } from "./palettes.js";

const BIN_COUNT = 12;
const BIN_DEGREES = 360 / BIN_COUNT;

// HSL conversion. Returns h ∈ [0,360), s ∈ [0,1], l ∈ [0,1].
function rgbToHsl(r: number, g: number, b: number): { h: number; s: number; l: number } {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const l = (max + min) / 2;
  let h = 0;
  let s = 0;
  if (max !== min) {
    const d = max - min;
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    switch (max) {
      case rn:
        h = ((gn - bn) / d + (gn < bn ? 6 : 0)) * 60;
        break;
      case gn:
        h = ((bn - rn) / d + 2) * 60;
        break;
      case bn:
        h = ((rn - gn) / d + 4) * 60;
        break;
    }
  }
  return { h, s, l };
}

function rgbToHex(r: number, g: number, b: number): string {
  const c = (n: number) =>
    Math.max(0, Math.min(255, Math.round(n)))
      .toString(16)
      .padStart(2, "0");
  return `#${c(r)}${c(g)}${c(b)}`;
}

function hexToHsl(hex: string): { h: number; s: number; l: number } {
  const n = parseInt(hex.replace("#", ""), 16);
  return rgbToHsl((n >> 16) & 255, (n >> 8) & 255, n & 255);
}

// Bandpass: 1.0 around mid-lightness, falls off near 0 (black) and 1 (white).
// Mid-saturated, mid-lit pixels carry the most chromatic signal.
function lightnessFactor(l: number): number {
  // Symmetric triangle peaking at l=0.5, zero at l<=0.1 and l>=0.9.
  if (l <= 0.1 || l >= 0.9) return 0;
  return 1 - Math.abs(l - 0.5) * 2.5;
}

export interface BrandFromImageOptions {
  // Minimum saturation to even consider a pixel — defaults to 0.18.
  minSaturation?: number;
  // Sample dimension. 64×64 is enough resolution while keeping the loop
  // cheap (~4k pixels). Bump to 128 for noisier bases if needed.
  sampleSize?: number;
}

export async function deriveBrandFromImage(
  base: Buffer,
  options: BrandFromImageOptions = {},
): Promise<string> {
  const minSat = options.minSaturation ?? 0.18;
  const sampleSize = options.sampleSize ?? 64;

  const { data, info } = await sharp(base)
    .resize(sampleSize, sampleSize, { fit: "cover" })
    .removeAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });

  const channels = info.channels; // 3 after removeAlpha
  const bins = new Array(BIN_COUNT).fill(null).map(() => ({
    weight: 0,
    rSum: 0,
    gSum: 0,
    bSum: 0,
    count: 0,
  }));

  for (let i = 0; i < data.length; i += channels) {
    const r = data[i];
    const g = data[i + 1];
    const b = data[i + 2];
    const { h, s, l } = rgbToHsl(r, g, b);
    if (s < minSat) continue;
    const lFactor = lightnessFactor(l);
    if (lFactor === 0) continue;
    const weight = s * lFactor;
    const bin = Math.min(BIN_COUNT - 1, Math.floor(h / BIN_DEGREES));
    bins[bin].weight += weight;
    bins[bin].rSum += r * weight;
    bins[bin].gSum += g * weight;
    bins[bin].bSum += b * weight;
    bins[bin].count++;
  }

  // If the image is essentially achromatic (all pixels failed the gates),
  // fall back to the brand orange — caller can still override.
  let bestIdx = 0;
  let bestWeight = 0;
  for (let i = 0; i < BIN_COUNT; i++) {
    if (bins[i].weight > bestWeight) {
      bestWeight = bins[i].weight;
      bestIdx = i;
    }
  }
  if (bestWeight === 0) return PALETTES.sunset.brand;

  const winner = bins[bestIdx];
  const r = winner.rSum / winner.weight;
  const g = winner.gSum / winner.weight;
  const b = winner.bSum / winner.weight;

  // Saturate slightly — the bin average tends to drift toward grey because
  // we're averaging across a 30° hue arc with mixed saturation. Pull toward
  // the bin's hue centre at full saturation.
  const { h, l } = rgbToHsl(r, g, b);
  const targetS = 0.7;
  const targetL = Math.max(0.35, Math.min(0.6, l));
  return hslToHex(h, targetS, targetL);
}

function hslToHex(h: number, s: number, l: number): string {
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
  const m = l - c / 2;
  let rp = 0;
  let gp = 0;
  let bp = 0;
  if (h < 60) {
    rp = c;
    gp = x;
  } else if (h < 120) {
    rp = x;
    gp = c;
  } else if (h < 180) {
    gp = c;
    bp = x;
  } else if (h < 240) {
    gp = x;
    bp = c;
  } else if (h < 300) {
    rp = x;
    bp = c;
  } else {
    rp = c;
    bp = x;
  }
  return rgbToHex((rp + m) * 255, (gp + m) * 255, (bp + m) * 255);
}

// Distance to each preset's brand. Combines hue distance (primary) with
// saturation distance (secondary), so e.g. soft pink lands on `pastel`
// rather than the much darker, EDM-leaning `neon`. Mono is excluded as a
// chromatic preset and is only chosen when the candidate is itself near-grey.
export function closestPreset(hex: string): PaletteName {
  const target = hexToHsl(hex);
  if (target.s < 0.12) return "mono";

  let best: PaletteName = "sunset";
  let bestDist = Infinity;
  for (const name of Object.keys(PALETTES) as PaletteName[]) {
    if (name === "mono") continue;
    const presetHsl = hexToHsl(PALETTES[name].brand);
    const dh = Math.abs(target.h - presetHsl.h);
    const hueDist = Math.min(dh, 360 - dh); // 0..180
    const satDist = Math.abs(target.s - presetHsl.s); // 0..1
    // Hue weighted ~3× saturation — hue families differ more than tone
    // within a family, but tone is still tie-breakingly important.
    const dist = hueDist + satDist * 60;
    if (dist < bestDist) {
      bestDist = dist;
      best = name;
    }
  }
  return best;
}

// Derive a full palette from the image:
//   - brand = the saturation-weighted dominant colour
//   - text / textMuted / paper / surface: copy from the closest preset so the
//     full slide stays internally coherent (paper/surface palette tones don't
//     fight the new brand colour).
export async function derivePaletteFromImage(
  base: Buffer,
  options: BrandFromImageOptions = {},
): Promise<{ palette: LayoutPalette; preset: PaletteName; brand: string }> {
  const brand = await deriveBrandFromImage(base, options);
  const preset = closestPreset(brand);
  const palette: LayoutPalette = { ...PALETTES[preset], brand };
  return { palette, preset, brand };
}
