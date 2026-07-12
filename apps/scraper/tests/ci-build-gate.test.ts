import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";

// round-3 M4: CI ran tsc + lint + unit + e2e but never a production build, so a
// build-breaking change (bad Server Component, prerender/route error, missing
// export) passed CI green and only surfaced in the post-merge deploy — leaving
// the site stale. Gate the PR on `next build`. (The Cloudflare wrapper build:cf
// still runs in deploy.yml; next build covers the broad build-breakage class.)
const __dirname = dirname(fileURLToPath(import.meta.url));
const CI_PATH = resolve(__dirname, "../../../.github/workflows/ci.yml");

describe("CI production build gate (M4)", () => {
  const yaml = readFileSync(CI_PATH, "utf-8");

  it("runs a web production build in CI", () => {
    expect(yaml).toMatch(/@sg-today\/web (exec next build|build)/);
  });
});
