import { describe, it, expect, vi, afterEach } from "vitest";
import worker, { handleRequest, pickResizer } from "../src/index";
import { cfImageResizer } from "../src/resizers/cf-image";
import { photonResizer } from "../src/resizers/photon";
import { SRC, cfOf, deps, imageResponse, proxied, resizedResponse } from "./helpers";
import { photon } from "./photon-mock";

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

// The worker cannot tell which page an image is for — a cross-origin <img>
// sends only `Referer: https://sgtoday.sg/` — so a page that wants the other
// backend says so on the image URL: `r=cf-image` / `r=photon`. RESIZER stays
// the default for every request without it (the concerts and exhibitions
// pages opt in to cf-image; everything else stays on Photon).
describe("image-proxy per-request backend override (r=)", () => {
  const variant = { url: SRC, w: "256", q: "50", output: "jpeg" };

  it("r=cf-image resizes through cf.image even when the default is Photon", async () => {
    const { d, fetchMock, store } = deps(photonResizer, resizedResponse());
    const res = await handleRequest(proxied({ ...variant, r: "cf-image" }), d);

    expect(res.status).toBe(200);
    expect(cfOf(fetchMock.mock.calls[0]?.[1])?.image).toMatchObject({ width: 256, quality: 50 });
    expect(photon.resizeCalls).toEqual([]);
    expect([...store.keys()][0]).toMatch(/&__v=cf1$/);
  });

  // cf-image keys on the NORMALISED job, so `r` must not leak into the key: an
  // opted-in request shares its entry with the same variant served by a
  // RESIZER=cf-image deploy, and r=cf-image vs r=CF-IMAGE never fan out.
  it("keeps r out of the cf-image cache key", async () => {
    const viaParam = deps(photonResizer, resizedResponse(), resizedResponse());
    await handleRequest(proxied({ ...variant, r: "cf-image" }), viaParam.d);
    await handleRequest(proxied({ ...variant, r: "CF-IMAGE" }), viaParam.d);
    const viaEnv = deps(cfImageResizer, resizedResponse());
    await handleRequest(proxied(variant), viaEnv.d);

    expect([...viaParam.store.keys()]).toEqual([...viaEnv.store.keys()]);
    expect([...viaParam.store.keys()][0]).not.toMatch(/[?&]r=/);
    // The second spelling was a cache hit, not a second billed transformation.
    expect(viaParam.fetchMock).toHaveBeenCalledTimes(1);
  });

  it("r=photon resizes in-Worker even when the default is cf-image", async () => {
    const { d, fetchMock, store } = deps(cfImageResizer, imageResponse());
    const res = await handleRequest(proxied({ ...variant, r: "photon" }), d);

    expect(res.status).toBe(200);
    expect(cfOf(fetchMock.mock.calls[0]?.[1])?.image).toBeUndefined();
    expect(photon.encodeCalls).toEqual([["jpeg", 50]]);
    expect([...store.keys()][0]).toMatch(/&__v=v3$/);
  });

  // An unknown value must not take image serving down, nor reach a backend
  // the deploy did not choose: it gets the RESIZER default. `r` is public
  // input, so an Object.prototype name must not resolve to a "resizer" either.
  it.each(["", "cfimage", "images", "cf-image-v2", "constructor", "toString", "__proto__"])(
    "r=%j falls back to the default",
    async (r) => {
      const { d, fetchMock, store } = deps(photonResizer, imageResponse());
      const url = proxied({ ...variant, r }).url;
      const res = await handleRequest(new Request(url), d);

      expect(res.status).toBe(200);
      expect(cfOf(fetchMock.mock.calls[0]?.[1])?.image).toBeUndefined();
      expect([...store.keys()]).toEqual([`${url}&__v=v3`]);
    },
  );

  // Production's warmed Photon cache is keyed on the raw URL + `&__v=v3`; a
  // request without `r` must keep landing on exactly that key.
  it("leaves a request without r on the Photon default and its v3 raw-URL key", async () => {
    const { d, fetchMock, store } = deps(photonResizer, imageResponse());
    const url = proxied(variant).url;
    await handleRequest(new Request(url), d);

    expect(cfOf(fetchMock.mock.calls[0]?.[1])?.image).toBeUndefined();
    expect([...store.keys()]).toEqual([`${url}&__v=v3`]);
  });
});

// The quota gate. `r=cf-image` is public, and every allowed host serves more
// images than we display — a junk query on ONE allowed image is already a new
// "unique transformation" to Cloudflare — so cf.image only runs for a source
// URL that is some event's `image_url`. Anything else is served exactly as a
// request without `r` would be: by Photon.
describe("image-proxy spends cf-image quota only on event images", () => {
  const variant = { url: SRC, w: "256", q: "50", output: "jpeg" };

  it("serves a URL no event uses through Photon, not cf.image", async () => {
    const { d, fetchMock, store, isKnownImage } = deps(photonResizer, imageResponse());
    isKnownImage.mockResolvedValue(false);
    const url = proxied({ ...variant, url: `${SRC}?junk=1`, r: "cf-image" }).url;
    const res = await handleRequest(new Request(url), d);

    expect(res.status).toBe(200);
    expect(res.headers.get("cf-resized")).toBeNull();
    expect(cfOf(fetchMock.mock.calls[0]?.[1])?.image).toBeUndefined();
    expect(photon.encodeCalls).toEqual([["jpeg", 50]]);
    expect([...store.keys()]).toEqual([`${url}&__v=v3`]);
  });

  it("transforms an event image through cf.image", async () => {
    const { d, fetchMock, isKnownImage } = deps(photonResizer, resizedResponse());
    const res = await handleRequest(proxied({ ...variant, r: "cf-image" }), d);

    expect(res.headers.get("cf-resized")).toMatch(/^internal=ok/);
    expect(cfOf(fetchMock.mock.calls[0]?.[1])?.image).toBeDefined();
    expect(isKnownImage).toHaveBeenCalledWith(SRC);
  });

  // `image_url` holds the string as scraped. `new URL(src).toString()` would
  // percent-encode SISTIC's literal spaces and never match the row.
  it("checks the url param exactly as sent, not a re-serialised URL", async () => {
    const spaced = "https://www.sistic.com.sg/sites/default/files/2026-02/Sunil0426 436x326 2.jpg";
    const { d, isKnownImage } = deps(photonResizer, resizedResponse());
    await handleRequest(proxied({ ...variant, url: spaced, r: "cf-image" }), d);

    expect(isKnownImage).toHaveBeenCalledWith(spaced);
  });

  it("serves a cached cf-image variant without asking again", async () => {
    const { d, fetchMock, isKnownImage } = deps(photonResizer, resizedResponse());
    await handleRequest(proxied({ ...variant, r: "cf-image" }), d);
    const res = await handleRequest(proxied({ ...variant, r: "cf-image" }), d);

    expect(res.status).toBe(200);
    expect(isKnownImage).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("never asks for a Photon request", async () => {
    const { d, isKnownImage } = deps(photonResizer, imageResponse());
    await handleRequest(proxied(variant), d);

    expect(isKnownImage).not.toHaveBeenCalled();
  });

  // The gate is on the backend, not on `r`: a RESIZER=cf-image deploy would
  // otherwise reopen the same hole for every request.
  it("also gates a RESIZER=cf-image deploy without r", async () => {
    const { d, fetchMock, isKnownImage } = deps(cfImageResizer, imageResponse());
    isKnownImage.mockResolvedValue(false);
    const res = await handleRequest(proxied(variant), d);

    expect(res.status).toBe(200);
    expect(cfOf(fetchMock.mock.calls[0]?.[1])?.image).toBeUndefined();
    expect(photon.encodeCalls).toEqual([["jpeg", 50]]);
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

  // The cf-image quota gate looks the source up in Supabase before cf.image
  // runs, so a cf-image request makes that lookup its FIRST fetch.
  const SUPABASE = { SUPABASE_URL: "https://abc.supabase.co", SUPABASE_ANON_KEY: "anon" };
  const eventRow = () =>
    new Response(JSON.stringify([{ id: "e1" }]), {
      headers: { "Content-Type": "application/json" },
    });

  it("uses cf.image when RESIZER=cf-image", async () => {
    const { fetchMock, store } = stubRuntime(eventRow(), resizedResponse());
    const res = await worker.fetch(proxied({ url: SRC, w: "256", q: "50", output: "jpeg" }), {
      RESIZER: "cf-image",
      ...SUPABASE,
    });
    expect(res.status).toBe(200);
    expect(String(fetchMock.mock.calls[0]?.[0])).toMatch(
      /^https:\/\/abc\.supabase\.co\/rest\/v1\//,
    );
    expect(cfOf(fetchMock.mock.calls[1]?.[1])?.image).toBeDefined();
    expect([...store.keys()]).toContainEqual(expect.stringMatching(/&__v=cf1$/));
  });

  it("honours r=cf-image on top of the unset (Photon) RESIZER", async () => {
    const { fetchMock, store } = stubRuntime(eventRow(), resizedResponse());
    const res = await worker.fetch(
      proxied({ url: SRC, w: "256", q: "50", output: "jpeg", r: "cf-image" }),
      SUPABASE,
    );
    expect(res.status).toBe(200);
    expect(cfOf(fetchMock.mock.calls[1]?.[1])?.image).toBeDefined();
    expect([...store.keys()]).toContainEqual(expect.stringMatching(/&__v=cf1$/));
  });

  // Fail closed: a deploy missing the Supabase secrets must not spend quota
  // on anything — it serves r=cf-image through Photon, with no lookup at all.
  it("serves r=cf-image through Photon when the Supabase secrets are missing", async () => {
    const { fetchMock, store } = stubRuntime(imageResponse());
    const res = await worker.fetch(
      proxied({ url: SRC, w: "256", q: "50", output: "jpeg", r: "cf-image" }),
      {},
    );
    expect(res.status).toBe(200);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(cfOf(fetchMock.mock.calls[0]?.[1])?.image).toBeUndefined();
    expect([...store.keys()][0]).toMatch(/&__v=v3$/);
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
