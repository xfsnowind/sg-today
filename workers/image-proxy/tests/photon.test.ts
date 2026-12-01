import { describe, it, expect } from "vitest";
import { handleRequest } from "../src/index";
import { photonResizer } from "../src/resizers/photon";
import { ENCODED, LANCZOS3, photon } from "./photon-mock";
import { JPEG, SRC, cfOf, deps, imageResponse, proxied } from "./helpers";

// The in-Worker Photon path is the pre-#66 production behaviour, kept so the
// resize backend can be switched back with `RESIZER=photon`. These pin it as
// it was: the whole point of the switch is that "back" means the same thing.
//
// Known limit, and the reason cf.image exists: under a cold burst of ~19
// concurrent misses this path fails with exceededCpu / exceededMemory. Unit
// tests cannot see that — it is a platform limit, measured with wrangler tail.
describe("Photon resizer (RESIZER=photon)", () => {
  const req = (params: Record<string, string> = {}) =>
    proxied({ url: SRC, w: "512", q: "50", output: "jpeg", ...params });

  it("fetches the origin with browser headers and the 7-day origin cache", async () => {
    const { d, fetchMock } = deps(photonResizer, imageResponse());
    await handleRequest(req(), d);

    const [input, init] = fetchMock.mock.calls[0];
    expect(String(input)).toBe(SRC);
    expect(cfOf(init)).toEqual({ cacheTtl: 60 * 60 * 24 * 7, cacheEverything: true });
    expect(new Headers(init?.headers).get("User-Agent")).toMatch(/Mozilla\/5\.0/);
  });

  it("resizes to the requested width with Lanczos3, keeping the aspect ratio", async () => {
    const { d, cache, store } = deps(photonResizer, imageResponse());
    const res = await handleRequest(req(), d);

    expect(photon.resizeCalls).toEqual([[512, 256, LANCZOS3]]);
    expect(photon.encodeCalls).toEqual([["jpeg", 50]]);
    expect(res.headers.get("Content-Type")).toBe("image/jpeg");
    expect(res.headers.get("Cache-Control")).toBe("public, max-age=2592000, immutable");
    expect(new Uint8Array(await res.arrayBuffer())).toEqual(ENCODED.jpeg);
    expect(cache.put).toHaveBeenCalledTimes(1);
    // v3 is the namespace production already warmed before #66.
    expect([...store.keys()][0]).toMatch(/&__v=v3$/);
    // Both the decoded source and the resized copy are released.
    expect(photon.freed).toBe(2);
  });

  // Photon keeps the pre-#66 contract: any width is honoured (clamped to
  // 16-2048) and the cache key is the raw request URL. Only the cf-image path
  // snaps to the web app's variants — Photon is not billed per variant, and
  // re-keying it would throw away the v3 cache production already warmed.
  it.each([
    ["300", [300, 150]],
    ["99999", null], // clamped to 2048, which is wider than the 1000px source
  ] as const)("honours w=%s rather than snapping it", async (w, resized) => {
    const { d, store } = deps(photonResizer, imageResponse());
    const url = proxied({ url: SRC, w, q: "80", output: "jpeg" }).url;
    await handleRequest(new Request(url), d);

    expect(photon.resizeCalls).toEqual(resized ? [[...resized, LANCZOS3]] : []);
    expect(photon.encodeCalls).toEqual([["jpeg", 80]]);
    expect([...store.keys()]).toEqual([`${url}&__v=v3`]);
  });

  // A 436px SISTIC original is re-encoded, never blown up to 512.
  it("never upscales a source narrower than the requested width", async () => {
    photon.srcWidth = 436;
    photon.srcHeight = 326;
    const { d } = deps(photonResizer, imageResponse());
    await handleRequest(req(), d);

    expect(photon.resizeCalls).toEqual([]);
    expect(photon.encodeCalls).toEqual([["jpeg", 50]]);
    expect(photon.freed).toBe(1);
  });

  it.each([
    ["webp", "image/webp", ENCODED.webp],
    ["png", "image/png", ENCODED.png],
  ])("encodes output=%s as %s", async (output, type, bytes) => {
    const { d } = deps(photonResizer, imageResponse());
    const res = await handleRequest(req({ output }), d);
    expect(res.headers.get("Content-Type")).toBe(type);
    expect(new Uint8Array(await res.arrayBuffer())).toEqual(bytes);
  });

  // Every failure inside Photon falls back to the upstream bytes, and — as
  // before #66 — that pass-through IS edge-cached for 30 days.
  describe("passes the original through when Photon cannot handle it", () => {
    it("on a decode failure", async () => {
      photon.decodeThrows = true;
      const { d, cache } = deps(photonResizer, imageResponse(JPEG, "image/gif"));
      const res = await handleRequest(req(), d);

      expect(res.status).toBe(200);
      expect(res.headers.get("Content-Type")).toBe("image/gif");
      expect(new Uint8Array(await res.arrayBuffer())).toEqual(JPEG);
      expect(res.headers.get("Cache-Control")).toBe("public, max-age=2592000, immutable");
      expect(cache.put).toHaveBeenCalledTimes(1);
    });

    it("on a resize or encode failure, freeing the decoded image", async () => {
      photon.encodeThrows = true;
      const { d } = deps(photonResizer, imageResponse());
      const res = await handleRequest(req(), d);

      expect(new Uint8Array(await res.arrayBuffer())).toEqual(JPEG);
      expect(photon.freed).toBe(2);
    });

    it("above the 12 MB ceiling, without decoding at all", async () => {
      const huge = new Uint8Array(12 * 1024 * 1024 + 1);
      const { d } = deps(photonResizer, imageResponse(huge));
      const res = await handleRequest(req(), d);

      expect(photon.decoded).toBe(0);
      expect((await res.arrayBuffer()).byteLength).toBe(huge.byteLength);
    });
  });
});

// Only Cloudflare Images sets Cf-Resized; a Photon response must not carry
// one, so the header reliably tells the two backends apart in production.
describe("Photon responses carry no Cf-Resized", () => {
  it("even when the origin itself sent one", async () => {
    const origin = new Response(JPEG, {
      status: 200,
      headers: { "Content-Type": "image/jpeg", "Cf-Resized": "internal=ok/- q=0 n=1" },
    });
    const { d } = deps(photonResizer, origin);
    const res = await handleRequest(proxied({ url: SRC, w: "256", q: "50", output: "jpeg" }), d);
    expect(res.status).toBe(200);
    expect(res.headers.has("Cf-Resized")).toBe(false);
  });
});
