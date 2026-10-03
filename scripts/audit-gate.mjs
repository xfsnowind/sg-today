#!/usr/bin/env node
/**
 * CI gate for `pnpm audit --prod`: block on RUNTIME high/critical advisories,
 * report build-toolchain-only advisories without blocking.
 *
 * Why: `@cloudflare/next-on-pages` must stay in `dependencies` (moving it to
 * devDependencies made the Cloudflare builder fall back to `pnpm dlx` and broke
 * the build, 2026-07-11 — see docs/deployment-and-ops.md), so its whole
 * build-time tree (vercel CLI, miniflare, chokidar, …) counts as "prod". New
 * highs land in that tree most weeks, and a plain `--audit-level=high` reddened
 * main — which also stops deploy.yml, since it runs only on a green CI — until
 * someone hand-added an override or an ignored GHSA. Five of the twelve CI
 * failures between 2026-09-06 and 10-02 were exactly that.
 *
 * The audit's own dependency paths say whether an advisory can reach the site
 * at request time, so the gate decides from them instead of a hand-kept list:
 *   - toolchain-only (EVERY path goes through next-on-pages, and not through its
 *     `next` / `react` / `react-dom` children, which are the site's runtime):
 *     a warning annotation + job-summary row, any severity;
 *   - anything else at high/critical: blocks;
 *   - no paths at all: treated as runtime (fail safe).
 * Policy: owner's call, 2026-10-03.
 */
import { spawnSync } from "node:child_process";
import { appendFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

const TOOLCHAIN_ROOT = "@cloudflare/next-on-pages";
/** Children of next-on-pages that are the site's own runtime, not build tooling. */
const RUNTIME_UNDER_TOOLCHAIN = new Set(["next", "react", "react-dom"]);
const BLOCKING = new Set(["high", "critical"]);

/** `apps__web>@cloudflare/next-on-pages>vercel>…` — is this path build-time only? */
export function isToolchainPath(path) {
  const segs = String(path).split(">");
  const i = segs.indexOf(TOOLCHAIN_ROOT);
  if (i === -1) return false;
  const child = segs[i + 1];
  return child === undefined || !RUNTIME_UNDER_TOOLCHAIN.has(child);
}

export function classifyAdvisory(a) {
  const paths = (a.findings ?? []).flatMap((f) => f.paths ?? []);
  const scope = paths.length > 0 && paths.every(isToolchainPath) ? "toolchain" : "runtime";
  return {
    id: a.github_advisory_id ?? String(a.id ?? "?"),
    module: a.module_name ?? "?",
    severity: a.severity ?? "unknown",
    title: a.title ?? "",
    scope,
    paths,
  };
}

export function evaluateAudit(json) {
  if (!json || typeof json !== "object" || ("error" in json && !("advisories" in json))) {
    throw new Error(`audit failed: ${JSON.stringify(json?.error ?? json).slice(0, 300)}`);
  }
  const all = Object.values(json.advisories ?? {}).map(classifyAdvisory);
  const blocking = all.filter((a) => a.scope === "runtime" && BLOCKING.has(a.severity));
  const toolchain = all.filter((a) => a.scope === "toolchain");
  const otherRuntime = all.filter((a) => a.scope === "runtime" && !BLOCKING.has(a.severity));
  return { ok: blocking.length === 0, blocking, toolchain, otherRuntime };
}

function runAudit() {
  // pnpm exits non-zero whenever it finds anything, so the exit code says
  // nothing; only a missing / unparsable / error payload is an audit failure.
  for (let attempt = 1; attempt <= 3; attempt++) {
    const r = spawnSync("pnpm", ["audit", "--prod", "--json"], {
      encoding: "utf8",
      maxBuffer: 64 * 1024 * 1024,
    });
    try {
      const json = JSON.parse(r.stdout);
      evaluateAudit(json); // throws on an error payload
      return json;
    } catch (err) {
      console.log(`audit attempt ${attempt} failed: ${err.message}`);
      if (r.stderr) console.log(r.stderr.slice(0, 500));
      if (attempt < 3) spawnSync("sleep", ["10"]);
    }
  }
  throw new Error("pnpm audit failed 3 times — treating as a failure, not a clean result");
}

function row(a) {
  return `| ${a.severity} | ${a.module} | [${a.id}](https://github.com/advisories/${a.id}) | ${a.paths[0] ?? ""}${a.paths.length > 1 ? ` (+${a.paths.length - 1})` : ""} |`;
}

function main() {
  const r = evaluateAudit(runAudit());
  for (const a of r.toolchain) {
    if (BLOCKING.has(a.severity)) {
      console.log(
        `::warning title=Build-toolchain advisory (not blocking)::${a.severity} ${a.module} ${a.id} — only via ${TOOLCHAIN_ROOT}`,
      );
    }
  }
  for (const a of r.blocking) {
    console.log(
      `::error title=Runtime ${a.severity} advisory::${a.module} ${a.id} — ${a.paths[0] ?? "no path"}`,
    );
  }
  const lines = [
    "## Prod dependency audit",
    "",
    r.ok
      ? "**Passed** — no runtime high/critical advisories."
      : `**Failed** — ${r.blocking.length} runtime high/critical advisor${r.blocking.length === 1 ? "y" : "ies"}.`,
    "",
  ];
  const section = (title, list) => {
    if (!list.length) return;
    lines.push(
      `### ${title} (${list.length})`,
      "",
      "| severity | package | advisory | path |",
      "|---|---|---|---|",
      ...list.map(row),
      "",
    );
  };
  section("Blocking: runtime high/critical", r.blocking);
  section("Not blocking: build toolchain only", r.toolchain);
  section("Not blocking: runtime low/moderate", r.otherRuntime);
  const md = lines.join("\n");
  console.log(md);
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, md + "\n");
  process.exit(r.ok ? 0 : 1);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) main();
