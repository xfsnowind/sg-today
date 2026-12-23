import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// The owner's rule for the #69 refactor: CI reads production Supabase only for
// a push to main or a PR into main. Every other base branch, known or future,
// builds against an address that refuses. ci.yml decides that in one place,
// the job's PROD_DATA, and this test evaluates the workflow's own expressions,
// so a step that takes a secret without asking PROD_DATA fails here.
const lines = readFileSync(new URL("../.github/workflows/ci.yml", import.meta.url), "utf8")
  .split("\n")
  .filter((line) => !/^\s*#/.test(line));
const firstStep = lines.findIndex((line) => /^ {4}steps:/.test(line));
const steps = lines
  .slice(firstStep + 1)
  .join("\n")
  .split(/^(?= {6}- )/m)
  .filter((step) => step.trim());

const SECRET = "production-secret";
const secrets = new Proxy({}, { get: () => SECRET });

/** The value of one `${{ … }}` body. The operators ci.yml uses mean the same in JS. */
const evaluate = (body, { github = {}, env = {} } = {}) =>
  new Function("github", "env", "secrets", "cancelled", "steps", `return (${body});`)(
    github,
    env,
    secrets,
    () => false,
    { e2e: {} },
  );
const expressions = (text) => [...text.matchAll(/\$\{\{([\s\S]*?)\}\}/g)].map((m) => m[1]);

const prodDataLines = lines.filter((line) => /^\s*PROD_DATA:/.test(line));
const prodData = (github) =>
  String(evaluate(expressions(prodDataLines[0] ?? "PROD_DATA: ${{ undefined }}")[0], { github }));

const runs = (step, env) => {
  const condition = /^ {8}if: (.*)$/m.exec(step)?.[1];
  return !condition || Boolean(evaluate(expressions(condition)[0] ?? condition, { env }));
};
const secretsGiven = (step, env) =>
  runs(step, env) ? expressions(step).filter((body) => evaluate(body, { env }) === SECRET) : [];

test("PROD_DATA is decided once, before the steps", () => {
  assert.equal(prodDataLines.length, 1);
  assert.ok(lines.indexOf(prodDataLines[0]) < firstStep);
});

test("only a push to main and a PR into main read production", () => {
  const pr = (base_ref) => ({ event_name: "pull_request", ref: "refs/pull/1/merge", base_ref });
  assert.equal(prodData({ event_name: "push", ref: "refs/heads/main", base_ref: "" }), "true");
  assert.equal(prodData(pr("main")), "true");
  for (const base of ["refactor/integration", "refactor/integration-2", "fix/stacked", "main-2"]) {
    assert.equal(prodData(pr(base)), "false", base);
  }
  assert.equal(
    prodData({ event_name: "push", ref: "refs/heads/refactor/integration", base_ref: "" }),
    "false",
  );
  assert.equal(
    prodData({ event_name: "workflow_dispatch", ref: "refs/heads/main", base_ref: "" }),
    "false",
  );
});

test("no step gets a secret when PROD_DATA is not true, and none sits above the steps", () => {
  assert.doesNotMatch(lines.slice(0, firstStep).join("\n"), /\bsecrets\b/);
  for (const step of steps) {
    const bare = step.replace(/\$\{\{[\s\S]*?\}\}/g, "");
    assert.doesNotMatch(bare, /\bsecrets\b/, step);
    for (const env of [{ PROD_DATA: "false" }, {}]) {
      assert.deepEqual(secretsGiven(step, env), [], step);
    }
  }
});

test("E2E runs only with production data, and the build gets a refusing address without it", () => {
  const step = (name) => steps.find((s) => s.includes(`- name: ${name}`));
  assert.equal(runs(step("E2E tests"), { PROD_DATA: "false" }), false);
  assert.equal(runs(step("E2E tests"), { PROD_DATA: "true" }), true);
  assert.equal(secretsGiven(step("E2E tests"), { PROD_DATA: "true" }).length, 2);

  const build = step("Build (web)");
  assert.equal(runs(build, { PROD_DATA: "false" }), true);
  assert.equal(secretsGiven(build, { PROD_DATA: "true" }).length, 2);
  const url = /NEXT_PUBLIC_SUPABASE_URL: \$\{\{(.*)\}\}/.exec(build)[1];
  assert.equal(evaluate(url, { env: { PROD_DATA: "false" } }), "http://127.0.0.1:9");
});
