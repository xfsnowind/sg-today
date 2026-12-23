import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

// The owner's rule for the #69 refactor: send production as few requests as
// possible. A local E2E run that reaches production Supabase is refused by
// apps/web/playwright.config.ts itself, so a worktree that still symlinks the
// root .env fails at once instead of reading GBs. Loading the real config
// with `playwright test --list` exercises exactly that check.
const WEB = join(dirname(fileURLToPath(import.meta.url)), "../../apps/web");

function list(env) {
  const clean = { ...process.env };
  delete clean.CI;
  delete clean.E2E_ALLOW_PROD_SUPABASE;
  return spawnSync(
    "pnpm",
    ["exec", "playwright", "test", "--list", "e2e/test50-no-prod-images.spec.ts"],
    {
      cwd: WEB,
      env: { ...clean, PLAYWRIGHT_BASE_URL: "http://127.0.0.1:9", ...env },
      encoding: "utf8",
    },
  );
}

test("a local run against production Supabase is refused", () => {
  const r = list({ NEXT_PUBLIC_SUPABASE_URL: "https://abcdefgh.supabase.co" });
  assert.notEqual(r.status, 0);
  assert.match(r.stdout + r.stderr, /refuses production Supabase/);
});

test("a local run against the local copy loads", () => {
  const r = list({ NEXT_PUBLIC_SUPABASE_URL: "http://127.0.0.1:55321" });
  assert.equal(r.status, 0, r.stdout + r.stderr);
});

test("CI and an explicit opt-in may read production", () => {
  assert.equal(
    list({ NEXT_PUBLIC_SUPABASE_URL: "https://abcdefgh.supabase.co", CI: "true" }).status,
    0,
  );
  assert.equal(
    list({ NEXT_PUBLIC_SUPABASE_URL: "https://abcdefgh.supabase.co", E2E_ALLOW_PROD_SUPABASE: "1" })
      .status,
    0,
  );
});
