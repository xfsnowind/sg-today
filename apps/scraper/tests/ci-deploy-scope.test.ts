import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";

// 2026-10-03: CI must run on scraper CODE changes, while only generated social
// assets skip it. A 2026-08-16 caption commit had widened paths-ignore to
// apps/scraper/** in passing, so no scraper test ran on main for scraper-only
// commits and a broken sportshub test went unnoticed for days. The site deploy
// is skipped for scraper-only changes by deploy.yml instead
// (scripts/deploy-scope.mjs, pinned by scripts/deploy-scope.test.mjs).
const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, "../../..");
const CI = readFileSync(resolve(ROOT, ".github/workflows/ci.yml"), "utf-8");
const DEPLOY = readFileSync(resolve(ROOT, ".github/workflows/deploy.yml"), "utf-8");

describe("CI trigger and deploy scope", () => {
  it("skips CI only for generated social assets, never for scraper code", () => {
    const ignore = CI.match(/paths-ignore:\n((?:\s+- .+\n)+)/);
    expect(ignore).not.toBeNull();
    const entries = ignore![1]
      .trim()
      .split("\n")
      .map((l) => l.trim());
    expect(entries).toEqual(['- "apps/scraper/output/social/**"']);
  });

  it("tests the deploy-scope script in CI", () => {
    expect(CI).toMatch(/node --test [^\n]*scripts\/deploy-scope\.test\.mjs/);
  });

  it("deploy decides from the last successful deploy and gates every build step on it", () => {
    expect(DEPLOY).toMatch(/fetch-depth: 0/);
    expect(DEPLOY).toMatch(/--workflow Deploy --branch main[\s\\]*--status success/);
    expect(DEPLOY).toMatch(/node scripts\/deploy-scope\.mjs "\$base" HEAD/);
    for (const step of [
      "Install dependencies",
      "Build for Cloudflare Pages",
      "Deploy to Cloudflare Pages",
    ]) {
      expect(DEPLOY).toMatch(
        new RegExp(`- name: ${step}\\n\\s+if: steps\\.scope\\.outputs\\.deploy == 'true'`),
      );
    }
  });

  it("a manual dispatch always deploys", () => {
    expect(DEPLOY).toMatch(/workflow_dispatch/);
    expect(DEPLOY).toMatch(/deploy=true — manual dispatch/);
  });
});

// 2026-12-02: /, /concerts, /exhibitions and the content pages joined
// /events/* as PRERENDERED pages (the Free-plan CPU cap). next-on-pages has no
// ISR, so a prerendered page changes only when the site is rebuilt — and the
// post-scrape deploy hook fires only when the scrape SUCCEEDS (three failed in
// a row, 2026-11-28..30). A daily scheduled run rebuilds regardless, just after
// SGT midnight so "today" rolls over on the day it should.
describe("daily scheduled rebuild of the prerendered pages", () => {
  it("runs on a daily cron at 00:05 SGT", () => {
    const schedule = DEPLOY.match(/schedule:\n\s+- cron: "([^"]+)"/);
    expect(schedule?.[1]).toBe("5 16 * * *"); // 16:05 UTC = 00:05 SGT
  });

  it("lets the scheduled run past the job gate", () => {
    expect(DEPLOY).toMatch(/if: \$\{\{[^}]*github\.event_name == 'schedule'/);
  });

  it("always deploys on the schedule, even with no change since the last deploy", () => {
    expect(DEPLOY).toMatch(/deploy=true — scheduled rebuild/);
  });
});
