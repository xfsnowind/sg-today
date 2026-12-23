// @vitest-environment node
import { afterEach, describe, expect, it, vi } from "vitest";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { refuseProductionSupabase, refuseRemoteBaseUrl } from "@/lib/production-guard";

const PROD = "https://abcdefgh.supabase.co";
const LOCAL = "http://127.0.0.1:55321";

describe("refuseProductionSupabase", () => {
  const check = (env: Record<string, string | undefined>) => () =>
    refuseProductionSupabase({ NEXT_PUBLIC_SUPABASE_URL: PROD, ...env });

  it("refuses a production URL on a developer's machine", () => {
    expect(check({})).toThrow(/refuses production Supabase/);
    expect(check({ NEXT_PUBLIC_SUPABASE_URL: "https://ABC.Supabase.co/" })).toThrow();
    expect(check({ CI: "", CF_PAGES: "" })).toThrow();
    expect(check({ CI: "false" })).toThrow();
    expect(check({ E2E_ALLOW_PROD_SUPABASE: "0" })).toThrow();
  });

  // GitHub Actions (ci.yml, deploy.yml) sets CI=true. Cloudflare Pages sets
  // CI=true and CF_PAGES=1.
  it("does not touch CI, deploy.yml or a Cloudflare build", () => {
    expect(check({ CI: "true", GITHUB_ACTIONS: "true" })).not.toThrow();
    expect(check({ CI: "1" })).not.toThrow();
    expect(check({ CI: "true", CF_PAGES: "1" })).not.toThrow();
    expect(check({ CF_PAGES: "1" })).not.toThrow();
  });

  it("allows the explicit override, a local URL and no URL", () => {
    expect(check({ E2E_ALLOW_PROD_SUPABASE: "1" })).not.toThrow();
    expect(check({ NEXT_PUBLIC_SUPABASE_URL: LOCAL })).not.toThrow();
    expect(check({ NEXT_PUBLIC_SUPABASE_URL: undefined })).not.toThrow();
  });

  it("never prints the URL, and sends nobody at the main checkout's .env", () => {
    expect(check({})).not.toThrow(/abcdefgh/);
    expect(check({})).toThrow(/never in the main checkout/);
  });
});

describe("refuseRemoteBaseUrl", () => {
  const check =
    (PLAYWRIGHT_BASE_URL: string | undefined, env = {}) =>
    () =>
      refuseRemoteBaseUrl({ PLAYWRIGHT_BASE_URL, ...env });

  it("refuses a server that is not on this machine", () => {
    for (const url of [
      "https://sgtoday.sg",
      "https://x.sg-today.pages.dev",
      "http://localhost.example.com",
      "not a url",
    ]) {
      expect(check(url), url).toThrow(/PLAYWRIGHT_BASE_URL/);
    }
  });

  it("allows this machine, no base URL, CI and the override", () => {
    for (const url of [
      undefined,
      "http://localhost:3474",
      "http://127.0.0.1:9",
      "http://[::1]:3000",
    ]) {
      expect(check(url), url).not.toThrow();
    }
    expect(check("https://sgtoday.sg", { CI: "true" })).not.toThrow();
    expect(check("https://sgtoday.sg", { E2E_ALLOW_PROD_SUPABASE: "1" })).not.toThrow();
  });
});

// `next dev`, `next build` and `build:cf` all load next.config.ts, which reads
// the repo-root .env from the working directory upwards.
describe("next.config.ts", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  function loadConfigIn(envFile: string) {
    const root = mkdtempSync(join(tmpdir(), "next-config-"));
    writeFileSync(join(root, "pnpm-workspace.yaml"), "");
    writeFileSync(join(root, ".env"), envFile);
    const web = join(root, "apps/web");
    mkdirSync(join(web, "i18n"), { recursive: true });
    writeFileSync(join(web, "i18n/request.ts"), "");
    for (const name of ["CI", "CF_PAGES", "E2E_ALLOW_PROD_SUPABASE", "NEXT_PUBLIC_SUPABASE_URL"]) {
      vi.stubEnv(name, undefined);
    }
    vi.spyOn(process, "cwd").mockReturnValue(web);
    vi.spyOn(console, "log").mockImplementation(() => {});
    vi.resetModules();
    return import("../../next.config");
  }

  it("refuses a production URL that comes from the .env file", async () => {
    await expect(loadConfigIn(`NEXT_PUBLIC_SUPABASE_URL=${PROD}\n`)).rejects.toThrow(
      /refuses production Supabase/,
    );
  });

  it("loads with the local copy", async () => {
    await expect(loadConfigIn(`NEXT_PUBLIC_SUPABASE_URL=${LOCAL}\n`)).resolves.toBeTruthy();
  });

  // A deploy reads the database about 400 times, and one failed read stops it
  // (#567), so Next has to render the page again first.
  it("renders a failed page again before the build stops", async () => {
    const { default: config } = await loadConfigIn(`NEXT_PUBLIC_SUPABASE_URL=${LOCAL}\n`);
    expect(config.experimental?.staticGenerationRetryCount).toBeGreaterThan(1);
  });
});
