import { afterEach, describe, it, expect, vi } from "vitest";
import { downloadImage, createGradientBuffer, hexToRgb } from "../image.js";
import { resolveBestImage } from "../image-enricher.js";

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
  afterEach(() => vi.unstubAllGlobals());

  // What fetch does for a host that does not resolve (undici: "fetch failed",
  // cause ENOTFOUND), and for a 404, without a real lookup.
  it.each([
    ["the host does not resolve", () => Promise.reject(new TypeError("fetch failed"))],
    ["the server answers 404", () => Promise.resolve(new Response("not found", { status: 404 }))],
  ])("returns null when %s", async (_, answer) => {
    vi.stubGlobal("fetch", vi.fn(answer));
    const result = await downloadImage("https://invalid.nonexistent.example/img.jpg");
    expect(result).toBeNull();
  });

  it("returns null for empty URL, without a request", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const result = await downloadImage("");
    expect(result).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

// #131: esplanade stores image URLs HTML-escaped ("…ashx?rev=1&amp;hash=2") and
// the escaped form 404s. social:prep unescapes before it fetches; social:fb-photos
// goes through resolveBestImage + downloadImage, so downloadImage must too.
describe("downloadImage with an HTML-escaped stored URL", () => {
  const STORED = "https://www.esplanade.com/-/media/images/event.ashx?rev=1&amp;hash=2";
  const REAL = "https://www.esplanade.com/-/media/images/event.ashx?rev=1&hash=2";

  afterEach(() => vi.unstubAllGlobals());

  it("requests the unescaped URL on the social:fb-photos call chain", async () => {
    const fetchMock = vi.fn(async (url: string) =>
      url === REAL
        ? new Response(new Uint8Array([0xff, 0xd8, 0xff]), { status: 200 })
        : new Response("not found", { status: 404 }),
    );
    vi.stubGlobal("fetch", fetchMock);

    // Same chain as scripts/social-fb-photos.ts.
    const url = await resolveBestImage("esplanade", "https://www.esplanade.com/whats-on/x", STORED);
    const buf = url ? await downloadImage(url) : null;

    expect(fetchMock).toHaveBeenCalledWith(REAL, expect.anything());
    expect(buf).not.toBeNull();
  });
});
