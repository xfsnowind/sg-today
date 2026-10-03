import { test } from "node:test";
import assert from "node:assert/strict";
import { needsDeploy } from "./deploy-scope.mjs";

// Scraper-only commits run CI (their tests matter) but must not redeploy the
// site: the web build does not read apps/scraper/** at all.
test("only scraper files changed → no deploy", () => {
  assert.equal(
    needsDeploy([
      "apps/scraper/src/social/query.ts",
      "apps/scraper/tests/lib/sports-hub-onsale.test.ts",
      "apps/scraper/output/social/2026-10-04/rednote/next-week/caption.md",
    ]),
    false,
  );
});

test("any file outside apps/scraper → deploy", () => {
  assert.equal(needsDeploy(["apps/scraper/src/a.ts", "apps/web/app/page.tsx"]), true);
  assert.equal(needsDeploy(["packages/types/src/index.ts"]), true);
  assert.equal(needsDeploy(["pnpm-lock.yaml"]), true);
  assert.equal(needsDeploy([".github/workflows/deploy.yml"]), true);
});

// A path that merely starts with the same letters is not inside apps/scraper.
test("apps/scraper-like siblings still deploy", () => {
  assert.equal(needsDeploy(["apps/scraperx/a.ts"]), true);
  assert.equal(needsDeploy(["apps/scraper.md"]), true);
});

test("no changes since the last deploy → no deploy", () => {
  assert.equal(needsDeploy([]), false);
});
