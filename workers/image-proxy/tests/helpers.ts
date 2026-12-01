import { vi } from "vitest";
import type { ProxyDeps } from "../src/index";
import type { Resizer } from "../src/resizers/types";

export const SRC = "https://www.sistic.com.sg/sites/default/files/2026-09/a.jpg";
export const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]);

export function proxied(params: Record<string, string>, path = "/"): Request {
  return new Request(`https://img.sgtoday.sg${path}?${new URLSearchParams(params)}`);
}

/** An origin (or untransformed) image: no `Cf-Resized` header. */
export function imageResponse(body = JPEG, type = "image/jpeg"): Response {
  return new Response(body, { status: 200, headers: { "Content-Type": type } });
}

/** What Cloudflare Images returns after it actually resized something. */
export function resizedResponse(body = JPEG): Response {
  return new Response(body, {
    status: 200,
    headers: { "Content-Type": "image/jpeg", "Cf-Resized": "internal=ok/- q=0 n=12" },
  });
}

/** A fake edge cache + fetch. `responses` are served to fetch in call order. */
export function deps(resizer: Resizer, ...responses: (Response | Error)[]) {
  const store = new Map<string, Response>();
  const fetchMock = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => {
    const next = responses.shift();
    if (!next) throw new Error("unexpected fetch");
    if (next instanceof Error) throw next;
    return next;
  });
  const cache = {
    match: vi.fn(async (req: Request) => store.get(req.url)?.clone()),
    put: vi.fn(async (req: Request, res: Response) => {
      store.set(req.url, res);
    }),
  };
  // Every source counts as an event image unless a test says otherwise — the
  // quota gate has its own tests in index.test.ts / known-images.test.ts.
  const isKnownImage = vi.fn(async (_src: string) => true);
  const d: ProxyDeps = {
    fetch: fetchMock as unknown as typeof fetch,
    cache,
    resizer,
    isKnownImage,
  };
  return { d, fetchMock, cache, store, isKnownImage };
}

type CfInit = RequestInit & {
  cf?: { image?: Record<string, unknown>; cacheTtl?: number; cacheEverything?: boolean };
};
export const cfOf = (init: unknown) => (init as CfInit | undefined)?.cf;
