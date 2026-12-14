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

  // The scraper's backup-schedule guard (scripts/scraper-run-guard.mjs) runs
  // from scraper.yml with no install step, so its node:test file is its only
  // coverage.
  it("tests the scraper backup-guard script in CI", () => {
    expect(CI).toMatch(/node --test [^\n]*scripts\/scraper-run-guard\.test\.mjs/);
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
// ISR, so a prerendered page changes only when the site is rebuilt. A daily
// 00:05 SGT `schedule` was added to roll "today" over and to cover a failed
// scrape, whose post-scrape deploy was then skipped.
//
// 2026-12-05: that made two production deploys a day, and the "00:05" one was
// not punctual — Actions fired it at 07:02 SGT, 2h41m before the post-scrape
// deploy that replaced it. The scraper job now dispatches the deploy whether
// or not the scrape succeeded (pinned in scraper-schedule.test.ts), so that
// dispatch is the ONE daily rebuild and the schedule is gone.
describe("no scheduled rebuild — the scraper's dispatch is the daily one", () => {
  it("has no schedule trigger", () => {
    expect(DEPLOY).not.toMatch(/^\s+schedule:/m);
    expect(DEPLOY).not.toMatch(/- cron:/);
  });

  it("leaves no schedule branch in the job gate or the scope step", () => {
    expect(DEPLOY).not.toMatch(/event_name == 'schedule'/);
    expect(DEPLOY).not.toMatch(/= "schedule"/);
  });
});

// 2026-12-02..12-14: GA4 saw ~2 sessions a week while Cloudflare counted 1.4k
// visits. Prerendering moved the layout's render from the edge — where the
// Cloudflare Pages project's secret supplied NEXT_PUBLIC_GA4_MEASUREMENT_ID —
// into this build step, which did not pass it, and both GA snippets are gated
// on it. check-prerender.mjs fails the deploy on a page with no tag; this
// catches the missing variable before the merge.
describe("the deploy build gets every NEXT_PUBLIC_* the prerendered pages need", () => {
  const buildEnv = DEPLOY.match(
    /- name: Build for Cloudflare Pages\n(?:\s+.+\n)*?\s+env:\n((?:\s{10}\S.+\n)+)/,
  )?.[1];

  it.each([
    "NEXT_PUBLIC_SUPABASE_URL",
    "NEXT_PUBLIC_SUPABASE_ANON_KEY",
    "NEXT_PUBLIC_GA4_MEASUREMENT_ID",
  ])("passes %s from the repo secrets", (name) => {
    expect(buildEnv).toBeDefined();
    expect(buildEnv).toContain(`${name}: \${{ secrets.${name} }}`);
  });
});
