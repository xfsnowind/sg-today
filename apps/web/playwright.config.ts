import { defineConfig } from "@playwright/test";

const E2E_PORT = Number(process.env.PLAYWRIGHT_PORT ?? 3000);
const BASE_URL = process.env.PLAYWRIGHT_BASE_URL ?? `http://localhost:${E2E_PORT}`;

export default defineConfig({
  testDir: "./e2e",
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  workers: process.env.CI ? 1 : undefined,
  reporter: [["html", { open: "never" }], ["list"]],
  timeout: 30_000,
  use: {
    baseURL: BASE_URL,
    browserName: "chromium",
    trace: "on-first-retry",
    screenshot: "only-on-failure",
  },
  projects: [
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
      // `prewarm.setup.ts` is excluded explicitly: `testIgnore` for mobile
      // does not match it, so without this it would also run as a desktop test.
      testIgnore: [/test\d+-mobile/, /prewarm\.setup/],
      use: { viewport: { width: 1280, height: 800 } },
      dependencies: ["prewarm"],
    },
    {
      name: "mobile",
      testMatch: /test\d+-mobile/,
      use: {
        viewport: { width: 375, height: 812 },
        isMobile: true,
        hasTouch: true,
      },
      dependencies: ["prewarm"],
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
