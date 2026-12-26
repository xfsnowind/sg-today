import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    // DeepSeek throttle defaults to 1000 ms in production so concurrent
    // scrapers (sistic Promise.all batches, sequential auto-fix loops) can't
    // burst past the API's RPM cap. Tests mock `fetch`, so the throttle just
    // adds dead time between back-to-back mocked calls — set the floor to 0
    // here so existing single-call tests run instantly. The dedicated
    // throttle tests (tests/lib/deepseek-throttle.test.ts) override this
    // per-test to assert the gate behaviour.
    // `pauseBetweenPages` waits half a second between two pages of a long walk.
    env: {
      DEEPSEEK_MIN_INTERVAL_MS: "0",
      SCRAPER_PAGE_PAUSE_MS: "0",
    },
    // The social render tests rasterise SVG and calibrate fonts, and the first
    // call in a file pays the warm-up. Alone that is ~2-3s. Under the full
    // parallel suite it went past the 5s / 10s defaults in a different file
    // each run (covers, ps-styles, placement, slide-lint; 2026-09-30), so the
    // suite flaked red with nothing broken. These ceilings still catch a real
    // hang.
    testTimeout: 20_000,
    hookTimeout: 60_000,
    coverage: {
      provider: "v8",
      reporter: ["text", "text-summary"],
      include: ["src/**/*.ts"],
      exclude: [
        "src/scripts/**",
        "src/social/legacy/scripts/**",
        "src/index.ts",
        "src/audit.ts",
        "src/lib/store/supabase.ts",
      ],
    },
  },
});
