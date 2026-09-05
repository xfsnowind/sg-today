/**
 * The web app must read the monorepo-root `.env`.
 *
 * CLAUDE.md states the project keeps ONE env file, "`.env` at project root
 * (not committed)", and separately documents `cd apps/web && pnpm dev`. Those
 * two facts contradict each other: Next.js loads `.env` from the APP
 * directory, never from a monorepo root, and `apps/web` has no `.env` of its
 * own. So a locally-started web server has no `NEXT_PUBLIC_SUPABASE_*` at all.
 *
 * It fails silently rather than loudly, which is why it survived: `getEvents`
 * throws inside the page's try/catch, the catch renders the empty state, and
 * the site looks like a quiet day instead of a broken configuration. Measured
 * on 2026-09-05 against a dev server with no env, versus the same server with
 * the root `.env` exported into its shell:
 *
 *   /?mockDate=…      "No events today — try a different date."  vs  428 events
 *   /exhibitions      "No exhibitions running right now." (x2)   vs  6 exhibitions
 *
 * That is the whole of the 5 failing Playwright specs — the hero's inline
 * event count, the "No matches for" search state, and the two /exhibitions
 * empty-filter states all need rows to exist. It is not a UI regression, and
 * the specs are not wrong.
 *
 * The one rule this must not break: a REAL environment variable always wins.
 * Cloudflare Pages and CI inject secrets as process env with no file present,
 * so this fills gaps only — it never overrides.
 */
import { describe, it, expect } from "vitest";
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { applyMissingEnv, findRepoRootEnv, parseEnvFile } from "../lib/root-env";

/** A throwaway monorepo: <root>/pnpm-workspace.yaml + .env, app at apps/web. */
function fakeRepo(envContents: string | null): { root: string; appDir: string } {
  const root = mkdtempSync(join(tmpdir(), "sg-root-env-"));
  writeFileSync(join(root, "pnpm-workspace.yaml"), "packages:\n  - apps/*\n");
  if (envContents !== null) writeFileSync(join(root, ".env"), envContents);
  const appDir = join(root, "apps", "web");
  mkdirSync(appDir, { recursive: true });
  return { root, appDir };
}

describe("findRepoRootEnv", () => {
  it("walks up from the app directory to the workspace root", () => {
    const { root, appDir } = fakeRepo("A=1\n");
    expect(findRepoRootEnv(appDir)).toBe(join(root, ".env"));
  });

  it("returns null when the workspace root has no .env", () => {
    const { appDir } = fakeRepo(null);
    expect(findRepoRootEnv(appDir)).toBeNull();
  });

  it("returns null outside a workspace rather than walking to /", () => {
    const loose = mkdtempSync(join(tmpdir(), "sg-loose-"));
    expect(findRepoRootEnv(loose)).toBeNull();
  });
});

describe("parseEnvFile", () => {
  it("reads plain KEY=VALUE lines", () => {
    expect(parseEnvFile("FOO=bar\nBAZ=qux\n")).toEqual({ FOO: "bar", BAZ: "qux" });
  });

  it("ignores comments and blank lines", () => {
    expect(parseEnvFile("# a comment\n\nFOO=bar\n   \n")).toEqual({ FOO: "bar" });
  });

  it("strips matching quotes but keeps inner ones", () => {
    expect(parseEnvFile(`A="one two"\nB='three'\nC="say \\"hi\\""`)).toEqual({
      A: "one two",
      B: "three",
      C: 'say \\"hi\\"',
    });
  });

  it("keeps '=' inside a value — JWTs and URLs contain them", () => {
    expect(parseEnvFile("KEY=abc=def==\n")).toEqual({ KEY: "abc=def==" });
  });

  it("trims whitespace around the key and the unquoted value", () => {
    expect(parseEnvFile("  FOO = bar  \n")).toEqual({ FOO: "bar" });
  });

  it("skips a line with no '='", () => {
    expect(parseEnvFile("NOT_AN_ASSIGNMENT\nFOO=bar\n")).toEqual({ FOO: "bar" });
  });
});

describe("applyMissingEnv", () => {
  it("fills in a variable the process does not have", () => {
    const env: Record<string, string | undefined> = {};
    expect(applyMissingEnv({ FOO: "bar" }, env)).toEqual(["FOO"]);
    expect(env.FOO).toBe("bar");
  });

  it("NEVER overrides a real environment variable", () => {
    // Cloudflare Pages / CI inject secrets as process env with no file
    // present. A local .env that is stale, or points at a scratch project,
    // must not be able to redirect a production build at its database.
    const env: Record<string, string | undefined> = { FOO: "from-the-platform" };
    expect(applyMissingEnv({ FOO: "from-the-file" }, env)).toEqual([]);
    expect(env.FOO).toBe("from-the-platform");
  });

  it("treats an empty string as set — the platform said 'blank' on purpose", () => {
    const env: Record<string, string | undefined> = { FOO: "" };
    expect(applyMissingEnv({ FOO: "from-the-file" }, env)).toEqual([]);
    expect(env.FOO).toBe("");
  });

  it("reports which keys it applied, so the loader can log them by NAME only", () => {
    // Names, never values: this file holds SUPABASE_SERVICE_ROLE_KEY,
    // DEEPSEEK_API_KEY and RESEND_API_KEY.
    const env: Record<string, string | undefined> = { B: "kept" };
    expect(applyMissingEnv({ A: "1", B: "2", C: "3" }, env).sort()).toEqual(["A", "C"]);
  });
});
