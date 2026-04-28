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
  },
  experimental: {
    // Inline first-paint CSS into the SSR'd HTML so a render-blocking
    // <link rel="stylesheet"> round-trip drops from the LCP critical path.
    inlineCss: true,
  },
};

export default config;
