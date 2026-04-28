import type { NextConfig } from "next";

const config: NextConfig = {
  transpilePackages: ["@sg-today/types", "@sg-today/supabase-client", "@sg-today/analytics"],
  images: {
    // Default Next.js loader (Cloudflare next-on-pages serves /_next/image).
    // wsrv.nl was tried but several Singapore government CDNs (assets.content.stb.gov.sg
    // and others) block its outbound IPs with 403. A self-hosted Worker proxy
    // is the right long-term fix — until then we accept the proxy overhead.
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
