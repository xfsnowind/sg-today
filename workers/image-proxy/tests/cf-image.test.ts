import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { handleRequest } from "../src/index";
import { CF_IMAGE_QUALITY, CF_IMAGE_WIDTHS, cfImageResizer } from "../src/resizers/cf-image";
import { JPEG, SRC, cfOf, deps, imageResponse, proxied, resizedResponse } from "./helpers";

// #66: the Worker used to decode + resize with Photon WASM in-isolate. A cold
// burst of 19 concurrent misses (one normal desktop first paint) failed 16/19
// with exceededCpu (10 ms Free-plan cap; successful resizes took a median
// 92 ms) and exceededMemory (parallel RGBA decodes sharing one 128 MB isolate).
// Cloudflare Images does the pixel work outside the isolate.
describe("image-proxy resizes through Cloudflare Images", () => {
  it("asks cf.image for the requested width, quality and format, never upscaling", async () => {
    const { d, fetchMock } = deps(cfImageResizer, resizedResponse());
    const res = await handleRequest(proxied({ url: SRC, w: "512", q: "50", output: "jpeg" }), d);

    expect(res.status).toBe(200);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [input, init] = fetchMock.mock.calls[0];
    expect(String(input)).toBe(SRC);
    expect(cfOf(init)?.image).toEqual({
      width: 512,
      quality: 50,
      format: "jpeg",
      // The old path resized to min(w, srcWidth); scale-down keeps that —
      // a 436px SISTIC original is never blown up to 512.
      fit: "scale-down",
    });
    // Origin CDNs (*.gov.sg especially) 403 a bare fetch.
    expect(new Headers(init?.headers).get("User-Agent")).toMatch(/Mozilla\/5\.0/);
  });

  it("returns the transformed bytes as an edge-cacheable image and stores it", async () => {
    const { d, cache, store } = deps(cfImageResizer, resizedResponse());
    const res = await handleRequest(proxied({ url: SRC, w: "512", q: "50", output: "jpeg" }), d);

    expect(res.headers.get("Content-Type")).toBe("image/jpeg");
    expect(res.headers.get("Cache-Control")).toBe("public, max-age=2592000, immutable");
    expect(res.headers.get("Access-Control-Allow-Origin")).toBe("*");
    expect(res.headers.get("Cross-Origin-Resource-Policy")).toBe("cross-origin");
    expect(new Uint8Array(await res.arrayBuffer())).toEqual(JPEG);
    expect(cache.put).toHaveBeenCalledTimes(1);
    // Its own cache namespace: Photon outputs (v3) are never served as cf.image ones.
    expect([...store.keys()][0]).toMatch(/&__v=cf1$/);
  });

  it("serves a cache hit without calling the origin or Cloudflare Images", async () => {
    const { d, fetchMock } = deps(cfImageResizer, resizedResponse());
    const req = () => proxied({ url: SRC, w: "256", q: "50", output: "jpeg" });
    await handleRequest(req(), d);
    const hit = await handleRequest(req(), d);

    expect(hit.status).toBe(200);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

describe("image-proxy when a transformation fails", () => {
  // Cloudflare documents that a response WITHOUT `Cf-Resized` means resizing
  // was never attempted — Transformations is off for the zone. Those bytes are
  // the full-size original; edge-caching them for 30 days under the new
  // CACHE_VERSION would pin un-resized images long after the zone is fixed.
  it("serves but never edge-caches a response cf.image did not resize", async () => {
    const { d, fetchMock, cache } = deps(cfImageResizer, imageResponse());
    const res = await handleRequest(proxied({ url: SRC, w: "512", q: "50", output: "jpeg" }), d);

    expect(res.status).toBe(200);
    expect(new Uint8Array(await res.arrayBuffer())).toEqual(JPEG);
    expect(res.headers.get("Cache-Control")).toBe("public, max-age=3600");
    expect(cache.put).not.toHaveBeenCalled();
    // It already IS the original — no second origin round trip.
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("treats a 200 carrying Cf-Resized err= as a failed transformation", async () => {
    const errored = new Response(JPEG, {
      status: 200,
      headers: { "Content-Type": "image/jpeg", "Cf-Resized": "err=9401" },
    });
    const { d, fetchMock, cache } = deps(cfImageResizer, errored, imageResponse());
    const res = await handleRequest(proxied({ url: SRC }), d);

    expect(res.status).toBe(200);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(cache.put).not.toHaveBeenCalled();
  });

  // The Free plan answers 9422 once the month's 5,000 unique transformations
  // are spent, and a source Cloudflare cannot decode fails too. The original
  // image is worse than a resized one but far better than a broken <img>.
  it("falls back to the untransformed original, without cf.image", async () => {
    const failed = new Response("9422", { status: 403, headers: { "Cf-Resized": "err=9422" } });
    const original = imageResponse(new Uint8Array([9, 9, 9]), "image/png");
    const { d, fetchMock, cache } = deps(cfImageResizer, failed, original);

    const res = await handleRequest(proxied({ url: SRC, w: "512", q: "50", output: "jpeg" }), d);

    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toBe("image/png");
    expect(new Uint8Array(await res.arrayBuffer())).toEqual(new Uint8Array([9, 9, 9]));
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(cfOf(fetchMock.mock.calls[1][1])?.image).toBeUndefined();
    // Short-lived and NOT in the 30-day edge cache: once the quota resets (or
    // the failure clears) the next request must be resized again.
    expect(res.headers.get("Cache-Control")).toBe("public, max-age=3600");
    expect(cache.put).not.toHaveBeenCalled();
  });

  it("does not pass through a non-image origin body as the fallback", async () => {
    const failed = new Response("x", { status: 415 });
    const html = new Response("<html>login</html>", {
      status: 200,
      headers: { "Content-Type": "text/html" },
    });
    const { d } = deps(cfImageResizer, failed, html);
    const res = await handleRequest(proxied({ url: SRC }), d);
    expect(res.status).toBe(502);
    expect(res.headers.get("Cache-Control")).toBe("no-store");
  });
});

// Every distinct (image, width, quality, format) cf.image sees is one billed
// unique transformation. The web app only ever asks for 2 variants, but
// img.sgtoday.sg is public: before this, any caller could vary w (16-2048),
// q (40-95) and output (3 formats) — ~340k billable variants per allowed
// image. On the Free plan that burns the month's 5,000 in minutes and every
// NEW transformation 9422s until the 1st; on Paid it is money. So the
// cf-image path serves ONLY the web app's variants, whatever the URL says.
describe("cf-image serves only the web app's variants", () => {
  it.each([
    ["16", 256],
    ["255", 256],
    ["256", 256],
    ["257", 512],
    ["512", 512],
    ["750", 512],
    ["99999", 512],
    ["junk", 512], // no/invalid width → the 640 default → largest allowed
  ])("snaps w=%s to %i", async (w, width) => {
    const { d, fetchMock } = deps(cfImageResizer, resizedResponse());
    await handleRequest(proxied({ url: SRC, w, q: "50", output: "jpeg" }), d);
    expect(cfOf(fetchMock.mock.calls[0][1])?.image).toMatchObject({ width });
  });

  it.each([[{ q: "95" }], [{ q: "10" }], [{}], [{ output: "webp" }], [{ output: "png" }]])(
    "pins quality and format for %j",
    async (params) => {
      const { d, fetchMock } = deps(cfImageResizer, resizedResponse());
      await handleRequest(proxied({ url: SRC, w: "512", ...params }), d);
      expect(cfOf(fetchMock.mock.calls[0][1])?.image).toMatchObject({
        quality: CF_IMAGE_QUALITY,
        format: "jpeg",
      });
    },
  );

  // Snapping alone stops the BILL; the edge cache must be keyed on the
  // snapped params too, or every junk URL is a fresh miss that re-hits
  // cf.image and the origin.
  it("answers every URL that snaps to the same variant from one cache entry", async () => {
    const { d, fetchMock, store } = deps(cfImageResizer, resizedResponse());
    for (const [w, q, output] of [
      ["300", "50", "jpeg"],
      ["301", "90", "webp"],
      ["500", "41", "png"],
    ]) {
      const res = await handleRequest(proxied({ url: SRC, w, q, output }), d);
      expect(res.status).toBe(200);
    }
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(store.size).toBe(1);
    const key = new URL([...store.keys()][0]);
    expect(key.searchParams.get("w")).toBe("512");
    expect(key.searchParams.get("q")).toBe(String(CF_IMAGE_QUALITY));
    expect(key.searchParams.get("output")).toBe("jpeg");
    expect(key.searchParams.get("__v")).toBe("cf1");
  });

  // The two packages cannot import each other, so pin the contract by source:
  // if the web app adds a width or changes quality, this fails until the
  // worker allows it — otherwise that width would silently snap to another.
  it("matches apps/web/lib/image-variants.ts", () => {
    const web = readFileSync(
      new URL("../../../apps/web/lib/image-variants.ts", import.meta.url),
      "utf8",
    );
    const widths = web.match(/CARD_IMAGE_WIDTHS = \[([^\]]+)\]/)?.[1];
    const quality = web.match(/CARD_IMAGE_QUALITY = (\d+)/)?.[1];
    expect(widths?.split(",").map((n) => Number(n.trim()))).toEqual([...CF_IMAGE_WIDTHS]);
    expect(Number(quality)).toBe(CF_IMAGE_QUALITY);
  });
});

// `Cf-Resized` is the only outside-visible proof that Cloudflare Images did
// the work. The Worker builds its own Response, so without forwarding it a
// curl could not tell a real resize from the "cf.image not applied" original
// — and the documented verification step (grep the header) always failed.
describe("cf-image forwards Cf-Resized to the client", () => {
  const req = () => proxied({ url: SRC, w: "256", q: "50", output: "jpeg" });

  it("carries the subrequest's Cf-Resized on a real resize, and on the cache hit", async () => {
    const { d } = deps(cfImageResizer, resizedResponse());
    const miss = await handleRequest(req(), d);
    expect(miss.headers.get("Cf-Resized")).toBe("internal=ok/- q=0 n=12");

    // The stored copy keeps it, so a warm request is just as verifiable.
    const hit = await handleRequest(req(), d);
    expect(hit.headers.get("Cf-Resized")).toBe("internal=ok/- q=0 n=12");
  });

  // A failed transformation serves the original; the err code says why
  // (9422 = month's quota spent) without a trip to Workers Logs.
  it("carries Cf-Resized err= on the untransformed fallback", async () => {
    const failed = new Response("9422", { status: 403, headers: { "Cf-Resized": "err=9422" } });
    const { d } = deps(cfImageResizer, failed, imageResponse());
    const res = await handleRequest(req(), d);
    expect(res.status).toBe(200);
    expect(res.headers.get("Cf-Resized")).toBe("err=9422");
  });

  // Absent upstream = Transformations is off: the client must see it absent
  // too, never a made-up value.
  it("sends no Cf-Resized when cf.image was not applied", async () => {
    const { d } = deps(cfImageResizer, imageResponse());
    const res = await handleRequest(req(), d);
    expect(res.status).toBe(200);
    expect(res.headers.has("Cf-Resized")).toBe(false);
  });
});
