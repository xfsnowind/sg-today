import type { NextConfig } from "next";
import createNextIntlPlugin from "next-intl/plugin";

const withNextIntl = createNextIntlPlugin("./i18n/request.ts");

const config: NextConfig = {
  transpilePackages: [
    "@sg-today/types",
    "@sg-today/supabase-client",
    "@sg-today/analytics",
    "@sg-today/rule-safety",
  ],
  images: {
    // Custom loader → workers/image-proxy on img.sgtoday.sg. The Worker
    // resizes via Photon WASM, returns WebP, and edge-caches at Cloudflare.
    // Bypasses the original 15 MB un-resized payload Lighthouse flagged on
    // the default /_next/image proxy.
    loader: "custom",
    loaderFile: "./lib/image-loader.ts",
    minimumCacheTTL: 31536000,
    remotePatterns: [{ protocol: "https", hostname: "**" }],
    // No image on the site renders wider than 220 CSS px (event card, exhibition
    // card). Even at DPR 3 that's 660 physical pixels, so 750w is enough for
    // the largest realistic case. Trimming deviceSizes prevents next/image from
    // emitting 1080w/1920w/2048w/3840w variants — Chrome on mobile was picking
    // 1080w for 200px cards, fetching 200+ KiB per image.
    deviceSizes: [640, 750],
    imageSizes: [16, 32, 48, 64, 96, 128, 256, 384, 512],
  },
  experimental: {
    // Inline first-paint CSS into the SSR'd HTML so a render-blocking
    // <link rel="stylesheet"> round-trip drops from the LCP critical path.
    inlineCss: true,
  },
  // Hide the Next.js dev build-activity indicator in E2E tests — it renders
  // as a fixed bottom-left element that intercepts pointer events on the
  // mobile visit-date bottom sheet's Apply button in a 375 × 812 viewport.
  devIndicators: false,
  // Note: the RFC 8288 Link headers (sitemap + llms.txt) are appended in
  // `middleware.ts` instead of here. next-intl middleware writes its own
  // Link header for hreflang alternates, which would otherwise clobber any
  // response Link set via next.config `headers()`. Appending in middleware
  // co-exists with hreflang entries.
};

export default withNextIntl(config);
