import { describe, it, expect, vi, afterEach } from "vitest";
import worker, { handleRequest, pickResizer } from "../src/index";
import { cfImageResizer } from "../src/resizers/cf-image";
import { photonResizer } from "../src/resizers/photon";
import { SRC, cfOf, deps, imageResponse, proxied, resizedResponse } from "./helpers";

describe("image-proxy request guards", () => {
  it("answers CORS preflight without touching the network", async () => {
    const { d, fetchMock } = deps(cfImageResizer);
    const res = await handleRequest(
      new Request("https://img.sgtoday.sg/", { method: "OPTIONS" }),
      d,
    );
    expect(res.status).toBe(204);
    expect(res.headers.get("Access-Control-Allow-Origin")).toBe("*");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("rejects non-GET/HEAD methods", async () => {
    const { d } = deps(cfImageResizer);
    const res = await handleRequest(new Request("https://img.sgtoday.sg/", { method: "POST" }), d);
    expect(res.status).toBe(405);
  });

  it("serves /health", async () => {
    const { d } = deps(cfImageResizer);
    const res = await handleRequest(new Request("https://img.sgtoday.sg/health"), d);
    expect(res.status).toBe(200);
    expect(await res.text()).toBe("ok");
  });

  it.each([
    ["missing url", {}],
    ["unparseable url", { url: "not a url" }],
    ["non-http scheme", { url: "ftp://www.sistic.com.sg/a.jpg" }],
  ])("400s on %s", async (_label, params) => {
    const { d, fetchMock } = deps(cfImageResizer);
    const res = await handleRequest(proxied(params as Record<string, string>), d);
    expect(res.status).toBe(400);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  // Not an open proxy: an unknown host never reaches fetch.
  it("403s a host outside ALLOWED_HOSTS", async () => {
    const { d, fetchMock } = deps(cfImageResizer);
    const res = await handleRequest(proxied({ url: "https://evil.example.com/a.jpg" }), d);
    expect(res.status).toBe(403);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

// The resize backend is a deploy-time switch (#66): `RESIZER` in wrangler.toml,
// no code change. Photon is the default because it needs no dashboard setup —
// cf.image is silently ignored until Images → Transformations is enabled.
describe("image-proxy resize backend selection", () => {
  it.each([
    [undefined, "photon"],
    ["photon", "photon"],
    ["cf-image", "cf-image"],
    ["CF-IMAGE", "cf-image"],
    [" cf-image ", "cf-image"],
  ])("RESIZER=%j selects %s", (value, name) => {
    expect(pickResizer({ RESIZER: value }).name).toBe(name);
  });

  // A typo must not take image serving down — fall back to the default.
  it("falls back to photon on an unknown value", () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    expect(pickResizer({ RESIZER: "cfimage" }).name).toBe("photon");
    expect(log).toHaveBeenCalledWith(expect.stringContaining("unknown RESIZER"), "cfimage");
    log.mockRestore();
  });

  // Switching must never serve one backend's cached output as the other's —
  // and switching BACK to Photon must reuse the cache production already
  // warmed under v3 instead of going cold again.
  it("keeps each backend in its own edge-cache namespace", () => {
    expect(photonResizer.cacheVersion).toBe("v3");
    expect(cfImageResizer.cacheVersion).not.toBe(photonResizer.cacheVersion);
  });
});

describe("image-proxy default export wires the selected backend", () => {
  afterEach(() => vi.unstubAllGlobals());

  function stubRuntime(...responses: Response[]) {
    const fetchMock = vi.fn(async () => responses.shift()!);
    const store = new Map<string, Response>();
    vi.stubGlobal("fetch", fetchMock);
    vi.stubGlobal("caches", {
      default: {
        match: async (req: Request) => store.get(req.url),
        put: async (req: Request, res: Response) => void store.set(req.url, res),
      },
    });
    return { fetchMock, store };
  }

  it("uses cf.image when RESIZER=cf-image", async () => {
    const { fetchMock, store } = stubRuntime(resizedResponse());
    const res = await worker.fetch(proxied({ url: SRC, w: "256", q: "50", output: "jpeg" }), {
      RESIZER: "cf-image",
    });
    expect(res.status).toBe(200);
    expect(cfOf(fetchMock.mock.calls[0]?.[1])?.image).toBeDefined();
    expect([...store.keys()][0]).toMatch(/&__v=cf1$/);
  });

  it("uses Photon when RESIZER is unset", async () => {
    const { fetchMock, store } = stubRuntime(imageResponse());
    const res = await worker.fetch(proxied({ url: SRC, w: "256", q: "50", output: "jpeg" }), {});
    expect(res.status).toBe(200);
    expect(cfOf(fetchMock.mock.calls[0]?.[1])?.image).toBeUndefined();
    expect([...store.keys()][0]).toMatch(/&__v=v3$/);
  });
});

// Shared by both backends: an error is never cached anywhere, so a transient
// origin 429 or 5xx cannot pin a broken image for the next visitor.
describe.each([
  ["photon", photonResizer],
  ["cf-image", cfImageResizer],
])("image-proxy errors never cache (%s)", (_name, resizer) => {
  it.each([404, 403, 429])("surfaces an origin %i with its status", async (status) => {
    const { d, cache } = deps(
      resizer,
      new Response("x", { status }),
      new Response("x", { status }),
    );
    const res = await handleRequest(proxied({ url: SRC }), d);
    expect(res.status).toBe(status);
    expect(await res.text()).toBe(`upstream ${status}`);
    expect(res.headers.get("Cache-Control")).toBe("no-store");
    expect(cache.put).not.toHaveBeenCalled();
  });

  it("502s when the origin cannot be reached at all", async () => {
    const { d } = deps(resizer, new Error("boom"), new Error("boom"));
    const res = await handleRequest(proxied({ url: SRC }), d);
    expect(res.status).toBe(502);
    expect(res.headers.get("Cache-Control")).toBe("no-store");
  });
});
