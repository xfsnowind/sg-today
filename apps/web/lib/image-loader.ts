import type { ImageLoaderProps } from "next/image";

// Custom Next.js Image loader pointing at our self-hosted Cloudflare Worker
// proxy (workers/image-proxy). The Worker fetches the upstream image with
// browser-style headers (so SG .gov.sg CDNs don't 403 us), runs Photon WASM
// resize + WebP encode, and edge-caches the output for 30 days.
export default function imageLoader({ src, width, quality }: ImageLoaderProps): string {
  if (typeof src !== "string" || !/^https?:\/\//i.test(src)) {
    return src;
  }
  const params = new URLSearchParams({
    url: src,
    w: String(width),
    q: String(quality ?? 75),
    output: "webp",
  });
  return `https://img.sgtoday.sg/?${params.toString()}`;
}
