// Browser-style headers so origin CDNs (especially *.gov.sg) accept the fetch.
export const FETCH_HEADERS: HeadersInit = {
  "User-Agent":
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36",
  Accept: "image/avif,image/webp,image/png,image/jpeg,image/*;q=0.8,*/*;q=0.5",
  "Accept-Language": "en-SG,en;q=0.9",
};

export const EDGE_CACHE_TTL_S = 60 * 60 * 24 * 30;
// A short-lived response is served for an hour and never edge-cached, so the
// next request after a transient failure gets resized again.
export const SHORT_TTL_S = 60 * 60;
export const ORIGIN_CACHE_TTL_S = 60 * 60 * 24 * 7;

export async function tryFetch(
  fetchImpl: typeof fetch,
  url: string,
  init: RequestInit,
): Promise<Response | null> {
  try {
    return await fetchImpl(url, init);
  } catch (err) {
    console.log("fetch threw", new URL(url).hostname, String(err));
    return null;
  }
}

export function isImage(res: Response): boolean {
  return (res.headers.get("content-type") ?? "").toLowerCase().startsWith("image/");
}

export function imageResponse(
  body: Uint8Array,
  contentType: string,
  { maxAge, immutable, cfResized }: { maxAge: number; immutable: boolean; cfResized?: string },
): Response {
  const headers = new Headers({
    "Content-Type": contentType,
    "Cache-Control": `public, max-age=${maxAge}${immutable ? ", immutable" : ""}`,
    "Access-Control-Allow-Origin": "*",
    "Cross-Origin-Resource-Policy": "cross-origin",
    "Timing-Allow-Origin": "*",
    Vary: "Accept",
  });
  // Forwarded from Cloudflare Images. This Response is built fresh, so without
  // it a client could not tell a real resize from the untransformed original.
  if (cfResized !== undefined) headers.set("Cf-Resized", cfResized);
  return new Response(body, { headers });
}

// Errors are never cached anywhere: a transient origin 429 or 5xx must not
// pin a broken image for the next visitor.
export function errorResponse(message: string, status: number): Response {
  return new Response(message, {
    status,
    headers: {
      "Content-Type": "text/plain;charset=UTF-8",
      "Cache-Control": "no-store",
      "Access-Control-Allow-Origin": "*",
    },
  });
}
