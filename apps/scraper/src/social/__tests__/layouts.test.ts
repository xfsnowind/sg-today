import { describe, it, expect } from "vitest";
import sharp from "sharp";
import { LAYOUTS, LAYOUT_KEYS, type LayoutContext, type LayoutKey } from "../layouts/index.js";

// 1080×1440 solid-colour buffer, used as the "Gemini base" stand-in. Avoids
// shipping a fixture asset and keeps tests hermetic.
async function makeBaseBuffer(width = 1194, height = 1440): Promise<Buffer> {
  return sharp({
    create: {
      width,
      height,
      channels: 3,
      background: { r: 90, g: 110, b: 80 }, // mossy green so any layer that
      // accidentally falls through to "no image" is visually obvious in
      // dev, but doesn't matter for these dimension assertions.
    },
  })
    .png()
    .toBuffer();
}

function makeCtx(platform: LayoutContext["platform"]): LayoutContext {
  return {
    platform,
    index: 1,
    total: 8,
    titleZh: "测试事件标题",
    titleEn: "Test Event Title",
    venue: "City Sprouts Punggol Greenhouse",
    timeZh: "周六 上午 9:30",
    price: "$94",
    brandUrl: "sgtoday.sg",
  };
}

describe("LAYOUTS map", () => {
  it("exports all 20 expected keys", () => {
    expect(LAYOUT_KEYS).toEqual([
      "overlay",
      "block",
      "whitespace",
      "collage",
      "card",
      "polaroid",
      "editorial",
      "frame",
      "tape",
      "duotone",
      "quote",
      "magazine",
      "stamp",
      "notebook",
      "ribbon",
      "clipping",
      "split",
      "festival",
      "bubble",
      "pinned",
    ]);
    for (const key of LAYOUT_KEYS) {
      expect(typeof LAYOUTS[key]).toBe("function");
    }
  });
});

describe("each layout renders a PNG of the right platform dimensions", () => {
  const expectedDims: Record<LayoutContext["platform"], { w: number; h: number }> = {
    rednote: { w: 1080, h: 1440 },
    instagram: { w: 1080, h: 1350 },
  };

  for (const key of LAYOUT_KEYS) {
    for (const platform of ["rednote", "instagram"] as const) {
      it(`${key} on ${platform} → 1080×${expectedDims[platform].h}`, async () => {
        const base = await makeBaseBuffer();
        const buf = await LAYOUTS[key as LayoutKey](base, makeCtx(platform));
        expect(buf).toBeInstanceOf(Buffer);
        const meta = await sharp(buf).metadata();
        expect(meta.format).toBe("png");
        expect(meta.width).toBe(expectedDims[platform].w);
        expect(meta.height).toBe(expectedDims[platform].h);
      }, 15000);
    }
  }
});

describe("palette override", () => {
  it("accepts a partial palette without throwing", async () => {
    const base = await makeBaseBuffer();
    const ctx: LayoutContext = {
      ...makeCtx("rednote"),
      palette: { brand: "#5b8def" }, // only override one key
    };
    const buf = await LAYOUTS.collage(base, ctx);
    expect(buf).toBeInstanceOf(Buffer);
    const meta = await sharp(buf).metadata();
    expect(meta.width).toBe(1080);
    expect(meta.height).toBe(1440);
  }, 15000);
});
