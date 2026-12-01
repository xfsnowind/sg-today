import type { ImageLoaderProps } from "next/image";

// Custom Next.js Image loader pointing at our self-hosted Cloudflare Worker
// proxy (workers/image-proxy). The Worker fetches the upstream image with
// browser-style headers (so SG .gov.sg CDNs don't 403 us), resizes it with the
// backend selected by `RESIZER` in workers/image-proxy/wrangler.toml (Photon
// in-Worker, or Cloudflare Images `cf.image`), and edge-caches the output.
export default function imageLoader(props: ImageLoaderProps): string {
  return proxyUrl(props);
}

// Same URL plus `r=cf-image`: the proxy resizes this one with Cloudflare Images
// instead of its RESIZER default (Photon). It has to ride on the URL — the
// Worker cannot tell which page an image is for, since a cross-origin <img>
// sends only `Referer: https://sgtoday.sg/`. Passed as the `loader` prop on the
// cards of /concerts (EventCard via ConcertGrid) and /exhibitions
// (ExhibitionCard, so the home ExhibitionRail follows). The default export
// stays byte-identical: Photon's warmed edge cache is keyed on the raw URL.
export function cfImageLoader(props: ImageLoaderProps): string {
  return proxyUrl(props, "cf-image");
}

function proxyUrl({ src, width, quality }: ImageLoaderProps, resizer?: "cf-image"): string {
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
  if (resizer) params.set("r", resizer);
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
