import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { applyMove, planMove } from "./move-lib.mjs";

const DIRS = {
  store: ["upsert.ts", "supabase.ts"],
  run: ["schedule.ts"],
  handlers: ["detail.ts"],
  ".": ["frozen.ts"],
};

/** The smallest tree with every kind of importer: a lib file, a handler, a frozen file, a source, a test and the web app. */
const TREE = {
  "apps/scraper/src/lib/supabase.ts": "export const supabase = {};\n",
  "apps/scraper/src/lib/upsert.ts": [
    'import { supabase } from "./supabase.js";',
    'import { price } from "./handlers/price.js";',
    'import { run } from "../runner.js";',
    'export * from "@sg-today/types";',
    "",
  ].join("\n"),
  "apps/scraper/src/lib/schedule.ts": "export const CRON = 1;\n",
  "apps/scraper/src/lib/detail.ts": 'import { price } from "./handlers/price.js";\n',
  "apps/scraper/src/lib/frozen.ts": 'import { supabase } from "./supabase.js";\n',
  "apps/scraper/src/lib/handlers/price.ts": 'export { CRON } from "../schedule.js";\n',
  "apps/scraper/src/runner.ts": 'const m = await import("./lib/upsert.js");\n',
  "apps/scraper/tests/lib/upsert.test.ts": [
    'import type { A } from "../../src/lib/upsert.js";',
    'type B = typeof import("../../src/lib/upsert.js");',
    'vi.mock("../../src/lib/supabase.js", async (importOriginal) => ({',
    '  ...(await importOriginal<typeof import("../../src/lib/supabase.js")>()),',
    "}));",
    'vi.doMock("../../src/lib/supabase.js");',
    'vi.unmock("../../src/lib/supabase.js");',
    'const real = await vi.importActual<typeof import("../../src/lib/supabase.js")>(',
    '  "../../src/lib/supabase.js",',
    ");",
    'const url = new URL("../../src/lib/upsert.ts", import.meta.url).href;',
    'const src = readFileSync(join(SRC, "lib/upsert.ts"), "utf8");',
    'const page = new URL("../fixtures/page.html", import.meta.url);',
    'import { frozen } from "../../src/lib/frozen.js";',
    "",
  ].join("\n"),
  "apps/scraper/tests/fixtures/page.html": "<p>lib/upsert.ts</p>\n",
  "apps/web/lib/schedule.ts": [
    "// Re-export of apps/scraper/src/lib/schedule.ts. Not lib/schedule.ts here.",
    'export { CRON } from "../../scraper/src/lib/schedule";',
    "",
  ].join("\n"),
  "docs/guide.md": [
    "`lib/upsert.ts:12`, `src/lib/upsert.ts`, [x](../apps/scraper/src/lib/supabase.ts#L3).",
    "`upsert.ts`, `tests/lib/upsert.test.ts`, `apps/web/lib/schedule.ts`, `lib/frozen.ts`.",
    "",
  ].join("\n"),
  "docs/audits/event/old.md": "`lib/upsert.ts`\n",
};

function repo(files) {
  const root = mkdtempSync(join(tmpdir(), "move-lib-"));
  execFileSync("git", ["init", "-q"], { cwd: root });
  add(root, files);
  return root;
}

function add(root, files) {
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  }
}

const read = (root, path) => readFileSync(join(root, path), "utf8");

function move(root, dirs = DIRS) {
  const plan = planMove(root, dirs);
  assert.deepEqual(plan.problems, []);
  applyMove(root, plan);
  return plan;
}

/** What a plan would touch: the renames and the files whose text changes. */
const touched = (plan) => ({
  renames: plan.renames.map(([from]) => from),
  edits: [...plan.edits.keys()],
});

test("every specifier follows the files, from whichever side moved", () => {
  const root = repo(TREE);
  move(root);
  assert.equal(
    read(root, "apps/scraper/src/lib/store/upsert.ts"),
    [
      'import { supabase } from "./supabase.js";',
      'import { price } from "../handlers/price.js";',
      'import { run } from "../../runner.js";',
      'export * from "@sg-today/types";',
      "",
    ].join("\n"),
  );
  assert.equal(
    read(root, "apps/scraper/src/lib/handlers/detail.ts"),
    'import { price } from "./price.js";\n',
  );
  assert.equal(
    read(root, "apps/scraper/src/lib/frozen.ts"),
    'import { supabase } from "./store/supabase.js";\n',
  );
  assert.equal(
    read(root, "apps/scraper/src/lib/handlers/price.ts"),
    'export { CRON } from "../run/schedule.js";\n',
  );
  assert.equal(
    read(root, "apps/scraper/src/runner.ts"),
    'const m = await import("./lib/store/upsert.js");\n',
  );
  assert.equal(
    read(root, "apps/scraper/tests/lib/upsert.test.ts"),
    TREE["apps/scraper/tests/lib/upsert.test.ts"]
      .replaceAll("lib/upsert.", "lib/store/upsert.")
      .replaceAll("lib/supabase.", "lib/store/supabase."),
  );
  assert.equal(existsSync(join(root, "apps/scraper/src/lib/upsert.ts")), false);
});

test("prose follows too, but not history, test paths, short names or the web file of the same name", () => {
  const root = repo(TREE);
  move(root);
  assert.equal(
    read(root, "docs/guide.md"),
    [
      "`lib/store/upsert.ts:12`, `src/lib/store/upsert.ts`, [x](../apps/scraper/src/lib/store/supabase.ts#L3).",
      "`upsert.ts`, `tests/lib/upsert.test.ts`, `apps/web/lib/schedule.ts`, `lib/frozen.ts`.",
      "",
    ].join("\n"),
  );
  assert.equal(
    read(root, "apps/web/lib/schedule.ts"),
    [
      "// Re-export of apps/scraper/src/lib/run/schedule.ts. Not lib/schedule.ts here.",
      'export { CRON } from "../../scraper/src/lib/run/schedule";',
      "",
    ].join("\n"),
  );
  assert.equal(read(root, "docs/audits/event/old.md"), "`lib/upsert.ts`\n");
  assert.equal(read(root, "apps/scraper/tests/fixtures/page.html"), "<p>lib/upsert.ts</p>\n");
});

test("a second run changes nothing", () => {
  const root = repo(TREE);
  move(root);
  assert.deepEqual(planMove(root, DIRS), { renames: [], edits: new Map(), problems: [] });
});

test("a tree moved halfway is finished", () => {
  const root = repo(TREE);
  move(root, {
    store: ["supabase.ts"],
    ".": ["upsert.ts", "schedule.ts", "detail.ts", "frozen.ts"],
  });
  move(root);
  const whole = repo(TREE);
  move(whole);
  for (const path of ["store/upsert.ts", "handlers/detail.ts", "handlers/price.ts", "frozen.ts"])
    assert.equal(
      read(root, `apps/scraper/src/lib/${path}`),
      read(whole, `apps/scraper/src/lib/${path}`),
    );
});

test("on a branch that merged the moved tree, only what still uses an old path changes", () => {
  const root = repo(TREE);
  move(root);
  // git carries a branch's new lines into the moved file, so they are still written for its old place.
  const upsert = "apps/scraper/src/lib/store/upsert.ts";
  add(root, {
    [upsert]: `${read(root, upsert)}import { d } from "./handlers/detail.js";\nimport { c } from "./schedule.js";\n`,
    "apps/scraper/src/lib/late.ts": 'import { supabase } from "./supabase.js";\n',
    "apps/scraper/tests/late.test.ts":
      'vi.mock("../src/lib/upsert.js");\nimport "../src/lib/store/supabase.js";\n',
  });
  const plan = move(root, { ...DIRS, store: [...DIRS.store, "late.ts"] });
  assert.deepEqual(touched(plan), {
    renames: ["apps/scraper/src/lib/late.ts"],
    edits: [upsert, "apps/scraper/tests/late.test.ts"],
  });
  assert.match(
    read(root, upsert),
    /from "\.\.\/handlers\/detail\.js";\nimport \{ c \} from "\.\.\/run\/schedule\.js";\n$/,
  );
  assert.equal(
    read(root, "apps/scraper/src/lib/store/late.ts"),
    'import { supabase } from "./supabase.js";\n',
  );
  assert.equal(
    read(root, "apps/scraper/tests/late.test.ts"),
    'vi.mock("../src/lib/store/upsert.js");\nimport "../src/lib/store/supabase.js";\n',
  );
});

test("a relative path that points at no file is a problem, named with its line", () => {
  const stale = "apps/scraper/tests/stale.test.ts";
  for (const line of [
    'vi.mock("../src/lib/upsrt.js", () => ({}));',
    'import "../src/lib/store/schedule.js";',
    'const u = new URL("../src/lib/gone.ts", import.meta.url);',
  ]) {
    const spec = line.match(/"(.+?)"/)[1];
    const root = repo({ ...TREE, [stale]: `// a test\n${line}\n` });
    assert.deepEqual(planMove(root, DIRS).problems, [`${stale}:2: "${spec}" points at no file`]);
  }
});

test("a file that the map does not name, or that exists twice, is a problem", () => {
  const root = repo({ ...TREE, "apps/scraper/src/lib/new.ts": "" });
  assert.deepEqual(planMove(root, DIRS).problems, [
    'apps/scraper/src/lib/new.ts is not in lib-moves.json: name it under its directory, or under "." to leave it',
  ]);
  const twice = repo({ ...TREE, "apps/scraper/src/lib/store/upsert.ts": "" });
  assert.deepEqual(planMove(twice, DIRS).problems, [
    "apps/scraper/src/lib/upsert.ts and apps/scraper/src/lib/store/upsert.ts both exist: keep one",
  ]);
});

test("a chained or vitest.* mock of a missing file stops the move", () => {
  const root = repo({
    ...TREE,
    "apps/scraper/tests/chain.test.ts": [
      "vi",
      '  .mock("../src/lib/gone.js", () => ({}))',
      '  .mock("../src/lib/gone2.js");',
      'vitest.mock("../src/lib/gone3.js");',
      "",
    ].join("\n"),
  });
  const { problems } = planMove(root, DIRS);
  assert.deepEqual(problems.map((p) => p.match(/gone\d?/)[0]).sort(), ["gone", "gone2", "gone3"]);
});

test("a directory URL keeps its slash, and links to other trees keep their path", () => {
  const link = "https://github.com/x/y/blob/0a54cbc3/apps/scraper/src/lib/upsert.ts#L3";
  const root = repo({
    ...TREE,
    "apps/scraper/data/a.json": "{}\n",
    "apps/scraper/src/lib/schedule.ts": 'const dir = new URL("../../data/", import.meta.url);\n',
    "docs/link.md": `${link}\n`,
    "supabase/maintenance/fix.sql": "-- see lib/upsert.ts\n",
    "supabase/migrations/1.sql": "-- see lib/upsert.ts\n",
  });
  move(root);
  assert.equal(
    read(root, "apps/scraper/src/lib/run/schedule.ts"),
    'const dir = new URL("../../../data/", import.meta.url);\n',
  );
  assert.equal(read(root, "docs/link.md"), `${link}\n`);
  assert.equal(read(root, "supabase/maintenance/fix.sql"), "-- see lib/store/upsert.ts\n");
  assert.equal(read(root, "supabase/migrations/1.sql"), "-- see lib/upsert.ts\n");
});
