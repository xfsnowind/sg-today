import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseEnv } from "./copy-prod-to-local.mjs";
import { localEnv, writeLocalEnv } from "./write-local-env.mjs";

const LOCAL = {
  NEXT_PUBLIC_SUPABASE_URL: "http://127.0.0.1:55321",
  NEXT_PUBLIC_SUPABASE_ANON_KEY: "local-anon",
  SUPABASE_SERVICE_ROLE_KEY: "local-service",
};
const ROOT_TEXT = "NEXT_PUBLIC_SUPABASE_URL=https://abc.supabase.co\nDEEPSEEK_API_KEY=sk-x\n";
const MAIN_CHECKOUT = "directory";
const WORKTREE = "file";

/** A checkout directory: `.git` is a directory in the main one, a file in a worktree. */
function checkout(kind) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "local-env-")));
  if (kind === MAIN_CHECKOUT) mkdirSync(join(dir, ".git"));
  else writeFileSync(join(dir, ".git"), "gitdir: /elsewhere\n");
  return { dir, env: join(dir, ".env") };
}
const read = (file) => readFileSync(file, "utf8");

// An allowlist: a value added to the root .env later cannot leak in, because
// the root .env is not an input at all.
test("writes the local Supabase and placeholders, and nothing else", () => {
  assert.deepEqual(localEnv({ ...LOCAL, REFACTOR_SUPABASE_DB_URL: "postgresql://local" }), {
    ...LOCAL,
    NEXT_PUBLIC_GA4_MEASUREMENT_ID: "G-LOCAL-PLACEHOLDER",
    NEXT_PUBLIC_IMAGE_PROXY: "http://127.0.0.1:9",
  });
});

test("the GA4 placeholder satisfies check-prerender and cannot be a real property id", () => {
  const id = localEnv(LOCAL).NEXT_PUBLIC_GA4_MEASUREMENT_ID;
  const wanted = /const GA4_TAG = "(.*)"/.exec(
    read(fileURLToPath(new URL("../../apps/web/scripts/check-prerender.mjs", import.meta.url))),
  )[1];
  assert.ok(`https://www.googletagmanager.com/gtag/js?id=${id}`.includes(wanted));
  assert.doesNotMatch(id, /^G-[A-Z0-9]+$/);
});

test("refuses a Supabase URL that is not the local copy, and a missing key", () => {
  assert.throws(
    () => localEnv({ ...LOCAL, NEXT_PUBLIC_SUPABASE_URL: "https://abc.supabase.co" }),
    /local copy/,
  );
  assert.throws(() => localEnv({ ...LOCAL, SUPABASE_SERVICE_ROLE_KEY: undefined }), /SERVICE_ROLE/);
});

test("replaces a symlinked .env without writing through it", () => {
  const main = checkout(MAIN_CHECKOUT);
  const worktree = checkout(WORKTREE);
  writeFileSync(main.env, ROOT_TEXT);
  symlinkSync(main.env, worktree.env);

  writeLocalEnv(worktree.env, LOCAL);

  assert.equal(read(main.env), ROOT_TEXT);
  assert.ok(lstatSync(worktree.env).isFile());
  assert.deepEqual(parseEnv(read(worktree.env)), localEnv(LOCAL));
  assert.equal(lstatSync(worktree.env).mode & 0o777, 0o600);
});

test("creates a missing .env and replaces one it wrote earlier", () => {
  const { env } = checkout(WORKTREE);
  writeLocalEnv(env, LOCAL);
  writeLocalEnv(env, { ...LOCAL, NEXT_PUBLIC_SUPABASE_ANON_KEY: "rotated" });
  assert.equal(parseEnv(read(env)).NEXT_PUBLIC_SUPABASE_ANON_KEY, "rotated");
});

test("replaces a file the first version of this script wrote", () => {
  const { env } = checkout(WORKTREE);
  writeFileSync(
    env,
    "# Written by scripts/refactor/write-local-env.mjs: local Supabase, no live-service keys.\nR2_BUCKET=x\n",
  );
  writeLocalEnv(env, LOCAL);
  assert.equal(parseEnv(read(env)).R2_BUCKET, undefined);
});

test("refuses a regular .env it did not write", () => {
  const { env } = checkout(WORKTREE);
  writeFileSync(env, ROOT_TEXT);
  assert.throws(() => writeLocalEnv(env, LOCAL), /did not write/);
  assert.equal(read(env), ROOT_TEXT);
});

test("refuses the main checkout, also through a linked directory and when .env is missing", () => {
  const main = checkout(MAIN_CHECKOUT);
  const link = join(checkout(WORKTREE).dir, "repo");
  symlinkSync(main.dir, link);
  for (const env of [main.env, join(link, ".env")]) {
    assert.throws(() => writeLocalEnv(env, LOCAL), /main checkout/);
  }
  assert.equal(existsSync(main.env), false);
});

// The command a reader of the guard's message would type in the main checkout.
// It must stop before it starts any other program.
test("the command refuses --to equal to --from and leaves the file as it was", () => {
  const { dir, env } = checkout(WORKTREE);
  writeFileSync(env, `# Written by scripts/refactor/write-local-env.mjs\n${ROOT_TEXT}`);
  const before = read(env);
  const linked = join(dir, "link.env");
  symlinkSync(env, linked);
  const script = fileURLToPath(new URL("./write-local-env.mjs", import.meta.url));
  for (const [from, to] of [
    [env, env],
    [env, join(dir, ".", "x", "..", ".env")],
    [linked, env],
  ]) {
    const r = spawnSync(process.execPath, [script, "--from", from, "--to", to], {
      encoding: "utf8",
      env: { PATH: "/usr/bin:/bin" },
    });
    assert.notEqual(r.status, 0);
    assert.match(r.stderr, /same file/);
    assert.equal(read(env), before);
  }
});
