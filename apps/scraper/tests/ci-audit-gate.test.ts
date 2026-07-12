import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";

// round-3 H6: CI must run a production-dependency vulnerability audit so a
// future prod CVE (like the Next.js middleware/SSRF advisories that prompted
// the 15.5.20 bump) is surfaced on every run. The blocking gate is scoped to
// `critical` (currently clean) so it does not false-red on the pre-existing
// build-toolchain transitives that only reach prod via @cloudflare/next-on-pages;
// the `high` sweep runs non-blocking for visibility.
const __dirname = dirname(fileURLToPath(import.meta.url));
const CI_PATH = resolve(__dirname, "../../../.github/workflows/ci.yml");

describe("CI production-dependency audit gate (H6)", () => {
  const yaml = readFileSync(CI_PATH, "utf-8");

  it("runs a blocking prod audit gated at the critical level", () => {
    expect(yaml).toMatch(/pnpm audit --prod --audit-level=critical/);
  });

  it("also runs a non-blocking high-severity prod sweep for visibility", () => {
    expect(yaml).toMatch(/pnpm audit --prod --audit-level=high/);
    expect(yaml).toMatch(/continue-on-error:\s*true/);
  });
});
