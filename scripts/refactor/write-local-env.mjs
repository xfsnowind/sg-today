// Writes a refactor worktree's .env: the repo root .env, pointed at the local
// Supabase copy, without the keys of live or paid services.
//
//   node scripts/refactor/write-local-env.mjs --from <repo>/.env --to <worktree>/.env
//
// The owner's rule for the #69 refactor: send production as few requests as
// possible. A worktree used to symlink the root .env, so its dev server, its
// E2E and its build all read production Supabase. This file replaces the
// symlink. The three Supabase variables come from local-supabase.sh env;
// DeepSeek, Resend, Eventbrite, GitHub and PROD_* keys are left out, so
// nothing in a refactor worktree can call them. Values are never printed.
import { execFileSync } from "node:child_process";
import { lstatSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseEnv } from "./copy-prod-to-local.mjs";

const SUPABASE_KEYS = [
  "NEXT_PUBLIC_SUPABASE_URL",
  "NEXT_PUBLIC_SUPABASE_ANON_KEY",
  "SUPABASE_SERVICE_ROLE_KEY",
];
const LIVE = /^(PROD_.*|.*_API_KEY|.*_TOKEN|.*_SECRET|.*PASSWORD.*)$/;

export function localEnv(rootText, local) {
  if (!/^http:\/\/(127\.0\.0\.1|localhost):\d+$/.test(local.NEXT_PUBLIC_SUPABASE_URL ?? "")) {
    throw new Error("the Supabase URL to write must be the local copy (http://127.0.0.1:<port>)");
  }
  const env = {};
  const dropped = [];
  for (const [k, v] of Object.entries(parseEnv(rootText))) {
    if (SUPABASE_KEYS.includes(k)) continue;
    if (LIVE.test(k) && !k.startsWith("NEXT_PUBLIC_")) {
      dropped.push(k);
      continue;
    }
    env[k] = v;
  }
  for (const k of SUPABASE_KEYS) env[k] = local[k];
  return { env, dropped };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const args = process.argv.slice(2);
  const from = args[args.indexOf("--from") + 1];
  const to = args[args.indexOf("--to") + 1];
  if (!args.includes("--from") || !args.includes("--to") || !from || !to) {
    console.error("usage: write-local-env.mjs --from <repo>/.env --to <worktree>/.env");
    process.exit(2);
  }
  const here = dirname(fileURLToPath(import.meta.url));
  const local = parseEnv(
    execFileSync(join(here, "local-supabase.sh"), ["env"], { encoding: "utf8" }),
  );
  const { env, dropped } = localEnv(readFileSync(from, "utf8"), local);
  try {
    if (lstatSync(to).isSymbolicLink()) unlinkSync(to); // never write through the link into the root .env
  } catch {
    // no .env yet
  }
  const header =
    "# Written by scripts/refactor/write-local-env.mjs: local Supabase, no live-service keys.\n";
  writeFileSync(
    to,
    header +
      Object.entries(env)
        .map(([k, v]) => `${k}=${v}`)
        .join("\n") +
      "\n",
    { mode: 0o600 },
  );
  console.log(
    `${to}: Supabase → ${env.NEXT_PUBLIC_SUPABASE_URL}; left out: ${dropped.join(", ") || "nothing"}`,
  );
}
