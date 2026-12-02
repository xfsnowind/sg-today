import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";

// round-3 H6 / round-4 M5: CI must run a BLOCKING production-dependency audit so
// a new runtime CVE fails the build (and so deploy.yml, which runs only on a
// green CI). Since 2026-10-03 the gate is scripts/audit-gate.mjs instead of two
// `pnpm audit --audit-level=…` steps: it classifies each advisory by its
// dependency paths, so a high/critical that reaches the site's runtime still
// blocks while one confined to the @cloudflare/next-on-pages build toolchain
// only warns — the toolchain's weekly new highs had been reddening main and
// stopping deploys until a GHSA was hand-ignored. The gate's own behaviour is
// pinned by scripts/audit-gate.test.mjs; this file pins the WIRING.
const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, "../../..");
const CI = readFileSync(resolve(ROOT, ".github/workflows/ci.yml"), "utf-8");
const WORKSPACE = readFileSync(resolve(ROOT, "pnpm-workspace.yaml"), "utf-8");
const GATE = readFileSync(resolve(ROOT, "scripts/audit-gate.mjs"), "utf-8");
const PRE_PUSH = readFileSync(resolve(ROOT, ".husky/pre-push"), "utf-8");

describe("CI production-dependency audit gate (H6 / M5)", () => {
  it("runs the audit gate and its tests in CI", () => {
    expect(CI).toMatch(/run: node scripts\/audit-gate\.mjs/);
    // Name the file: Node 24 (CI) treats `node --test <dir>` as a module and
    // fails with "Cannot find module" — run 37089845663.
    expect(CI).toMatch(/run: node --test scripts\/audit-gate\.test\.mjs/);
    expect(CI).not.toMatch(/node --test scripts\/\s*$/m);
  });

  it("is BLOCKING — nothing in CI is allowed to continue on error (M5)", () => {
    expect(CI).not.toMatch(/continue-on-error/);
  });

  it("blocks on runtime high AND critical, audits prod deps only", () => {
    expect(GATE).toMatch(/BLOCKING = new Set\(\["high", "critical"\]\)/);
    expect(GATE).toMatch(/\["audit", "--prod", "--json"\]/);
  });

  it("retries the audit, and never reads a failed audit as clean (REL-1)", () => {
    expect(GATE).toMatch(/attempt <= 3/);
    expect(GATE).toMatch(/treating as a failure, not a clean result/);
  });

  it("does not hide advisories behind a GHSA ignore list", () => {
    // An ignore would also drop a toolchain advisory from the warning list,
    // and the path classification makes the hand-kept list unnecessary.
    expect(WORKSPACE).not.toMatch(/ignoreGhsas:/);
  });

  it("fixes the ws runtime DoS with an override, not an ignore (M5/REL-2)", () => {
    expect(WORKSPACE).toMatch(/overrides:/);
    // Floor raised 8.21.0 -> 8.23.0 on 2026-12-02 for GHSA-37g9-w4hg-h9qr (the
    // pong-flood DoS); 8.21.0 itself was the fix for GHSA-96hv-2xvq-fx4p.
    expect(WORKSPACE).toMatch(/ws:\s*["']\^8\.23\.0["']/);
    expect(WORKSPACE).not.toMatch(/GHSA-96hv-2xvq-fx4p/);
  });

  it("runs the same gate before every push", () => {
    expect(PRE_PUSH).toMatch(/node --test scripts\/audit-gate\.test\.mjs/);
    expect(PRE_PUSH).toMatch(/node scripts\/audit-gate\.mjs/);
  });
});
