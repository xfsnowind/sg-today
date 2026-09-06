import { PhotonImage, resize, SamplingFilter } from "@cf-wasm/photon";

interface Env {}

// Whitelisted upstream hosts. Anything not on this list returns 403 so the
// worker isn't usable as an open image proxy. Add new hostnames as new event
// sources land — `wrangler tail` will surface 403s for "host not allowed".
const ALLOWED_HOSTS = new Set([
  "assets.content.stb.gov.sg",
  "www.nationalgallery.sg",
  "www.nparks.gov.sg",
  "www.sistic.com.sg",
  "img.evbuc.com",
  "cdn.evbuc.com",
  "secure.meetupstatic.com",
  "secure-content.meetupstatic.com",
  "www.eventbrite.sg",
  "www.eventbrite.com",
  "cdn.eventbrite.com",
  "img1.eventbrite.com",
  "media.eventbrite.com",
  "events.nlb.gov.sg",
  "www.nlb.gov.sg",
  "d329ms1y997xa5.cloudfront.net",
  "file.go.gov.sg",
  "nlb.libcal.com",
  "www.onepa.gov.sg",
  "www.sentosa.com.sg",
  "www.mandai.com",
  "www.gardensbythebay.com.sg",
  "www.thekallang.com.sg",
  // The Kallang's AEM rebuild serves event artwork from a SEPARATE asset host
  // (`/adobe/assets/urn:aaid:aem:<uuid>/as/asset.png`), so allowing the site
  // host was not enough: every thekallang concert image 403'd with "host not
  // allowed" while the origin returned 200. The site host still appears on
  // older rows (`/content/dam/...`), so BOTH are needed.
  "asset.thekallang.com.sg",
  "www.esplanade.com",
  "www.visitsingapore.com",
  "dtvrvhzaa8b2y.cloudfront.net",
  "images.lumacdn.com",
  "www.heritage.sg",
]);

// Browser-style headers so origin CDNs (especially *.gov.sg) accept the fetch.
const FETCH_HEADERS: HeadersInit = {
  "User-Agent":
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36",
  Accept: "image/avif,image/webp,image/png,image/jpeg,image/*;q=0.8,*/*;q=0.5",
  "Accept-Language": "en-SG,en;q=0.9",
};

const MAX_WIDTH = 2048;
const MIN_WIDTH = 16;
const DEFAULT_WIDTH = 640;
const DEFAULT_QUALITY = 75;
const MIN_QUALITY = 40;
const MAX_QUALITY = 95;
const EDGE_CACHE_TTL_S = 60 * 60 * 24 * 30;

export default {
  async fetch(request: Request, _env: Env, _ctx: ExecutionContext): Promise<Response> {
    // Handle CORS preflight. Without this, any cross-origin <img> request that
    // the browser deems "non-simple" (e.g. with cache-control headers, or with
    // certain Next.js internal fetch hints) blocks at the OPTIONS layer and
    // surfaces as `Failed to fetch` on the page.
    if (request.method === "OPTIONS") {
      return new Response(null, {
        status: 204,
        headers: {
          "Access-Control-Allow-Origin": "*",
          "Access-Control-Allow-Methods": "GET, HEAD, OPTIONS",
          "Access-Control-Allow-Headers": "*",
          "Access-Control-Max-Age": "86400",
        },
      });
    }
    if (request.method !== "GET" && request.method !== "HEAD") {
      return new Response("method not allowed", { status: 405 });
    }

    const reqUrl = new URL(request.url);

    if (reqUrl.pathname === "/health") {
      return new Response("ok", { status: 200, headers: { "Content-Type": "text/plain" } });
    }

    const src = reqUrl.searchParams.get("url");
    if (!src) {
      return new Response("missing ?url= parameter", { status: 400 });
    }

    let parsed: URL;
    try {
      parsed = new URL(src);
    } catch {
      return new Response("invalid url", { status: 400 });
    }
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
      return new Response("only http(s) urls allowed", { status: 400 });
    }
    if (!ALLOWED_HOSTS.has(parsed.hostname)) {
      console.log("blocked", parsed.hostname);
      return new Response(`host not allowed: ${parsed.hostname}`, { status: 403 });
    }

    const width = clamp(
      parseInt(reqUrl.searchParams.get("w") ?? "", 10),
      MIN_WIDTH,
      MAX_WIDTH,
      DEFAULT_WIDTH,
    );
    const quality = clamp(
      parseInt(reqUrl.searchParams.get("q") ?? "", 10),
      MIN_QUALITY,
      MAX_QUALITY,
      DEFAULT_QUALITY,
    );
    const format = (reqUrl.searchParams.get("output") ?? "webp").toLowerCase();

    // Bump CACHE_VERSION whenever resize/encode logic changes so previously
    // pass-through'd large images don't keep serving from edge cache for 30 days.
    const CACHE_VERSION = "v3";
    const cache = caches.default;
    const cacheKey = new Request(`${request.url}&__v=${CACHE_VERSION}`, { method: "GET" });
    const cached = await cache.match(cacheKey);
    if (cached) return cached;

    const upstream = await fetch(parsed.toString(), {
      headers: FETCH_HEADERS,
      cf: {
        cacheTtl: 60 * 60 * 24 * 7,
        cacheEverything: true,
      },
    });

    if (!upstream.ok) {
      console.log("upstream", upstream.status, parsed.hostname);
      return new Response(`upstream ${upstream.status}`, { status: upstream.status });
    }

    const buf = new Uint8Array(await upstream.arrayBuffer());
    const upstreamMime = upstream.headers.get("content-type") ?? "image/jpeg";

    // Hard ceiling at ~12 MB so a pathological response can't pin the worker.
    // Below that we always *try* Photon — the decode/resize/encode paths each
    // have their own try/catch that falls back to pass-through, so there's no
    // point short-circuiting on size alone (a 4 MB PNG in front of an LCP is
    // strictly worse to pass through than to attempt to recompress).
    const PHOTON_HARD_CEILING = 12 * 1024 * 1024;
    if (buf.byteLength > PHOTON_HARD_CEILING) {
      console.log(
        "source over hard ceiling, passing through",
        parsed.hostname,
        upstreamMime,
        buf.byteLength,
      );
      return cacheResponse(buf, upstreamMime, cache, cacheKey);
    }

    let img: PhotonImage;
    try {
      img = PhotonImage.new_from_byteslice(buf);
    } catch (err) {
      console.log("decode failed, passing through", parsed.hostname, String(err));
      return cacheResponse(buf, upstreamMime, cache, cacheKey);
    }

    const srcW = img.get_width();
    const srcH = img.get_height();
    const targetW = Math.min(width, srcW);
    const targetH = Math.max(1, Math.round((srcH * targetW) / srcW));

    // Resize + encode are both CPU-bound WASM calls that can blow the Worker's
    // 10ms CPU budget on large PNG sources (decoded to RGBA). When that
    // happens, fall back to streaming the upstream bytes through unmodified —
    // a 200 KiB pass-through is still better than a Failed-to-fetch that
    // breaks the <img> tag.
    let outBytes: Uint8Array;
    let outMime: string;
    try {
      let outImg = img;
      try {
        if (targetW < srcW) {
          outImg = resize(img, targetW, targetH, SamplingFilter.Lanczos3);
        }
        if (format === "webp") {
          outBytes = outImg.get_bytes_webp();
          outMime = "image/webp";
        } else if (format === "jpeg" || format === "jpg") {
          outBytes = outImg.get_bytes_jpeg(quality);
          outMime = "image/jpeg";
        } else {
          outBytes = outImg.get_bytes();
          outMime = "image/png";
        }
      } finally {
        if (outImg !== img) outImg.free();
      }
    } catch (err) {
      console.log("resize/encode failed, passing through", parsed.hostname, targetW, String(err));
      img.free();
      return cacheResponse(buf, upstreamMime, cache, cacheKey);
    }
    img.free();

    return cacheResponse(outBytes, outMime, cache, cacheKey);
  },
};

function clamp(value: number, min: number, max: number, fallback: number): number {
  if (!Number.isFinite(value) || value <= 0) return fallback;
  return Math.min(max, Math.max(min, value));
}

async function cacheResponse(
  body: Uint8Array,
  contentType: string,
  cache: Cache,
  cacheKey: Request,
): Promise<Response> {
  const headers = new Headers({
    "Content-Type": contentType,
    "Cache-Control": `public, max-age=${EDGE_CACHE_TTL_S}, immutable`,
    "Access-Control-Allow-Origin": "*",
    "Cross-Origin-Resource-Policy": "cross-origin",
    "Timing-Allow-Origin": "*",
    Vary: "Accept",
  });
  const res = new Response(body, { headers });
  await cache.put(cacheKey, res.clone());
  return res;
}
