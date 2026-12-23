import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, realpathSync, symlinkSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

// The owner's rule for the #69 refactor: send production as few requests as
// possible. A local E2E run that would read production is refused by
// apps/web/playwright.config.ts before any server or browser starts. The rules
// themselves are covered by apps/web/tests/lib/production-guard.test.ts. Here
// the real config runs in a throwaway repo, so the .env it reads is the test's.
const WEB = join(dirname(fileURLToPath(import.meta.url)), "../../apps/web");
const PROD = "https://abcdefgh.supabase.co";
const LOCAL = "http://127.0.0.1:55321";

function fakeRepo(supabaseUrl) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "e2e-guard-")));
  writeFileSync(join(root, "pnpm-workspace.yaml"), "");
  writeFileSync(join(root, ".env"), `NEXT_PUBLIC_SUPABASE_URL=${supabaseUrl}\n`);
  const web = join(root, "apps/web");
  mkdirSync(join(web, "e2e"), { recursive: true });
  for (const file of ["playwright.config.ts", "lib", "package.json"]) {
    cpSync(join(WEB, file), join(web, file), { recursive: true });
  }
  symlinkSync(join(WEB, "node_modules"), join(web, "node_modules"));
  writeFileSync(
    join(web, "e2e/gate.setup.ts"),
    'import { test } from "@playwright/test";\ntest("runs", () => {});\n',
  );
  return web;
}

function playwright(cwd, args, env = {}) {
  const clean = { ...process.env };
  for (const name of [
    "CI",
    "CF_PAGES",
    "E2E_ALLOW_PROD_SUPABASE",
    "NEXT_PUBLIC_SUPABASE_URL",
    "PLAYWRIGHT_BASE_URL",
  ]) {
    delete clean[name];
  }
  return new Promise((resolve) => {
    const child = spawn(join(cwd, "node_modules/.bin/playwright"), ["test", ...args], {
      cwd,
      env: { ...clean, ...env },
    });
    let output = "";
    child.stdout.on("data", (d) => (output += d));
    child.stderr.on("data", (d) => (output += d));
    child.on("close", (status) => resolve({ status, output }));
  });
}

test("a production URL in the worktree's .env is refused", async () => {
  const r = await playwright(fakeRepo(PROD), ["--list"]);
  assert.notEqual(r.status, 0);
  assert.match(r.output, /refuses production Supabase/);
});

test("the environment's URL wins over the .env, as it does for the dev server", async () => {
  const refused = await playwright(fakeRepo(LOCAL), ["--list"], { NEXT_PUBLIC_SUPABASE_URL: PROD });
  assert.match(refused.output, /refuses production Supabase/);
  const loaded = await playwright(fakeRepo(PROD), ["--list"], { NEXT_PUBLIC_SUPABASE_URL: LOCAL });
  assert.equal(loaded.status, 0, loaded.output);
});

test("the local copy, CI and the explicit override load", async () => {
  for (const [url, env] of [
    [LOCAL, {}],
    [PROD, { CI: "true" }],
    [PROD, { E2E_ALLOW_PROD_SUPABASE: "1" }],
  ]) {
    const r = await playwright(fakeRepo(url), ["--list"], env);
    assert.equal(r.status, 0, r.output);
  }
});

test("a base URL on another machine is refused", async () => {
  const r = await playwright(fakeRepo(LOCAL), ["--list"], {
    PLAYWRIGHT_BASE_URL: "https://site.invalid",
  });
  assert.notEqual(r.status, 0);
  assert.match(r.output, /PLAYWRIGHT_BASE_URL/);
});

// The server on the port may be another checkout's, on production data.
test("a server that already runs is reused only with the override", async () => {
  const server = createServer((_req, res) => res.end("someone else's server"));
  await new Promise((resolve) => server.listen(0, resolve));
  const env = { PLAYWRIGHT_PORT: String(server.address().port) };
  try {
    const refused = await playwright(fakeRepo(LOCAL), ["--project=gate"], env);
    assert.notEqual(refused.status, 0);
    assert.match(refused.output, /already used/);
    const reused = await playwright(fakeRepo(LOCAL), ["--project=gate"], {
      ...env,
      E2E_ALLOW_PROD_SUPABASE: "1",
    });
    assert.equal(reused.status, 0, reused.output);
  } finally {
    server.close();
  }
});
