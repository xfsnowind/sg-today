import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";
import path from "path";

export default defineConfig({
  plugins: [react()],
  test: {
    globals: true,
    environment: "jsdom",
    setupFiles: ["./tests/setup.ts"],
    exclude: ["e2e/**", "node_modules/**"],
    // A page test that takes 2 s alone went past the 5 s default on a busy CI
    // runner with nothing broken (2026-12-23), and each red run mails the owner.
    // This still catches a real hang. The scraper suite allows 20 s.
    testTimeout: 15_000,
    coverage: {
      provider: "v8",
      // M11: measure route handlers, components, and pages — not just lib/ — so
      // the coverage number reflects the whole app surface rather than a slice.
      // (No hard thresholds yet: gating needs a measured baseline first.)
      include: ["lib/**/*.ts", "app/**/*.{ts,tsx}", "components/**/*.tsx"],
      exclude: ["**/*.test.*", "lib/supabase*.ts", "lib/admin/supabase-admin.ts"],
    },
  },
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "."),
      "@sg-today/types": path.resolve(__dirname, "../../packages/types/src"),
    },
  },
});
