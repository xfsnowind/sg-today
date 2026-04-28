import type { ImageLoaderProps } from "next/image";

// Custom loader proxying through wsrv.nl (free, CDN-backed, on-the-fly resize +
// WebP conversion). Bypasses the Cloudflare next-on-pages limitation where
// /_next/image returns the source image largely untransformed without a paid
// Cloudflare Image Resizing add-on.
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
  return `https://wsrv.nl/?${params.toString()}`;
}
