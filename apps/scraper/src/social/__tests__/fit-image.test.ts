import { describe, it, expect } from "vitest";
import sharp from "sharp";
import { fitImage } from "../layouts/fit-image.js";
import type { LayoutPalette } from "../layouts/types.js";

const PALETTE: LayoutPalette = {
  brand: "#FF6B35",
  text: "#1a1a1a",
  textMuted: "#5a5a5a",
  paper: "#fff4ec", // distinct from anything in the source so we can detect it
  surface: "rgba(20,22,30,0.6)",
};

// Wide photographic source — ratio 3.0, far enough from the 0.8 slide ratio
// that fitImage's auto mode falls back to contain (cropFraction > 0.3 hard
// gate). Filled with deep red so any cover/contain decision is observable.
async function makeWidePhoto(): Promise<Buffer> {
  return sharp({
    create: { width: 1500, height: 500, channels: 3, background: { r: 200, g: 60, b: 60 } },
  })
    .png()
    .toBuffer();
}

async function readPixel(
  buf: Buffer,
  x: number,
  y: number,
): Promise<{ r: number; g: number; b: number }> {
  const { data, info } = await sharp(buf).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const i = (y * info.width + x) * info.channels;
  return { r: data[i], g: data[i + 1], b: data[i + 2] };
}

describe("fitImage letterboxStyle", () => {
  it("default 'solid' fills the letterbox with palette.paper", async () => {
    const wide = await makeWidePhoto();
    const out = await fitImage(wide, 1080, 1350, PALETTE); // auto → contain
    // Top-centre pixel: above the contain'd image → should be palette.paper
    // (#fff4ec = 255,244,236).
    const top = await readPixel(out, 540, 30);
    expect(top.r).toBeGreaterThan(240);
    expect(top.g).toBeGreaterThan(230);
    expect(top.b).toBeGreaterThan(220);
  });

  it("'blur' fills the letterbox with a darkened blur of the source", async () => {
    const wide = await makeWidePhoto();
    const out = await fitImage(wide, 1080, 1350, PALETTE, { letterboxStyle: "blur" });
    // Top-centre pixel: above the contain'd red photo → should be a darkened
    // tint of the source's red (not the cream paper). r should dominate, and
    // g/b should be low. Allow generous tolerance because of blur smear.
    const top = await readPixel(out, 540, 30);
    expect(top.r).toBeGreaterThan(top.g);
    expect(top.r).toBeGreaterThan(top.b);
    // Cream paper would have all three channels >= 220. The darkened red
    // backdrop should have green/blue well below that.
    expect(top.g).toBeLessThan(150);
    expect(top.b).toBeLessThan(150);
  });

  it("'blur' produces a buffer of the requested dimensions", async () => {
    const wide = await makeWidePhoto();
    const out = await fitImage(wide, 1080, 1350, PALETTE, { letterboxStyle: "blur" });
    const meta = await sharp(out).metadata();
    expect(meta.width).toBe(1080);
    expect(meta.height).toBe(1350);
  });

  it("'blur' is a no-op when fit ends up being cover (no letterbox)", async () => {
    // Square-ish source — auto picks cover, no letterbox to fill.
    const square = await sharp({
      create: { width: 1000, height: 1200, channels: 3, background: { r: 50, g: 50, b: 200 } },
    })
      .png()
      .toBuffer();
    const out = await fitImage(square, 1080, 1350, PALETTE, { letterboxStyle: "blur" });
    const meta = await sharp(out).metadata();
    expect(meta.width).toBe(1080);
    expect(meta.height).toBe(1350);
    // Centre should be the original blue.
    const mid = await readPixel(out, 540, 675);
    expect(mid.b).toBeGreaterThan(150);
  });
});
