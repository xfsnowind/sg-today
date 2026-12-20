import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";
import { test } from "node:test";
import { unreachable } from "./unreachable.mjs";

function app(files) {
  const dir = mkdtempSync(join(tmpdir(), "unreachable-"));
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), text);
  }
  return dir;
}

test("a file that only its test imports is unreachable", () => {
  const dir = app({
    "package.json": JSON.stringify({ scripts: { run: "tsx src/index.ts" } }),
    "src/index.ts": 'import { a } from "./lib/used.js";',
    "src/lib/used.ts": 'export const a = 1; import("./lazy.js");',
    "src/lib/lazy.ts": "export const b = 2;",
    "src/lib/orphan.ts": "export const c = 3;",
    "src/lib/__tests__/orphan.test.ts": 'import { c } from "../orphan.js";',
    "tests/orphan.test.ts": 'import { c } from "../src/lib/orphan.js";',
  });
  assert.deepEqual(unreachable(dir), ["src/lib/orphan.ts"]);
});

test("a file reached from a script in scripts/ is alive", () => {
  const dir = app({
    "package.json": JSON.stringify({ scripts: {} }),
    "src/index.ts": "",
    "scripts/tool.ts": 'import { x } from "../src/lib/tool-only.js";',
    "src/lib/tool-only.ts": "export const x = 1;",
  });
  assert.deepEqual(unreachable(dir), []);
});

test("a relative app path gives the same answer as an absolute one", () => {
  const dir = app({
    "package.json": JSON.stringify({ scripts: {} }),
    "src/index.ts": 'import { a } from "./lib/used.js";',
    "src/lib/used.ts": "export const a = 1;",
  });
  assert.deepEqual(unreachable(relative(process.cwd(), dir)), []);
});
