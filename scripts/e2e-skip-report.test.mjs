import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { summarizeSkips } from "./e2e-skip-report.mjs";

const SCRIPT = fileURLToPath(new URL("./e2e-skip-report.mjs", import.meta.url));

// The shape Playwright's JSON reporter writes: nested suites, one spec per
// test() call, one entry in spec.tests per project it ran in.
const run = (projectName, status, annotations = []) => ({
  projectName,
  status,
  annotations,
  results: [{ status: status === "skipped" ? "skipped" : "passed" }],
});
const REPORT = {
  suites: [
    {
      title: "test8-exhibitions.spec.ts",
      file: "test8-exhibitions.spec.ts",
      specs: [],
      suites: [
        {
          title: "/exhibitions page",
          file: "test8-exhibitions.spec.ts",
          specs: [
            {
              title: "urgent events keep Last chance visible",
              file: "test8-exhibitions.spec.ts",
              line: 405,
              tests: [
                run("desktop", "skipped", [
                  { type: "skip", description: "Fixture has no urgent events at baseline." },
                ]),
              ],
            },
            {
              title: "hero renders",
              file: "test8-exhibitions.spec.ts",
              line: 12,
              tests: [run("desktop", "expected")],
            },
          ],
        },
      ],
    },
    {
      title: "test13-mobile-concerts.spec.ts",
      file: "test13-mobile-concerts.spec.ts",
      specs: [
        {
          title: "pill replaces strip",
          file: "test13-mobile-concerts.spec.ts",
          line: 30,
          tests: [run("mobile", "skipped")],
        },
      ],
    },
  ],
  stats: { expected: 69, skipped: 2, unexpected: 0, flaky: 1 },
};

test("lists every skipped test with its project, place and reason", () => {
  const s = summarizeSkips(REPORT);
  assert.equal(s.total, 72);
  assert.deepEqual(s.skipped, [
    {
      project: "desktop",
      location: "test8-exhibitions.spec.ts:405",
      title: "/exhibitions page › urgent events keep Last chance visible",
      reason: "Fixture has no urgent events at baseline.",
    },
    {
      project: "mobile",
      location: "test13-mobile-concerts.spec.ts:30",
      title: "pill replaces strip",
      reason: "",
    },
  ]);
});

test("a run with no skipped test has an empty list", () => {
  const s = summarizeSkips({
    suites: [],
    stats: { expected: 70, skipped: 0, unexpected: 1, flaky: 0 },
  });
  assert.equal(s.total, 71);
  assert.deepEqual(s.skipped, []);
});

function cli(args, env = {}) {
  return spawnSync(process.execPath, [SCRIPT, ...args], {
    encoding: "utf8",
    env: { ...process.env, GITHUB_STEP_SUMMARY: "", ...env },
  });
}

test("prints the count, warns once, and writes the job summary", () => {
  const dir = mkdtempSync(join(tmpdir(), "e2e-skip-"));
  const report = join(dir, "report.json");
  const summary = join(dir, "summary.md");
  writeFileSync(report, JSON.stringify(REPORT));
  writeFileSync(summary, "");
  const r = cli([report], { GITHUB_STEP_SUMMARY: summary });
  assert.equal(r.status, 0);
  assert.match(r.stdout, /2 of 72 E2E tests skipped/);
  assert.equal(r.stdout.match(/^::warning /gm)?.length, 1);
  const md = readFileSync(summary, "utf8");
  assert.match(md, /test8-exhibitions\.spec\.ts:405/);
  assert.match(md, /Fixture has no urgent events at baseline\./);
});

test("a missing or unreadable report fails instead of reading as zero skips", () => {
  const dir = mkdtempSync(join(tmpdir(), "e2e-skip-"));
  const missing = cli([join(dir, "nope.json")]);
  assert.equal(missing.status, 1);
  assert.match(missing.stdout, /^::error /m);
  const bad = join(dir, "bad.json");
  writeFileSync(bad, "{ not json");
  assert.equal(cli([bad]).status, 1);
  const noStats = join(dir, "no-stats.json");
  writeFileSync(noStats, JSON.stringify({ suites: [] }));
  assert.equal(cli([noStats]).status, 1);
});
