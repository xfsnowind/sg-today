import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// What must hold for .github/workflows/preview.yml: it never touches the live
// site, and it reads production only when somebody asks for it with a label.
const workflow = readFileSync(new URL("../.github/workflows/preview.yml", import.meta.url), "utf8")
  .split("\n")
  .filter((line) => !/^\s*#/.test(line))
  .join("\n");

const jobCondition = /^ {4}if: \$\{\{([\s\S]*?)\}\}$/m.exec(workflow)?.[1] ?? "false";
/** Whether the job runs. The operators it uses mean the same in JS. */
const runsFor = ({ label, headRepo }) =>
  new Function("github", `return (${jobCondition});`)({
    repository: "owner/site",
    event: { label: { name: label }, pull_request: { head: { repo: { full_name: headRepo } } } },
  });

test("only a label on a PR into main starts it, never a push", () => {
  const triggers = /^on:\n([\s\S]*?)^jobs:/m.exec(workflow)[1].trim();
  assert.equal(triggers, "pull_request:\n    types: [labeled]\n    branches: [main]");
});

test("the label is `preview`, on a branch of this repository", () => {
  assert.equal(runsFor({ label: "preview", headRepo: "owner/site" }), true);
  assert.equal(runsFor({ label: "area:web", headRepo: "owner/site" }), false);
  assert.equal(runsFor({ label: "preview", headRepo: "someone/site" }), false);
});

test("it uploads to the PR's own branch, so the live site stays as it is", () => {
  const branches = [...workflow.matchAll(/--branch=(.*)$/gm)].map((match) => match[1]);
  assert.deepEqual(branches, ["pr-${{ github.event.pull_request.number }}"]);
});

test("it gets no key that can write data, send mail or count visits", () => {
  const secrets = [...workflow.matchAll(/secrets\.(\w+)/g)].map((match) => match[1]).sort();
  assert.deepEqual(secrets, [
    "CLOUDFLARE_ACCOUNT_ID",
    "CLOUDFLARE_API_TOKEN",
    "NEXT_PUBLIC_SUPABASE_ANON_KEY",
    "NEXT_PUBLIC_SUPABASE_URL",
  ]);
});
