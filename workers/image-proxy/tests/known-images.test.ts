import { describe, it, expect, vi } from "vitest";
import { NEGATIVE_TTL_S, knownImageChecker } from "../src/known-images";

// The cf-image backend spends a monthly quota (5,000 unique transformations on
// the Free plan), and `r=cf-image` is public input. Every allowed host serves
// far more images than we display — and a junk query string on ONE allowed
// image is a fresh "unique" source to Cloudflare — so the only bound that holds
// is "images we actually scraped". This checker asks Supabase whether a source
// URL is some event's `image_url`.

const BASE = "https://abc.supabase.co";
const KEY = "anon-key";
const ORIGIN = "https://img.sgtoday.sg";
// Real shapes from production rows: a space in the path, colons in an AEM URN,
// and a query string that is part of the identity (Unsplash).
const SISTIC = "https://www.sistic.com.sg/sites/default/files/2026-02/Sunil0426 436x326 2.jpg";
const KALLANG =
  "https://asset.thekallang.com.sg/adobe/assets/urn:aaid:aem:c95a74f5-79fe-4ab4/as/asset.png";
const UNSPLASH =
  "https://images.unsplash.com/photo-1592982141023-3cf494b6f80d?crop=entropy&cs=tinysrgb&w=1080";

function rows(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function setup(...responses: (Response | Error)[]) {
  const fetchMock = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => {
    const next = responses.shift();
    if (!next) throw new Error("unexpected fetch");
    if (next instanceof Error) throw next;
    return next;
  });
  const store = new Map<string, Response>();
  const cache = {
    match: vi.fn(async (req: Request) => store.get(req.url)?.clone()),
    put: vi.fn(async (req: Request, res: Response) => void store.set(req.url, res)),
  };
  const check = knownImageChecker({
    supabaseUrl: BASE,
    anonKey: KEY,
    fetch: fetchMock as unknown as typeof fetch,
    cache,
    cacheOrigin: ORIGIN,
  });
  return { check, fetchMock, cache, store };
}

describe("knownImageChecker", () => {
  it.each([
    ["a space in the path", SISTIC],
    ["colons in an AEM URN", KALLANG],
    ["a query string that is part of the URL", UNSPLASH],
  ])("asks PostgREST for an exact image_url match (%s)", async (_shape, src) => {
    const { check, fetchMock } = setup(rows([{ id: "e1" }]));

    expect(await check(src)).toBe(true);
    const [input, init] = fetchMock.mock.calls[0]!;
    const url = new URL(String(input));
    expect(`${url.origin}${url.pathname}`).toBe(`${BASE}/rest/v1/events`);
    // The whole source URL is ONE filter value — its own `&`/`?` must not
    // split into extra PostgREST params.
    expect(url.searchParams.get("image_url")).toBe(`eq.${src}`);
    expect(url.searchParams.get("select")).toBe("id");
    expect(url.searchParams.get("limit")).toBe("1");
    expect([...url.searchParams.keys()].sort()).toEqual(["image_url", "limit", "select"]);
    const headers = new Headers(init?.headers);
    expect(headers.get("apikey")).toBe(KEY);
    expect(headers.get("authorization")).toBe(`Bearer ${KEY}`);
  });

  // Workers' global fetch throws "Illegal invocation" unless called with no
  // receiver. `opts.fetch(url)` passes `opts` as `this` — the first production
  // deploy (c7e760f9) failed every lookup that way and, failing closed, served
  // all cf-image traffic through Photon.
  it("calls fetch without a receiver, as the Workers runtime requires", async () => {
    const workersFetch = function (this: unknown, _input: RequestInfo | URL) {
      if (this !== undefined && this !== globalThis) {
        return Promise.reject(new TypeError("Illegal invocation"));
      }
      return Promise.resolve(rows([{ id: "e1" }]));
    };
    const check = knownImageChecker({
      supabaseUrl: BASE,
      anonKey: KEY,
      fetch: workersFetch as unknown as typeof fetch,
      cache: { match: async () => undefined, put: async () => {} },
      cacheOrigin: ORIGIN,
    });
    expect(await check(SISTIC)).toBe(true);
  });

  it("tolerates a trailing slash on the Supabase URL", async () => {
    const fetchMock = vi.fn(async (_input: RequestInfo | URL) => rows([{ id: "e1" }]));
    const check = knownImageChecker({
      supabaseUrl: `${BASE}/`,
      anonKey: KEY,
      fetch: fetchMock as unknown as typeof fetch,
      cache: { match: async () => undefined, put: async () => {} },
      cacheOrigin: ORIGIN,
    });
    expect(await check(SISTIC)).toBe(true);
    expect(String(fetchMock.mock.calls[0]?.[0])).toMatch(
      /^https:\/\/abc\.supabase\.co\/rest\/v1\/events\?/,
    );
  });

  it("says no when no event uses the URL, and remembers it for an hour", async () => {
    const { check, fetchMock, store } = setup(rows([]));

    expect(await check(`${SISTIC}?junk=1`)).toBe(false);
    expect(await check(`${SISTIC}?junk=1`)).toBe(false);
    // A flood of the same junk URL costs Supabase one query, not one per hit.
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [entry] = [...store.values()];
    expect(entry?.headers.get("cache-control")).toBe(`public, max-age=${NEGATIVE_TTL_S}`);
  });

  it("does not cache a yes — the transformed image's own edge entry does that", async () => {
    const { check, cache } = setup(rows([{ id: "e1" }]));
    expect(await check(SISTIC)).toBe(true);
    expect(cache.put).not.toHaveBeenCalled();
  });

  // Fail closed: any doubt means "not ours", so the request is served by
  // Photon instead — an image still renders, the quota is not spent. A
  // transient failure is NOT negatively cached, so it retries next request.
  it.each([
    ["a non-OK status", rows({ message: "JWT expired" }, 401)],
    ["a network error", new Error("connect ECONNREFUSED")],
    ["a non-JSON body", new Response("<html>gateway</html>", { status: 200 })],
    ["a non-array body", rows({ id: "e1" })],
  ])("fails closed on %s without caching the answer", async (_why, response) => {
    const { check, cache } = setup(response);
    expect(await check(SISTIC)).toBe(false);
    expect(cache.put).not.toHaveBeenCalled();
  });

  it.each([
    ["no Supabase URL", { anonKey: KEY }],
    ["no anon key", { supabaseUrl: BASE }],
  ])("fails closed with %s, without any network call", async (_why, cfg) => {
    const fetchMock = vi.fn();
    const check = knownImageChecker({
      ...cfg,
      fetch: fetchMock as unknown as typeof fetch,
      cache: { match: async () => undefined, put: async () => {} },
      cacheOrigin: ORIGIN,
    });
    expect(await check(SISTIC)).toBe(false);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
