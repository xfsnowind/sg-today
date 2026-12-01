import { FETCH_HEADERS, ORIGIN_CACHE_TTL_S, isImage, tryFetch } from "../http";
import type { Resizer } from "./types";

// The ONLY variants the cf-image path produces — must equal the web app's
// CARD_IMAGE_WIDTHS / CARD_IMAGE_QUALITY (apps/web/lib/image-variants.ts,
// pinned by tests/cf-image.test.ts). img.sgtoday.sg is public, and each
// distinct (image, width, quality, format) is a billed unique transformation:
// honouring the raw w (16-2048) × q (40-95) × 3 formats let any caller mint
// ~340k variants per allowed image and burn the monthly quota in minutes.
export const CF_IMAGE_WIDTHS = [256, 512] as const;
export const CF_IMAGE_QUALITY = 50;
const CF_IMAGE_FORMAT = "jpeg";

/**
 * Resize through Cloudflare Images (`cf.image`), outside this isolate (#66).
 *
 * The Photon path decodes and resizes in-Worker, and a cold burst of ~19
 * concurrent misses failed 16/19 on CPU and memory limits. Here the Worker
 * only does I/O, so neither limit applies.
 *
 * 🚨 Requires Images → Transformations enabled on the sgtoday.sg zone. Until it
 * is, cf.image is silently ignored: the response carries no `Cf-Resized`
 * header and is the full-size original — served briefly, never edge-cached.
 *
 * Billing: every distinct (source, width, quality, format) is one unique
 * transformation per calendar month — 5,000 free, then $0.50 / 1,000. The web
 * app requests exactly two widths at one quality (apps/web/lib/image-variants.ts).
 */
export const cfImageResizer: Resizer = {
  name: "cf-image",
  cacheVersion: "cf1",

  // Smallest allowed width that covers the request, else the largest: a
  // request for more than 512 gets 512 (what the web app's DPR-3 case gets).
  normalize(job) {
    const width = CF_IMAGE_WIDTHS.find((w) => w >= job.width) ?? CF_IMAGE_WIDTHS.at(-1)!;
    return { ...job, width, quality: CF_IMAGE_QUALITY, format: CF_IMAGE_FORMAT };
  },

  async resize({ src, width, quality, format }, fetchImpl) {
    const hostname = new URL(src).hostname;
    const resized = await tryFetch(fetchImpl, src, {
      headers: FETCH_HEADERS,
      // `scale-down` never enlarges — same as Photon's min(w, srcWidth): a
      // 436px SISTIC original must not be blown up to 512.
      cf: { image: { width, quality, format, fit: "scale-down" } },
    });

    // `Cf-Resized` says what happened: absent means resizing was never
    // attempted (Transformations is off for the zone), `err=<code>` means it
    // failed. Only a real resize earns the 30-day edge cache.
    const resizeHeader = resized?.headers.get("cf-resized") ?? null;
    if (resized?.ok && isImage(resized)) {
      const body = new Uint8Array(await resized.arrayBuffer());
      const contentType = resized.headers.get("content-type") ?? `image/${format}`;
      if (resizeHeader === null) {
        console.log("cf.image not applied — is Images Transformations enabled?", hostname);
        return { kind: "image", body, contentType, edgeCache: false };
      }
      if (!resizeHeader.includes("err=")) {
        return { kind: "image", body, contentType, edgeCache: true, cfResized: resizeHeader };
      }
    }
    console.log(
      "transform failed, trying original",
      hostname,
      resized?.status ?? "network",
      resizeHeader ?? "",
    );

    // The Free plan answers 9422 once the month's quota is spent, and some
    // sources Cloudflare cannot decode. The original is worse than a resized
    // image but far better than a broken <img>.
    const original = await tryFetch(fetchImpl, src, {
      headers: FETCH_HEADERS,
      cf: { cacheTtl: ORIGIN_CACHE_TTL_S, cacheEverything: true },
    });
    if (!original) return { kind: "error", status: 502, message: "upstream fetch failed" };
    if (!original.ok) {
      console.log("upstream", original.status, hostname);
      return { kind: "error", status: original.status, message: `upstream ${original.status}` };
    }
    if (!isImage(original)) {
      console.log("upstream non-image", original.headers.get("content-type"), hostname);
      return { kind: "error", status: 502, message: "upstream returned a non-image body" };
    }
    return {
      kind: "image",
      body: new Uint8Array(await original.arrayBuffer()),
      contentType: original.headers.get("content-type") ?? "application/octet-stream",
      edgeCache: false,
      // The err= code says why this is the original (9422 = quota spent).
      ...(resizeHeader !== null && { cfResized: resizeHeader }),
    };
  },
};
