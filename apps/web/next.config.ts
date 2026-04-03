import type { NextConfig } from "next";

const config: NextConfig = {
  transpilePackages: ["@sg-today/types", "@sg-today/supabase-client", "@sg-today/analytics"],
  images: {
    remotePatterns: [
      { protocol: "https", hostname: "**" },
    ],
  },
};

export default config;
