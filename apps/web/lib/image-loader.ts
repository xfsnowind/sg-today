import type { ImageLoaderProps } from "next/image";

// Custom Next.js Image loader pointing at our self-hosted Cloudflare Worker
// proxy (workers/image-proxy). The Worker fetches the upstream image with
// browser-style headers (so SG .gov.sg CDNs don't 403 us), runs Photon WASM
// resize + WebP encode, and edge-caches the output for 30 days.
export default function imageLoader({ src, width, quality }: ImageLoaderProps): string {
  if (typeof src !== "string" || !/^https?:\/\//i.test(src)) {
    return src;
  }
  // We default to JPEG, not WebP. Photon WASM's `get_bytes_webp()` only emits
  // *lossless* WebP and silently ignores the quality knob — Lighthouse was
  // flagging 200+ KiB card thumbnails because of this. JPEG with quality=50
  // brings the same 512w card down to ~30 KiB, and Cloudflare's edge will
  // transparently upgrade JPEG → AVIF for browsers that accept it via Polish.
  const params = new URLSearchParams({
    url: src,
    w: String(width),
    q: String(quality ?? 75),
    output: "jpeg",
  });
  return `https://img.sgtoday.sg/?${params.toString()}`;
}
