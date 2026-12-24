import { afterEach, describe, it, expect, vi } from "vitest";
import { downloadImage, createGradientBuffer, hexToRgb } from "../../src/social/image.js";
import { resolveBestImage } from "../../src/social/image-enricher.js";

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

  it("asks as SGToday/1.0 with a 10 s limit, and prints nothing for a 404", async () => {
    const timeout = vi.spyOn(AbortSignal, "timeout");
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const fetchMock = vi.fn(async (_url: string, _init: RequestInit) => {
      return new Response("not found", { status: 404 });
    });
    vi.stubGlobal("fetch", fetchMock);
    try {
      await downloadImage("https://www.example.sg/media/gone.jpg");
      const init = fetchMock.mock.calls[0][1];
      expect(init.headers).toEqual({ "User-Agent": "SGToday/1.0" });
      expect(timeout.mock.calls).toEqual([[10_000]]);
      expect(init.signal).toBe(timeout.mock.results[0].value);
      expect(warn).not.toHaveBeenCalled();
    } finally {
      vi.restoreAllMocks();
    }
  });
});

// #347: a 200 that is not an image (a soft 404, a bot-challenge page, a CMS
// that answers a moved image with its home page) came back as a Buffer of HTML,
// and every caller treats non-null as "we have the photo".
describe("downloadImage: a 200 that is not an image", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  const URL = "https://www.example.sg/media/event.jpg";
  const answer = (body: BodyInit, headers: Record<string, string> = {}) =>
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(body, { status: 200, headers })),
    );

  it("returns null for a 200 text/html page, and says why", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    answer(
      "<!DOCTYPE html><html><head><title>Just a moment...</title></head><body></body></html>",
      { "content-type": "text/html; charset=UTF-8" },
    );
    expect(await downloadImage(URL)).toBeNull();
    expect(warn).toHaveBeenCalledWith(expect.stringContaining(URL));
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("text/html"));
  });

  it("returns null for an empty 200", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    answer(new Uint8Array(), { "content-type": "image/jpeg" });
    expect(await downloadImage(URL)).toBeNull();
  });

  // Some CDNs send no content-type, or a generic one, for a real image.
  it.each([
    ["application/octet-stream", { "content-type": "application/octet-stream" }],
    ["no content-type", {}],
  ])("keeps a real image served with %s", async (_, headers) => {
    const sharp = (await import("sharp")).default;
    for (const format of ["jpeg", "png", "webp", "gif", "avif"] as const) {
      const img = await sharp({
        create: { width: 8, height: 8, channels: 3, background: "#ff6b35" },
      })
        .toFormat(format)
        .toBuffer();
      answer(new Uint8Array(img), headers);
      const buf = await downloadImage(URL);
      expect(buf, format).not.toBeNull();
      expect((await sharp(buf!).metadata()).format, format).toBe(
        format === "avif" ? "heif" : format,
      );
    }
  });
});

// Review of #388: shapes sharp decodes that the first magic-byte list missed,
// and the HTML page that must still be rejected even with an <svg> inside it.
describe("downloadImage: AVIF by compatible brand, TIFF and SVG", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  const URL = "https://cdn.example.sg/event";
  const answer = (body: BodyInit) =>
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(body, { status: 200 })),
    );
  const solid = async (format: "avif" | "tiff") => {
    const sharp = (await import("sharp")).default;
    return sharp({ create: { width: 8, height: 8, channels: 3, background: "#ff6b35" } })
      .toFormat(format)
      .toBuffer();
  };
  const SVG =
    '<svg xmlns="http://www.w3.org/2000/svg" width="8" height="8"><rect width="8" height="8" fill="red"/></svg>';

  it("keeps an AVIF whose ftyp major brand is mif1, with avif among the compatible brands", async () => {
    const sharp = (await import("sharp")).default;
    const img = await solid("avif");
    expect(img.toString("latin1", 4, 12)).toBe("ftypavif");
    img.write("mif1", 8, "latin1");
    answer(new Uint8Array(img));
    const buf = await downloadImage(URL);
    expect(buf).not.toBeNull();
    expect((await sharp(buf!).metadata()).format).toBe("heif");
  });

  it("rejects an ftyp file with no avif/avis brand anywhere (HEIC, MP4)", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const box = Buffer.alloc(24);
    box.writeUInt32BE(24, 0);
    box.write("ftypmif1\0\0\0\0mif1heic", 4, "latin1");
    answer(new Uint8Array(box));
    expect(await downloadImage(URL)).toBeNull();
  });

  it("keeps a little-endian TIFF", async () => {
    const sharp = (await import("sharp")).default;
    answer(new Uint8Array(await solid("tiff")));
    const buf = await downloadImage(URL);
    expect(buf).not.toBeNull();
    expect((await sharp(buf!).metadata()).format).toBe("tiff");
  });

  it("keeps a big-endian TIFF header", async () => {
    answer(new Uint8Array(Buffer.from("MM\0*\0\0\0\x08", "latin1")));
    expect(await downloadImage(URL)).not.toBeNull();
  });

  it.each([
    ["a bare <svg> document", SVG],
    [
      "BOM, XML declaration, comment and SVG doctype before <svg>",
      '\ufeff<?xml version="1.0" encoding="UTF-8"?>\n<!-- made by hand -->\n' +
        '<!DOCTYPE svg PUBLIC "-//W3C//DTD SVG 1.1//EN" "http://www.w3.org/Graphics/SVG/1.1/DTD/svg11.dtd">\n' +
        SVG,
    ],
  ])("keeps %s", async (_, body) => {
    const sharp = (await import("sharp")).default;
    answer(body);
    const buf = await downloadImage(URL);
    expect(buf).not.toBeNull();
    expect((await sharp(buf!).metadata()).format).toBe("svg");
  });

  it.each([
    ["an HTML page with an inline <svg>", `<!DOCTYPE html><html><body>${SVG}</body></html>`],
    ["an HTML page that starts with a comment", `<!-- cdn --><html><body>${SVG}</body></html>`],
    ["an XML document whose root is not <svg>", `<?xml version="1.0"?><error>${SVG}</error>`],
    ["an element that only starts with svg", "<svgfoo></svgfoo>"],
    // Not well-formed XML, and sharp refuses it too.
    ["an XML declaration after leading whitespace", `  <?xml version="1.0"?>${SVG}`],
  ])("rejects %s", async (_, body) => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    answer(body);
    expect(await downloadImage(URL)).toBeNull();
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
