/**
 * Load the monorepo-root `.env` into `process.env`, filling gaps only.
 *
 * WHY THIS EXISTS. CLAUDE.md says the project keeps ONE env file — "`.env` at
 * project root (not committed)" — and documents `cd apps/web && pnpm dev`.
 * Next.js loads `.env` from the APP directory and never from a monorepo root,
 * and `apps/web` has no `.env` of its own, so a locally-started web server had
 * no `NEXT_PUBLIC_SUPABASE_*` at all.
 *
 * It failed quietly, which is why it lasted: `getEvents` throws, the page's
 * `catch` renders the empty state, and a misconfigured server looks exactly
 * like a quiet day. Measured 2026-09-05, dev server without env vs. the same
 * server with the root `.env` in its shell:
 *
 *   /?mockDate=…   "No events today — try a different date."  vs  428 events
 *   /exhibitions   "No exhibitions running right now." (x2)   vs  6 exhibitions
 *
 * That accounted for all five failing Playwright specs (the hero's inline
 * event count, the "No matches for" search state, and both /exhibitions
 * empty-filter states) — none of which was a UI regression.
 *
 * THE INVARIANT: a real environment variable always wins. Cloudflare Pages and
 * CI inject secrets as process env with no file present, so this fills gaps
 * only. A stale local `.env` must never be able to point a production build at
 * a different database.
 *
 * Not `@next/env`: Next 15.5 bundles it rather than shipping it as a
 * resolvable package, and hand-rolling the ~20 lines keeps the
 * never-override rule explicit and testable instead of inherited.
 */
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

/** Marks the workspace root. Present at the repo root, absent everywhere else. */
const WORKSPACE_MARKER = "pnpm-workspace.yaml";

/**
 * Walk up from `startDir` for the workspace root's `.env`.
 *
 * Bounded by the workspace marker rather than by a depth count, and returns
 * null if the marker appears without a `.env` — so this can never pick up a
 * stray `.env` from a parent directory outside the repo.
 */
export function findRepoRootEnv(startDir: string): string | null {
  let dir = resolve(startDir);
  for (;;) {
    if (existsSync(join(dir, WORKSPACE_MARKER))) {
      const envPath = join(dir, ".env");
      return existsSync(envPath) ? envPath : null;
    }
    const parent = dirname(dir);
    if (parent === dir) return null; // hit the filesystem root
    dir = parent;
  }
}

/**
 * Minimal `KEY=VALUE` parser.
 *
 * Deliberately small: this file's values are URLs, JWTs and API keys, so what
 * matters is keeping `=` inside a value intact and stripping the quotes a
 * human may have typed. No `export ` prefixes, no multi-line values, no
 * interpolation — none appear in this project's `.env`, and supporting them
 * silently would make the file's meaning depend on which loader read it.
 */
export function parseEnvFile(contents: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const rawLine of contents.split("\n")) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const eq = line.indexOf("=");
    if (eq === -1) continue;
    const key = line.slice(0, eq).trim();
    if (!key) continue;
    let value = line.slice(eq + 1).trim();
    // Strip one layer of MATCHING quotes; anything else is part of the value.
    if (value.length >= 2 && (value[0] === '"' || value[0] === "'") && value.at(-1) === value[0]) {
      value = value.slice(1, -1);
    }
    out[key] = value;
  }
  return out;
}

/**
 * Copy `vars` into `env` for keys it does not already have, and return the
 * names applied.
 *
 * "Already has" includes an empty string: a platform that sets a variable to
 * blank has said something deliberate, and the file must not argue.
 */
export function applyMissingEnv(
  vars: Record<string, string>,
  env: Record<string, string | undefined> = process.env,
): string[] {
  const applied: string[] = [];
  for (const [key, value] of Object.entries(vars)) {
    if (env[key] !== undefined) continue;
    env[key] = value;
    applied.push(key);
  }
  return applied;
}

/**
 * The whole job: find it, parse it, fill the gaps. Returns the names applied
 * (never the values — this file holds SUPABASE_SERVICE_ROLE_KEY,
 * DEEPSEEK_API_KEY and RESEND_API_KEY).
 *
 * A missing file is the normal production case, not an error.
 */
export function loadRepoRootEnv(
  startDir: string,
  env: Record<string, string | undefined> = process.env,
): string[] {
  const envPath = findRepoRootEnv(startDir);
  if (!envPath) return [];
  return applyMissingEnv(parseEnvFile(readFileSync(envPath, "utf8")), env);
}
