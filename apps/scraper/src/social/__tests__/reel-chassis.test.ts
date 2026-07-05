import { describe, it, expect } from "vitest";
import sharp from "sharp";
import {
  renderChassis,
  pickChassis,
  escapeXml,
  REEL_W,
  REEL_H,
  type ChassisBody,
  type ChassisPalette,
} from "../reel-chassis.js";

const PAL: ChassisPalette = {
  ink: "#1a1a1a",
  paper: "#f4ede0",
  brand: "#C0573A",
  surface: "#3a2a14",
};

const BODY: ChassisBody = {
  index: 1,
  total: 8,
  titleA: "Tai Chi",
  titleB: "Longevity",
  kicker: "01 / 08 · TUESDAY · WELLNESS",
  subline: "For healthy longevity · gentle flow",
  schedule: "Tue 7 Jul · 2:00 pm",
  venueLine: "Central Library · Free",
  hint: "WHAT YOU GET",
  bullets: [
    "Gentle low-impact form",
    "Builds balance & strength",
    "All ages welcome",
    "No experience needed",
  ],
  pull: "Slow, steady, stronger.",
};

async function photoB64(w = 900, h = 1200): Promise<string> {
  const buf = await sharp({
    create: { width: w, height: h, channels: 3, background: { r: 40, g: 90, b: 120 } },
  })
    .jpeg()
    .toBuffer();
  return buf.toString("base64");
}

describe("reel-chassis", () => {
  it("pickChassis cycles and never repeats on adjacent slides", () => {
    const seq = [1, 2, 3, 4, 5, 6, 7, 8].map(pickChassis);
    for (let i = 1; i < seq.length; i++) expect(seq[i]).not.toBe(seq[i - 1]);
    expect(new Set(seq).size).toBeGreaterThanOrEqual(4); // at least 4 distinct layouts used
  });

  it("every variant rasterises to exactly 1080×1920", async () => {
    const b64 = await photoB64();
    for (let v = 0; v < 4; v++) {
      const svg = renderChassis(v, b64, PAL, { ...BODY, index: v + 1 });
      const m = await sharp(Buffer.from(svg)).metadata();
      expect(m.width, `variant ${v} width`).toBe(REEL_W);
      expect(m.height, `variant ${v} height`).toBe(REEL_H);
    }
  });

  it("variants are structurally distinct (different SVG bodies, not palette-only)", async () => {
    const b64 = await photoB64();
    const svgs = [0, 1, 2, 3].map((v) => renderChassis(v, b64, PAL, BODY));
    // Strip the shared photo data + palette hexes; the remaining structure must differ.
    const skeleton = (s: string) =>
      s.replace(/data:image\/jpeg;base64,[^"]+/g, "IMG").replace(/#[0-9a-fA-F]{6}/g, "COL");
    const shapes = svgs.map(skeleton);
    expect(new Set(shapes).size).toBe(4); // all four layouts differ in structure
  });

  it("escapeXml escapes markup", () => {
    expect(escapeXml('A & B <c> "d"')).toBe("A &amp; B &lt;c&gt; &quot;d&quot;");
  });

  it("out-of-range / negative variant indices wrap safely", async () => {
    const b64 = await photoB64();
    const m = await sharp(Buffer.from(renderChassis(-1, b64, PAL, BODY))).metadata();
    expect(m.width).toBe(REEL_W);
    expect(m.height).toBe(REEL_H);
  });
});
