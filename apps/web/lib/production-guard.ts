/**
 * Keeps local runs off production Supabase during the #69 refactor.
 *
 * The owner's rule is to send production as few requests as possible: on
 * 2026-12-22 the refactor's parallel runs read 3.71 GB in a day, and the Free
 * plan allows 5 GB a month. `next.config.ts` asks for `next dev`, `next build`
 * and `build:cf`; `playwright.config.ts` asks for E2E. GitHub Actions and
 * Cloudflare builds are never refused. See docs/deployment-and-ops.md §4,
 * including what `main` must decide about this file at the merge back.
 */
type Env = Record<string, string | undefined>;

const OVERRIDE = "E2E_ALLOW_PROD_SUPABASE";
const THIS_MACHINE = /^(localhost|127\.0\.0\.1|\[::1\])$/;

/** CI, a Cloudflare build, or the explicit override. */
export function productionAllowed(env: Env): boolean {
  return /^(1|true)$/i.test(env.CI ?? "") || env.CF_PAGES === "1" || env[OVERRIDE] === "1";
}

/** Throws when `env` would make a local run read production Supabase. */
export function refuseProductionSupabase(env: Env): void {
  if (productionAllowed(env) || !/\.supabase\.co\b/i.test(env.NEXT_PUBLIC_SUPABASE_URL ?? "")) {
    return;
  }
  throw new Error(
    "This local run refuses production Supabase during the refactor. In a refactor worktree, " +
      "start the local copy (scripts/refactor/local-supabase.sh up) and write the worktree's own .env " +
      "(node scripts/refactor/write-local-env.mjs --to <worktree>/.env, never in the main checkout: " +
      `its .env holds the only copy of the real keys). If production is really needed, set ${OVERRIDE}=1.`,
  );
}

/** Throws when Playwright is pointed at a server that is not on this machine. */
export function refuseRemoteBaseUrl(env: Env): void {
  const url = env.PLAYWRIGHT_BASE_URL;
  if (!url || productionAllowed(env)) return;
  if (URL.canParse(url) && THIS_MACHINE.test(new URL(url).hostname)) return;
  throw new Error(
    "PLAYWRIGHT_BASE_URL must be a server on this machine during the refactor: a deployed site " +
      `reads production. If that is really needed, set ${OVERRIDE}=1.`,
  );
}
