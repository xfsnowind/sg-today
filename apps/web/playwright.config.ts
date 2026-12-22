import { defineConfig } from "@playwright/test";

const E2E_PORT = Number(process.env.PLAYWRIGHT_PORT ?? 3000);
const BASE_URL = process.env.PLAYWRIGHT_BASE_URL ?? `http://localhost:${E2E_PORT}`;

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
