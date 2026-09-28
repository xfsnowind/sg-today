import { describe, it, expect } from "vitest";
import { handleRequest } from "../src/index";
import { cfImageResizer } from "../src/resizers/cf-image";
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

  it.each([
    ["an oversized width", { w: "99999" }, { width: 2048 }],
    ["a missing width", {}, { width: 640 }],
    ["a too-low quality", { q: "10" }, { quality: 40 }],
    ["a missing quality", {}, { quality: 75 }],
    ["jpg as an alias", { output: "jpg" }, { format: "jpeg" }],
    ["no output flag", {}, { format: "webp" }],
  ])("clamps/normalises %s", async (_label, params, expected) => {
    const { d, fetchMock } = deps(cfImageResizer, resizedResponse());
    await handleRequest(proxied({ url: SRC, ...params }), d);
    expect(cfOf(fetchMock.mock.calls[0][1])?.image).toMatchObject(expected);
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
