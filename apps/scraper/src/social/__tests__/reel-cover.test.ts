import { describe, it, expect } from "vitest";
import sharp from "sharp";
import { renderCover, type CoverTemplate, type CoverMeta } from "../reel-cover.js";
import { REEL_W, REEL_H, type ChassisPalette } from "../reel-chassis.js";

const PAL: ChassisPalette = {
  ink: "#1a2418",
  paper: "#eaf0e3",
  brand: "#2F855A",
  surface: "#1f3a23",
};
const META: CoverMeta = {
  titleA: "Weekend",
  titleB: "Top Picks",
  kicker: "SG TODAY · THIS WEEKEND",
  dateLine: "Sat 11 Jul 2026 · Singapore",
  tagLine: "LIVE MUSIC · COMEDY · STAGE",
};
const TEMPLATES: CoverTemplate[] = ["mosaic", "duotone", "masthead", "grid-panel", "swiss"];

async function imgs(n = 8): Promise<string[]> {
  const out: string[] = [];
  for (let i = 0; i < n; i++) {
    const buf = await sharp({
      create: {
        width: 800,
        height: 800,
        channels: 3,
        background: { r: 30 + i * 10, g: 100, b: 120 },
      },
    })
      .jpeg()
      .toBuffer();
    out.push(buf.toString("base64"));
  }
  return out;
}

describe("reel-cover", () => {
  it("every template rasterises to exactly 1080×1920", async () => {
    const b = await imgs();
    for (const t of TEMPLATES) {
      const m = await sharp(
        Buffer.from(renderCover(t, b, PAL, { ...META, template: t })),
      ).metadata();
      expect(m.width, `${t} width`).toBe(REEL_W);
      expect(m.height, `${t} height`).toBe(REEL_H);
    }
  });

  it("the five templates are structurally distinct (not one layout)", async () => {
    const b = await imgs();
    const skeleton = (s: string) =>
      s.replace(/data:image\/jpeg;base64,[^"]+/g, "IMG").replace(/#[0-9a-fA-F]{6}/g, "COL");
    const shapes = TEMPLATES.map((t) => skeleton(renderCover(t, b, PAL, META)));
    expect(new Set(shapes).size).toBe(TEMPLATES.length);
  });

  it("single-hero templates work with few images; unknown template falls back to mosaic", async () => {
    const b = await imgs(1);
    for (const t of ["duotone", "masthead"] as CoverTemplate[]) {
      const m = await sharp(Buffer.from(renderCover(t, b, PAL, META))).metadata();
      expect(m.height).toBe(REEL_H);
    }
    // @ts-expect-error — exercise the runtime fallback for an unknown template
    const fb = await sharp(Buffer.from(renderCover("nope", await imgs(4), PAL, META))).metadata();
    expect(fb.width).toBe(REEL_W);
  });
});
