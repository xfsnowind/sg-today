// Shared "Visit the website" CTA renderer.
//
// Every layout used to drop the brand URL as a small piece of plain text
// in a corner — easy to miss, didn't communicate "go here". This helper
// renders the URL as a pill-shaped chip with a brand-coloured fill, white
// text, and a trailing arrow → so the eye reads it as a clickable cue
// even on Instagram / Xiaohongshu where the carousel image isn't actually
// clickable.
//
// Two visual variants:
//   "pill"  — brand-fill pill + white text. Use on light / paper bg
//             (collage / polaroid / editorial / frame / tape / notebook /
//             clipping / magazine). Reads as a primary CTA button.
//   "ghost" — transparent bg, brand-coloured border + brand-coloured text.
//             Use on dark / photo bg (block / overlay / stamp / duotone /
//             whitespace / quote / ribbon). Reads as an outlined chip
//             without competing with the photo.
import type { SKRSContext2D } from "@napi-rs/canvas";
import type { LayoutPalette } from "./types.js";
import type { Platform } from "../types.js";

export interface CtaOptions {
  x: number;
  y: number; // baseline midpoint of the chip
  align: "left" | "right";
  palette: LayoutPalette;
  font: string;
  style?: "pill" | "ghost";
  /** Override label text. When omitted the helper picks a localised
   * default ("visit sgtoday.sg for more info" on instagram, "更多详情访问
   * sgtoday.sg" on rednote) — set this only if a layout deliberately
   * wants its own copy. */
  text?: string;
  /** Active platform. Drives the localised default text + arrow choice. */
  platform?: Platform;
  fontSize?: number;
  /** Override the chip fill / border colour. Defaults to palette.brand. */
  accent?: string;
  /** Override the text colour on a `pill`. Defaults to white for fill
   * styles, palette.brand for ghost. */
  textColour?: string;
}

/** Localised default text. Exposed so layouts that render their own
 * stand-alone CTA mark (no chip) can stay in sync. */
export function defaultCtaText(platform: Platform | undefined): string {
  return platform === "rednote" ? "更多详情访问 sgtoday.sg" : "visit sgtoday.sg for more info";
}

export function drawBrandCta(c2d: SKRSContext2D, opts: CtaOptions): void {
  const text = opts.text ?? defaultCtaText(opts.platform);
  const fontSize = opts.fontSize ?? 24;
  const style = opts.style ?? "pill";
  const accent = opts.accent ?? opts.palette.brand;
  const arrow = " →";
  const label = text + arrow;

  c2d.save();
  c2d.font = `800 ${fontSize}px ${opts.font}`;
  c2d.textAlign = "left";
  c2d.textBaseline = "middle";
  const labelWidth = c2d.measureText(label).width;

  const padX = Math.round(fontSize * 0.7);
  const padY = Math.round(fontSize * 0.45);
  const chipW = labelWidth + padX * 2;
  const chipH = fontSize + padY * 2;

  const x0 = opts.align === "left" ? opts.x : opts.x - chipW;
  const y0 = opts.y - chipH / 2;

  // Soft drop shadow so the chip pops off any background.
  c2d.shadowColor = "rgba(0,0,0,0.22)";
  c2d.shadowBlur = 10;
  c2d.shadowOffsetY = 2;

  c2d.beginPath();
  c2d.roundRect(x0, y0, chipW, chipH, chipH / 2);
  if (style === "pill") {
    c2d.fillStyle = accent;
    c2d.fill();
  } else {
    // ghost: transparent fill + 2px border in accent
    c2d.fillStyle = "rgba(255,255,255,0.06)";
    c2d.fill();
    c2d.lineWidth = 2;
    c2d.strokeStyle = accent;
    c2d.shadowBlur = 0;
    c2d.stroke();
  }

  c2d.shadowBlur = 0;
  c2d.shadowOffsetY = 0;

  // Text on top of chip
  const textColour = opts.textColour ?? (style === "pill" ? "#ffffff" : accent);
  c2d.fillStyle = textColour;
  c2d.textAlign = "left";
  c2d.textBaseline = "middle";
  c2d.fillText(label, x0 + padX, y0 + chipH / 2);

  c2d.restore();
}
