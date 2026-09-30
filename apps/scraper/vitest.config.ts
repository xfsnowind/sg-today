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
    env: {
      DEEPSEEK_MIN_INTERVAL_MS: "0",
    },
    coverage: {
      provider: "v8",
      reporter: ["text", "text-summary"],
      include: ["src/**/*.ts"],
      exclude: [
        "src/scripts/**",
        "src/social/legacy/scripts/**",
        "src/index.ts",
        "src/audit.ts",
        "src/lib/supabase.ts",
      ],
    },
  },
});
