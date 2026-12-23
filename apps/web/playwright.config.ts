import { readFileSync } from "node:fs";
import { defineConfig } from "@playwright/test";
import { findRepoRootEnv, parseEnvFile } from "./lib/root-env";

const E2E_PORT = Number(process.env.PLAYWRIGHT_PORT ?? 3000);
const BASE_URL = process.env.PLAYWRIGHT_BASE_URL ?? `http://localhost:${E2E_PORT}`;

// No local E2E run reads production Supabase during the #69 refactor. The
// owner's rule is to send production as few requests as possible. On
// 2026-12-22 the parallel refactor runs read 3.71 GB in a day, and the Free
// plan allows 5 GB a month. Refactor worktrees point at a one-time local copy
// (scripts/refactor/local-supabase.sh, write-local-env.mjs), so a run that
// still sees a *.supabase.co URL is refused here. CI and an explicit
// E2E_ALLOW_PROD_SUPABASE=1 may read production. The URL is the one the dev
// server will get: the environment's, else the worktree's own .env. Only that
// one value is read from the file. Pinned by
// scripts/refactor/e2e-supabase-guard.test.mjs.
const SUPABASE_URL =
  process.env.NEXT_PUBLIC_SUPABASE_URL ??
  (() => {
    const file = findRepoRootEnv(__dirname);
    return file ? parseEnvFile(readFileSync(file, "utf8")).NEXT_PUBLIC_SUPABASE_URL : undefined;
  })();
if (
  !process.env.CI &&
  process.env.E2E_ALLOW_PROD_SUPABASE !== "1" &&
  /\.supabase\.co\b/.test(SUPABASE_URL ?? "")
) {
  throw new Error(
    "playwright.config.ts refuses production Supabase for a local run during the refactor. " +
      "Start the local copy (scripts/refactor/local-supabase.sh up) and point this worktree at it " +
      "(node scripts/refactor/write-local-env.mjs --from <repo>/.env --to <worktree>/.env), " +
      "or set E2E_ALLOW_PROD_SUPABASE=1 if production is really needed.",
  );
}

export default defineConfig({
  testDir: "./e2e",
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  workers: process.env.CI ? 1 : undefined,
  // CI reads the JSON report with scripts/e2e-skip-report.mjs.
  reporter: [
    ["html", { open: "never" }],
    ["list"],
    ["json", { outputFile: "test-results/e2e-report.json" }],
  ],
  timeout: 30_000,
  use: {
    baseURL: BASE_URL,
    browserName: "chromium",
    // No E2E request reaches the production image proxy. Every event image is
    // an img.sgtoday.sg URL (lib/image-loader.ts): a Free-plan Worker where each
    // hit is one invocation of the account's 100k/day and one logged event of
    // the 0.5 GB/day of Workers Logs. On 2026-12-22 local runs sent it ~98k
    // requests, blew the log allowance and pushed the account past 100k. The
    // images fail to load instead; CI already saw that (Bot Fight Mode 403s its
    // runners) and stayed green. Pinned by e2e/test50-no-prod-images.spec.ts.
    launchOptions: { args: ["--host-resolver-rules=MAP img.sgtoday.sg ~NOTFOUND"] },
    trace: "on-first-retry",
    screenshot: "only-on-failure",
  },
  projects: [
    // No-data gate (E2E-01): fails the run when `/` or `/exhibitions` renders
    // its empty state, instead of letting the specs below pass on an empty
    // page. See e2e/gate.setup.ts.
    {
      name: "gate",
      testMatch: /gate\.setup\.ts/,
      // The first request to each route pays its cold compile.
      timeout: 180_000,
    },
    // Pays Turbopack's per-route first compile before any test's clock starts.
    // Without it the first navigation of the run lands inside whichever spec
    // happens to go first and blows its 30s budget — measured 2026-09-05 as
    // one lost test per cold-cache run, a different test each time. See
    // e2e/prewarm.setup.ts.
    {
      name: "prewarm",
      testMatch: /prewarm\.setup\.ts/,
      // This test IS the cold compile, so it gets its own budget.
      timeout: 180_000,
      use: { viewport: { width: 1280, height: 800 } },
    },
    {
      name: "desktop",
      // The setup files are excluded explicitly: `testIgnore` for mobile does
      // not match them, so without this they would also run as desktop tests.
      testIgnore: [/test\d+-mobile/, /prewarm\.setup/, /gate\.setup/],
      use: { viewport: { width: 1280, height: 800 } },
      dependencies: ["gate", "prewarm"],
    },
    {
      name: "mobile",
      testMatch: /test\d+-mobile/,
      use: {
        viewport: { width: 375, height: 812 },
        isMobile: true,
        hasTouch: true,
      },
      dependencies: ["gate", "prewarm"],
    },
    // E2E-25, the production-build smoke (e2e/prod-smoke.prod.ts). Only with
    // E2E_PROD set, against a `build:cf` served at PLAYWRIGHT_BASE_URL: the dev
    // server honours ?mockDate= and never shows the URL-write bug it guards.
    ...(process.env.E2E_PROD
      ? [
          {
            name: "prod",
            testMatch: /\.prod\.ts$/,
            use: { viewport: { width: 1280, height: 800 } },
          },
        ]
      : []),
  ],
  // Skip the auto-managed dev server when an external one is provided —
  // useful when running E2E from a parallel worktree on a non-default port.
  webServer: process.env.PLAYWRIGHT_BASE_URL
    ? undefined
    : {
        command: `PORT=${E2E_PORT} pnpm dev`,
        port: E2E_PORT,
        reuseExistingServer: !process.env.CI,
        timeout: 30_000,
      },
});
