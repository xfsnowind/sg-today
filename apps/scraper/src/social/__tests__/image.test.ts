import { describe, it, expect } from "vitest";
import { downloadImage, createGradientBuffer, hexToRgb } from "../image.js";

describe("hexToRgb", () => {
  it("converts hex to rgb", () => {
    expect(hexToRgb("#FF6B35")).toEqual({ r: 255, g: 107, b: 53 });
  });

  it("converts black", () => {
    expect(hexToRgb("#000000")).toEqual({ r: 0, g: 0, b: 0 });
  });
});

describe("createGradientBuffer", () => {
  it("creates a buffer with correct dimensions", async () => {
    const sharp = (await import("sharp")).default;
    const buf = await createGradientBuffer(200, 300, "#FF6B35", "#FF8F5C");
    const meta = await sharp(buf).metadata();
    expect(meta.width).toBe(200);
    expect(meta.height).toBe(300);
    expect(meta.format).toBe("png");
  });
});

describe("downloadImage", () => {
  it("returns null for invalid URL", async () => {
    const result = await downloadImage("https://invalid.nonexistent.example/img.jpg");
    expect(result).toBeNull();
  });

  it("returns null for empty URL", async () => {
    const result = await downloadImage("");
    expect(result).toBeNull();
  });
});
