import type { ImageLoaderProps } from "next/image";

// Custom Next.js Image loader pointing at our self-hosted Cloudflare Worker
// proxy (workers/image-proxy). The Worker fetches the upstream image with
// browser-style headers (so SG .gov.sg CDNs don't 403 us), resizes it with the
// backend selected by `RESIZER` in workers/image-proxy/wrangler.toml (Photon
// in-Worker, or Cloudflare Images `cf.image`), and edge-caches the output.
export default function imageLoader({ src, width, quality }: ImageLoaderProps): string {
  if (typeof src !== "string" || !/^https?:\/\//i.test(src)) {
    return src;
  }
  // One fixed output format. Each distinct output is another edge-cache key,
  // and on the cf-image backend a separately billed transformation (#66), so
  // negotiating per browser would multiply both. JPEG originally won because the old Photon
  // encoder only emitted lossless WebP and ignored quality (200+ KiB cards);
  // JPEG at quality=50 keeps a 512w card at ~30 KiB.
  const params = new URLSearchParams({
    url: src,
    w: String(width),
    q: String(quality ?? 75),
    output: "jpeg",
  });
  // Overridable so the proxy can be exercised locally. The Worker is not in
  // CI and does not auto-deploy, so with a hardcoded URL a local page always
  // hit the LIVE worker — an `ALLOWED_HOSTS` addition was unverifiable until
  // after deploy, and every thekallang image 403'd on localhost even with the
  // fix already applied in the worker source. Run `wrangler dev` in
  // `workers/image-proxy` and set:
  //   NEXT_PUBLIC_IMAGE_PROXY=http://localhost:8788
  const base = (process.env.NEXT_PUBLIC_IMAGE_PROXY || "https://img.sgtoday.sg").replace(
    /\/+$/,
    "",
  );
  return `${base}/?${params.toString()}`;
}
