import { PhotonImage, resize, SamplingFilter } from "@cf-wasm/photon";
import { FETCH_HEADERS, ORIGIN_CACHE_TTL_S, tryFetch } from "../http";
import type { Resizer } from "./types";

// Hard ceiling at ~12 MB so a pathological response can't pin the worker.
// Below that we always *try* Photon — the decode/resize/encode paths each
// have their own try/catch that falls back to pass-through, so there's no
// point short-circuiting on size alone (a 4 MB PNG in front of an LCP is
// strictly worse to pass through than to attempt to recompress).
const PHOTON_HARD_CEILING = 12 * 1024 * 1024;

/**
 * In-Worker resize with Photon WASM — the pre-#66 production path, kept so the
 * backend can be switched back with `RESIZER=photon` and no code change.
 *
 * Known limit (#66): decode + resize + encode all run inside this isolate. A
 * cold burst of ~19 concurrent misses (one desktop first paint) failed 16/19 —
 * `exceededCpu` (Free plan 10 ms cap vs a median 92 ms resize) and
 * `exceededMemory` (parallel RGBA decodes sharing one 128 MB isolate). Fine
 * once the edge cache is warm; fragile for the first visitor after a scrape.
 */
export const photonResizer: Resizer = {
  name: "photon",
  // The namespace production warmed before #66 — switching back reuses it.
  cacheVersion: "v3",

  async resize({ src, width, quality, format }, fetchImpl) {
    const upstream = await tryFetch(fetchImpl, src, {
      headers: FETCH_HEADERS,
      cf: { cacheTtl: ORIGIN_CACHE_TTL_S, cacheEverything: true },
    });
    if (!upstream) return { kind: "error", status: 502, message: "upstream fetch failed" };
    if (!upstream.ok) {
      console.log("upstream", upstream.status, new URL(src).hostname);
      return { kind: "error", status: upstream.status, message: `upstream ${upstream.status}` };
    }

    const buf = new Uint8Array(await upstream.arrayBuffer());
    const upstreamMime = upstream.headers.get("content-type") ?? "image/jpeg";
    const passThrough = {
      kind: "image",
      body: buf,
      contentType: upstreamMime,
      edgeCache: true,
    } as const;

    if (buf.byteLength > PHOTON_HARD_CEILING) {
      console.log("source over hard ceiling, passing through", src, upstreamMime, buf.byteLength);
      return passThrough;
    }

    let img: PhotonImage;
    try {
      img = PhotonImage.new_from_byteslice(buf);
    } catch (err) {
      console.log("decode failed, passing through", new URL(src).hostname, String(err));
      return passThrough;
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
        } else if (format === "jpeg") {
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
      console.log("resize/encode failed, passing through", src, targetW, String(err));
      img.free();
      return passThrough;
    }
    img.free();

    return { kind: "image", body: outBytes, contentType: outMime, edgeCache: true };
  },
};
