import type { NextConfig } from "next";
import createNextIntlPlugin from "next-intl/plugin";
import { refuseProductionSupabase } from "./lib/production-guard";
import { loadRepoRootEnv } from "./lib/root-env";
import { CARD_IMAGE_QUALITY, CARD_IMAGE_WIDTHS } from "./lib/image-variants";
import { LEGACY_REDIRECTS } from "./lib/legacy-redirects";

// The monorepo keeps ONE env file at the repo root (CLAUDE.md), but Next only
// loads `.env` from the app directory — and `apps/web` has none. So a locally
// started server had no NEXT_PUBLIC_SUPABASE_* and every Supabase-backed page
// silently rendered its empty state: the page's own `catch` turns a
// misconfigured server into what looks like a quiet day. That was the entire
// cause of the five failing Playwright specs on 2026-09-05.
//
// Runs here because next.config is evaluated before the build reads env for
// NEXT_PUBLIC_* inlining. `process.cwd()` covers both entry points (`next dev`
// from apps/web, and `next dev apps/web` from the root) since the loader walks
// up to `pnpm-workspace.yaml`.
//
// Fills gaps ONLY — a real environment variable always wins, so Cloudflare
// Pages and CI (which inject secrets with no file present) are untouched.
const appliedFromRootEnv = loadRepoRootEnv(process.cwd());
if (appliedFromRootEnv.length > 0) {
  // Names only. This file holds SUPABASE_SERVICE_ROLE_KEY, DEEPSEEK_API_KEY
  // and RESEND_API_KEY.
  console.log(
    `[next.config] loaded ${appliedFromRootEnv.length} var(s) from the repo-root .env: ${appliedFromRootEnv.join(", ")}`,
  );
}

// `next dev`, `next build` and `build:cf` on a developer's machine. CI and
// Cloudflare builds pass.
refuseProductionSupabase(process.env);

const withNextIntl = createNextIntlPlugin("./i18n/request.ts");

const config: NextConfig = {
  transpilePackages: [
    "@sg-today/types",
    "@sg-today/supabase-client",
    "@sg-today/analytics",
    "@sg-today/integrations",
    "@sg-today/rule-safety",
  ],
  images: {
    // Custom loader → workers/image-proxy on img.sgtoday.sg, which resizes
    // (Photon or Cloudflare Images, per its RESIZER var) and edge-caches. Bypasses the
    // original 15 MB un-resized payload Lighthouse flagged on the default
    // /_next/image proxy.
    loader: "custom",
    loaderFile: "./lib/image-loader.ts",
    minimumCacheTTL: 31536000,
    remotePatterns: [{ protocol: "https", hostname: "**" }],
    // Every width and quality here is one more variant per image — an extra
    // cold edge-cache key, and on the cf-image backend a billed transformation
    // per month. See lib/image-variants.ts. Card `sizes` values carry no `vw`
    // term, so next/image puts ALL of these widths into every srcset: the old
    // 11-entry list (16…750) let browsers pick 256/384/512/640/750 by DPR.
    // Keeping 1080w+ out still matters too — Chrome on mobile was picking
    // 1080w for 200px cards, fetching 200+ KiB per image.
    deviceSizes: [...CARD_IMAGE_WIDTHS],
    imageSizes: [],
    qualities: [CARD_IMAGE_QUALITY],
  },
  experimental: {
    // Inline first-paint CSS into the SSR'd HTML so a render-blocking
    // <link rel="stylesheet"> round-trip drops from the LCP critical path.
    inlineCss: true,
    // A failed database read stops the build that is deployed
    // (lib/prerender-read.ts), and one build makes about 370. So Next first
    // renders the page again, 0.5 s, 1 s and then every 2 s later (#567): 8
    // times in all is 12 s or more, enough for a database that restarts.
    staticGenerationRetryCount: 8,
  },
  // Hide the Next.js dev build-activity indicator in E2E tests — it renders
  // as a fixed bottom-left element that intercepts pointer events on the
  // mobile visit-date bottom sheet's Apply button in a 375 × 812 viewport.
  devIndicators: false,
  // Links our own posts published to paths that never existed — see the file.
  async redirects() {
    return LEGACY_REDIRECTS;
  },
  // Note: the RFC 8288 Link headers (sitemap + llms.txt) are appended in
  // `middleware.ts` instead of here. next-intl middleware writes its own
  // Link header for hreflang alternates, which would otherwise clobber any
  // response Link set via next.config `headers()`. Appending in middleware
  // co-exists with hreflang entries.
};

export default withNextIntl(config);
