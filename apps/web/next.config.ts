import type { NextConfig } from "next";

const config: NextConfig = {
  transpilePackages: ["@sg-today/types", "@sg-today/supabase-client", "@sg-today/analytics"],
  images: {
    // Cloudflare next-on-pages doesn't fully resize via /_next/image without
    // paid Image Resizing; route through wsrv.nl instead (free, CDN-backed).
    loader: "custom",
    loaderFile: "./lib/image-loader.ts",
    // 1 year — wsrv.nl returns immutable-style hashing so re-fetches are rare.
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
