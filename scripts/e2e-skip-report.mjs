#!/usr/bin/env node
/**
 * Report how many E2E tests skipped, which ones, and why.
 *
 * The specs `test.skip` when a data shape is missing (no future concerts, no
 * urgent exhibitions). A skip passes green, so a suite that tests less than it
 * did looks the same as one that tests everything: on 2026-09-05 a dev server
 * with no env skipped 9 tests (docs/deployment-and-ops.md section 4). This
 * prints the count and the list on every run, adds them to the job summary,
 * and raises one warning annotation when anything skipped.
 *
 * It does not fail on a skip count. Which tests skip depends on what the live
 * database holds that day, and deploy.yml runs only on a green CI. The suite
 * failing on an empty database is the data gate (E2E-01). A report that is
 * missing or unreadable does fail, so the count never silently disappears.
 *
 * Usage: node scripts/e2e-skip-report.mjs <playwright-json-report>
 */
import { appendFileSync, readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

function* specsOf(suite, path) {
  const here = suite.file && suite.title === suite.file ? path : [...path, suite.title];
  for (const spec of suite.specs ?? []) yield { spec, path: here };
  for (const child of suite.suites ?? []) yield* specsOf(child, here);
}

function skipReason(test) {
  const annotations = [
    ...(test.annotations ?? []),
    ...(test.results ?? []).flatMap((r) => r.annotations ?? []),
  ];
  return annotations.find((a) => a.type === "skip" || a.type === "fixme")?.description ?? "";
}

export function summarizeSkips(report) {
  const stats = report?.stats;
  if (!stats || typeof stats.skipped !== "number")
    throw new Error("not a Playwright JSON report (no stats)");
  const skipped = [];
  for (const suite of report.suites ?? []) {
    for (const { spec, path } of specsOf(suite, [])) {
      for (const test of spec.tests ?? []) {
        if (test.status !== "skipped") continue;
        skipped.push({
          project: test.projectName ?? "",
          location: `${spec.file}:${spec.line}`,
          title: [...path, spec.title].join(" › "),
          reason: skipReason(test),
        });
      }
    }
  }
  const total = stats.expected + stats.skipped + stats.unexpected + stats.flaky;
  return { total, skipped };
}

function cell(text) {
  return String(text).replaceAll("|", "\\|");
}

function main() {
  const path = process.argv[2];
  let summary;
  try {
    summary = summarizeSkips(JSON.parse(readFileSync(path, "utf8")));
  } catch (err) {
    console.log(`::error title=E2E skip report::cannot read ${path}: ${err.message}`);
    process.exit(1);
  }
  const { total, skipped } = summary;
  const headline = `${skipped.length} of ${total} E2E tests skipped`;
  const lines = ["## E2E skips", "", `**${headline}.**`, ""];
  if (skipped.length > 0) {
    console.log(`::warning title=E2E tests skipped::${headline}. The job summary lists them.`);
    lines.push(
      "| project | test | where | reason |",
      "|---|---|---|---|",
      ...skipped.map(
        (s) => `| ${s.project} | ${cell(s.title)} | ${s.location} | ${cell(s.reason)} |`,
      ),
      "",
    );
  }
  const md = lines.join("\n");
  console.log(md);
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, md + "\n");
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) main();
