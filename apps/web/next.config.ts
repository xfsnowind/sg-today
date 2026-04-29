import type { NextConfig } from "next";

const config: NextConfig = {
  transpilePackages: ["@sg-today/types", "@sg-today/supabase-client", "@sg-today/analytics"],
  images: {
    // Custom loader → workers/image-proxy on img.sgtoday.sg. The Worker
    // resizes via Photon WASM, returns WebP, and edge-caches at Cloudflare.
    // Bypasses the original 15 MB un-resized payload Lighthouse flagged on
    // the default /_next/image proxy.
    loader: "custom",
    loaderFile: "./lib/image-loader.ts",
    minimumCacheTTL: 31536000,
    remotePatterns: [{ protocol: "https", hostname: "**" }],
    // The largest card image on the site renders at ~440px wide (220 CSS px
    // at 2x DPR). Capping deviceSizes at 1080 stops next/image from emitting
    // 1920w/2048w/3840w srcset variants — the browser was occasionally
    // picking 640w+ for 220px cards, costing 300–500 KiB per image.
    deviceSizes: [640, 750, 828, 1080],
    imageSizes: [16, 32, 48, 64, 96, 128, 256, 384, 512],
  },
  experimental: {
    // Inline first-paint CSS into the SSR'd HTML so a render-blocking
    // <link rel="stylesheet"> round-trip drops from the LCP critical path.
    inlineCss: true,
  },
};

export default config;
