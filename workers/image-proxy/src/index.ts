import { EDGE_CACHE_TTL_S, SHORT_TTL_S, errorResponse, imageResponse } from "./http";
import { cfImageResizer } from "./resizers/cf-image";
import { photonResizer } from "./resizers/photon";
import type { OutputFormat, ResizeJob, Resizer } from "./resizers/types";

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
  // Organiser-supplied covers hosted off the source's own CDN (2026-11-30):
  // libcal (nlb) events uploaded to ImgBB, and lu.ma events using an Unsplash
  // photo. Both are public image hosts, so this widens what the proxy will
  // fetch to anything on them — still images only, still width/quality-capped.
  "i.ibb.co",
  "images.unsplash.com",
]);

const MAX_WIDTH = 2048;
const MIN_WIDTH = 16;
const DEFAULT_WIDTH = 640;
const DEFAULT_QUALITY = 75;
const MIN_QUALITY = 40;
const MAX_QUALITY = 95;

export interface Env {
  // Which resize backend serves cache misses: "photon" (default) or
  // "cf-image". Set in wrangler.toml [vars]; switching is a redeploy, not a
  // code change. See src/resizers/ for what each one trades off (#66).
  RESIZER?: string;
}

const RESIZERS: Record<Resizer["name"], Resizer> = {
  photon: photonResizer,
  "cf-image": cfImageResizer,
};

function resizerNamed(raw: string): Resizer | undefined {
  const name = raw.trim().toLowerCase();
  return Object.hasOwn(RESIZERS, name) ? RESIZERS[name as Resizer["name"]] : undefined;
}

// Photon is the default because it needs no dashboard setup: cf.image is
// silently ignored until Images → Transformations is enabled on the zone.
export function pickResizer(env: Env): Resizer {
  const picked = resizerNamed(env.RESIZER ?? "photon");
  if (picked) return picked;
  // A typo must not take image serving down.
  console.log("unknown RESIZER, falling back to photon:", env.RESIZER);
  return photonResizer;
}

// Per-request override: `r=cf-image` / `r=photon` on the image URL. The worker
// cannot tell which page an image is for (a cross-origin <img> sends only
// `Referer: https://sgtoday.sg/`), so a page that wants the other backend asks
// for it on the URL its image loader builds. Absent or unknown → the RESIZER
// default, so a request without `r` is unchanged.
// Not logged: it is public input, and a junk value is harmless.
function requestResizer(raw: string | null, fallback: Resizer): Resizer {
  return (raw !== null && resizerNamed(raw)) || fallback;
}

export interface ProxyDeps {
  fetch: typeof fetch;
  cache: Pick<Cache, "match" | "put">;
  // The default backend (RESIZER); a request's `r` param can override it.
  resizer: Resizer;
}

export async function handleRequest(request: Request, deps: ProxyDeps): Promise<Response> {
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
  const format = outputFormat(reqUrl.searchParams.get("output"));

  const resizer = requestResizer(reqUrl.searchParams.get("r"), deps.resizer);

  const requested: ResizeJob = { src: parsed.toString(), width, quality, format };
  const job = resizer.normalize?.(requested) ?? requested;

  // Bump a backend's cacheVersion whenever its resize/encode logic changes so
  // stale outputs stop serving from the 30-day edge cache. A normalising
  // backend is keyed on the normalised job, so junk params (`r` included)
  // cannot fan out into fresh misses; Photon keeps the raw-URL key its v3
  // cache was built on.
  const cacheKey = new Request(
    resizer.normalize
      ? `${reqUrl.origin}/?${new URLSearchParams({
          url: job.src,
          w: String(job.width),
          q: String(job.quality),
          output: job.format,
          __v: resizer.cacheVersion,
        })}`
      : `${request.url}&__v=${resizer.cacheVersion}`,
    { method: "GET" },
  );
  const cached = await deps.cache.match(cacheKey);
  if (cached) return cached;

  const result = await resizer.resize(job, deps.fetch);
  if (result.kind === "error") {
    return errorResponse(result.message, result.status);
  }
  if (!result.edgeCache) {
    return imageResponse(result.body, result.contentType, {
      maxAge: SHORT_TTL_S,
      immutable: false,
      cfResized: result.cfResized,
    });
  }
  const res = imageResponse(result.body, result.contentType, {
    maxAge: EDGE_CACHE_TTL_S,
    immutable: true,
    cfResized: result.cfResized,
  });
  await deps.cache.put(cacheKey, res.clone());
  return res;
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    return handleRequest(request, { fetch, cache: caches.default, resizer: pickResizer(env) });
  },
};

function outputFormat(raw: string | null): OutputFormat {
  const v = (raw ?? "webp").toLowerCase();
  if (v === "webp") return "webp";
  if (v === "jpeg" || v === "jpg") return "jpeg";
  return "png";
}

function clamp(value: number, min: number, max: number, fallback: number): number {
  if (!Number.isFinite(value) || value <= 0) return fallback;
  return Math.min(max, Math.max(min, value));
}
