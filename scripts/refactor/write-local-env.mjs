// Writes a refactor worktree's .env: the local Supabase copy, and nothing that
// can reach a live service.
//
//   node scripts/refactor/write-local-env.mjs --to <worktree>/.env
//
// The owner's rule for the #69 refactor: send production as few requests as
// possible. A worktree used to symlink the root .env, so its dev server, its
// E2E and its build all read production. This file replaces the symlink. It
// holds the three Supabase variables of local-supabase.sh and the placeholders
// below. Nothing comes from the root .env, so a key added there cannot leak in.
//
// It never touches the main checkout's .env, the only copy of the real keys.
// `--from <repo>/.env` is accepted from older callers: that file is not read,
// only refused as the target.
import { execFileSync } from "node:child_process";
import {
  lstatSync,
  readFileSync,
  realpathSync,
  renameSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseEnv } from "./copy-prod-to-local.mjs";

const SUPABASE_KEYS = [
  "NEXT_PUBLIC_SUPABASE_URL",
  "NEXT_PUBLIC_SUPABASE_ANON_KEY",
  "SUPABASE_SERVICE_ROLE_KEY",
];
const PLACEHOLDERS = {
  // `build:cf` fails without a GA4 tag. A real id has no second hyphen, so
  // nothing sent under this one reaches a property.
  NEXT_PUBLIC_GA4_MEASUREMENT_ID: "G-LOCAL-PLACEHOLDER",
  // An address that refuses, so a normal browser on a dev page does not send
  // every event image to the production Worker.
  NEXT_PUBLIC_IMAGE_PROXY: "http://127.0.0.1:9",
};
const HEADER = "# Written by scripts/refactor/write-local-env.mjs";

export function localEnv(local) {
  if (!/^http:\/\/(127\.0\.0\.1|localhost):\d+$/.test(local.NEXT_PUBLIC_SUPABASE_URL ?? "")) {
    throw new Error("the Supabase URL to write must be the local copy (http://127.0.0.1:<port>)");
  }
  const env = {};
  for (const key of SUPABASE_KEYS) {
    if (!local[key]) throw new Error(`local-supabase.sh env printed no ${key}`);
    env[key] = local[key];
  }
  return { ...env, ...PLACEHOLDERS };
}

/** The target with its directory's links resolved. The .env itself may be a link: it is replaced. */
const target = (to) => join(realpathSync(dirname(resolve(to))), basename(to));

function refuseUnsafeTarget(to) {
  if (statSync(join(dirname(to), ".git"), { throwIfNoEntry: false })?.isDirectory()) {
    throw new Error(`${to} is in the main checkout, whose .env holds the real keys. Not touched.`);
  }
  const existing = lstatSync(to, { throwIfNoEntry: false });
  if (!existing || existing.isSymbolicLink()) return;
  if (!existing.isFile() || !readFileSync(to, "utf8").startsWith(HEADER)) {
    throw new Error(`${to} exists and this script did not write it. Move it away first.`);
  }
}

export function writeLocalEnv(path, local) {
  const to = target(path);
  refuseUnsafeTarget(to);
  const env = localEnv(local);
  const body = Object.entries(env).map(([key, value]) => `${key}=${value}\n`);
  // The rename replaces a symlink itself, so no write can go through it.
  const temporary = `${to}.${process.pid}.tmp`;
  writeFileSync(temporary, `${HEADER}: local Supabase, no live service.\n${body.join("")}`, {
    mode: 0o600,
    flag: "wx",
  });
  renameSync(temporary, to);
  return env;
}

function main() {
  const args = process.argv.slice(2);
  const option = (name) => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined);
  const to = option("--to");
  if (!to) {
    console.error("usage: write-local-env.mjs --to <worktree>/.env");
    process.exit(2);
  }
  const from = option("--from");
  if (from && target(to) === realpathSync(from)) {
    throw new Error("--from and --to are the same file. Not touched.");
  }
  refuseUnsafeTarget(target(to));
  const script = join(dirname(fileURLToPath(import.meta.url)), "local-supabase.sh");
  const local = parseEnv(execFileSync(script, ["env"], { encoding: "utf8" }));
  const env = writeLocalEnv(to, local);
  console.log(
    `${to}: Supabase → ${env.NEXT_PUBLIC_SUPABASE_URL}; wrote ${Object.keys(env).join(", ")}`,
  );
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  try {
    main();
  } catch (err) {
    console.error(err.message);
    process.exit(1);
  }
}
