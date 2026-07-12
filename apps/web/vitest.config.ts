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
    coverage: {
      provider: "v8",
      // M11: measure route handlers, components, and pages — not just lib/ — so
      // the coverage number reflects the whole app surface rather than a slice.
      // (No hard thresholds yet: gating needs a measured baseline first.)
      include: ["lib/**/*.ts", "app/**/*.{ts,tsx}", "components/**/*.tsx"],
      exclude: ["**/*.test.*", "lib/supabase*.ts"],
    },
  },
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "."),
      "@sg-today/types": path.resolve(__dirname, "../../packages/types/src"),
    },
  },
});
