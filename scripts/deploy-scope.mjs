#!/usr/bin/env node
/**
 * Does this CI-green main commit need a Cloudflare Pages deploy?
 *
 * CI runs on scraper changes (their 4,200 tests matter), but the web build
 * never reads apps/scraper/**, so a scraper-only change must not redeploy the
 * site. Until 2026-10-03 that was done by `paths-ignore: apps/scraper/**` on
 * CI's push trigger — which also skipped every scraper test on main (a broken
 * sportshub test went unnoticed for days). Now CI always runs and deploy.yml
 * asks this script instead.
 *
 * The baseline is the last SUCCESSFUL deploy, not the previous commit, so a
 * multi-commit push or a run of skipped deploys is still judged on everything
 * that changed since the site was last built. No baseline → deploy.
 *
 * Usage: node scripts/deploy-scope.mjs <base-sha|""> <head-sha>
 * Prints deploy=true|false (and appends it to $GITHUB_OUTPUT when set).
 */
import { execFileSync } from "node:child_process";
import { appendFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

/** Paths the web build does not consume. ADD only after checking apps/web never reads them. */
const NOT_DEPLOYED = [/^apps\/scraper\//];

export function needsDeploy(files) {
  return files.some((f) => !NOT_DEPLOYED.some((re) => re.test(f)));
}

function main() {
  const [base, head = "HEAD"] = process.argv.slice(2);
  let deploy = true;
  let reason = "no previous successful deploy";
  if (base) {
    try {
      const files = execFileSync("git", ["diff", "--name-only", base, head], { encoding: "utf8" })
        .split("\n")
        .filter(Boolean);
      deploy = needsDeploy(files);
      reason = `${files.length} file(s) changed since ${base.slice(0, 7)}; ${
        deploy ? "some are outside apps/scraper" : "all are under apps/scraper"
      }`;
    } catch (err) {
      // An unreachable baseline (force-push, shallow history) must never skip a deploy.
      reason = `could not diff from ${base.slice(0, 7)} (${err.message.split("\n")[0]}) — deploying`;
    }
  }
  console.log(`deploy=${deploy} — ${reason}`);
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `deploy=${deploy}\n`);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) main();
