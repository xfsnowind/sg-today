import { defineConfig, mergeConfig } from "vitest/config";
import base from "./vitest.config";

// Records live pages for the recorded-page tests: see tests/recorder/record.rec.ts.
// Not part of `pnpm test`, which uses vitest.config.ts and never matches *.rec.ts.
export default mergeConfig(
  base,
  defineConfig({
    test: {
      include: ["tests/recorder/**/*.rec.ts"],
      testTimeout: 600_000,
    },
  }),
);
