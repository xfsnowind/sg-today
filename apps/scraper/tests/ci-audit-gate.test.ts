import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";

// round-3 H6 / round-4 M5: CI must run a production-dependency vulnerability
// audit so a future prod CVE is surfaced on every run. Both `critical` and
// `high` gates are now BLOCKING (round-4 M5). The only build-toolchain-only
// high advisories (under @cloudflare/next-on-pages > vercel) are allow-listed
// by GHSA in pnpm-workspace.yaml `auditConfig.ignoreGhsas`, and the one
// runtime-reachable high (ws <8.21.0 via @supabase) is patched via a pnpm
// `overrides` bump — so the high gate is green today AND a new runtime high
// fails the build instead of only warning.
const __dirname = dirname(fileURLToPath(import.meta.url));
const CI_PATH = resolve(__dirname, "../../../.github/workflows/ci.yml");
const WORKSPACE_PATH = resolve(__dirname, "../../../pnpm-workspace.yaml");

describe("CI production-dependency audit gate (H6 / M5)", () => {
  const yaml = readFileSync(CI_PATH, "utf-8");
  const workspace = readFileSync(WORKSPACE_PATH, "utf-8");

  it("runs a blocking prod audit gated at the critical level", () => {
    expect(yaml).toMatch(/pnpm audit --prod --audit-level=critical/);
  });

  it("runs a BLOCKING high-severity prod audit (M5 — no continue-on-error)", () => {
    expect(yaml).toMatch(/pnpm audit --prod --audit-level=high/);
    // The high gate must not be skipped over: no continue-on-error anywhere in
    // the CI workflow now that the toolchain highs are allow-listed by GHSA.
    expect(yaml).not.toMatch(/continue-on-error/);
  });

  it("allow-lists the build-toolchain high GHSAs and patches the ws runtime DoS (M5)", () => {
    // Toolchain-only transitives (path-to-regexp/tar/minimatch/undici) are
    // ignored by GHSA so the blocking high gate does not false-red on them.
    expect(workspace).toMatch(/auditConfig:/);
    expect(workspace).toMatch(/ignoreGhsas:/);
    expect(workspace).toMatch(/GHSA-9wv6-86v2-598j/); // path-to-regexp
    // The runtime-reachable ws advisory is fixed by an override, NOT ignored.
    expect(workspace).toMatch(/overrides:/);
    expect(workspace).toMatch(/ws:\s*["']\^8\.21\.0["']/);
    expect(workspace).not.toMatch(/GHSA-96hv-2xvq-fx4p/); // ws GHSA must NOT be ignored
  });
});
