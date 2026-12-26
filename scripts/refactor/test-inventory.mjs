#!/usr/bin/env node
// Static inventory of every test file in the repo, one TSV row per file.
// Usage: node scripts/refactor/test-inventory.mjs [outFile]
// Reads tracked files only (git ls-files). Runs no tests.
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

/** Lines the way `wc -l` counts them: a trailing newline does not start a new line. */
function countLines(text) {
  if (text === "") return 0;
  const n = text.split("\n").length;
  return text.endsWith("\n") ? n - 1 : n;
}

const TEST_FILE = /\.(test|spec)\.(ts|tsx|mjs|js)$/;
const SOURCE_EXT = [".ts", ".tsx", ".mjs", ".js"];

// A test declaration: `it("title"`, `test.skip("title"`, or an `it.each(...)` table.
// Not `test.describe(`, a hook, or a conditional `test.skip(condition, reason)` inside a test body.
const TEST_CALL =
  /^\s*(?:it|test)(?:(?:\.(?:skip|only|todo|concurrent|fails|fixme))*\s*\(\s*["'`]|\.each\b)/gm;

const count = (text, re) => (text.match(re) ?? []).length;

/** Counts the signals the audit reads from one test file's text. */
export function measure(text) {
  return {
    loc: countLines(text),
    tests: count(text, TEST_CALL),
    skipped: count(text, /\b(it|test|describe)\.(skip|todo|skipIf|fixme)\b/g),
    expects: count(text, /\bexpect(\.soft)?\s*\(/g),
    moduleMocks: count(text, /\bvi\.(mock|doMock)\s*\(/g),
    spyAssertions: count(
      text,
      /\.(toHaveBeenCalled|toHaveBeenCalledTimes|toHaveBeenCalledWith|toHaveBeenLastCalledWith|toHaveBeenNthCalledWith)\b/g,
    ),
    snapshots: count(
      text,
      /\.(toMatchSnapshot|toMatchInlineSnapshot|toMatchFileSnapshot|toHaveScreenshot)\b/g,
    ),
    titles: [
      ...text.matchAll(
        /^\s*(?:it|test)(?:\.(?:skip|only|todo|concurrent|fails|fixme))*\s*\(\s*(["'`])(.+?)\1/gm,
      ),
    ].map((m) => m[2]),
  };
}

/** Resolves the relative imports of a test file to tracked non-test source files. */
export function importedSources(testPath, text, root) {
  const found = new Set();
  const app = testPath.split("/").slice(0, 2).join("/");
  for (const m of text.matchAll(
    /(?:from|import|mock|doMock)\s*\(?\s*["']((?:\.{1,2}|@)\/[^"']+)["']/g,
  )) {
    // `@/x` is the Next.js path alias for the app root.
    const target = m[1].startsWith("@/")
      ? resolve(root, app, m[1].slice(2))
      : resolve(root, dirname(testPath), m[1]);
    const base = target.replace(/\.js$/, "");
    const hit = ["", ...SOURCE_EXT, ...SOURCE_EXT.map((e) => `/index${e}`)]
      .map((suffix) => base + suffix)
      .find((p) => existsSync(p) && !TEST_FILE.test(p) && /\.[a-z]+$/.test(p));
    if (hit) found.add(relative(root, hit));
  }
  return [...found].sort();
}

function main() {
  const root = execFileSync("git", ["rev-parse", "--show-toplevel"], { encoding: "utf8" }).trim();
  const files = execFileSync("git", ["ls-files"], {
    cwd: root,
    encoding: "utf8",
    maxBuffer: 64 << 20,
  })
    .split("\n")
    .filter((f) => TEST_FILE.test(f) && !/^(\.agents|\.claude|scripts\/refactor)\//.test(f));

  const rows = files.map((file) => {
    const text = readFileSync(join(root, file), "utf8");
    const m = measure(text);
    const commits = execFileSync("git", ["log", "--format=%cs", "--follow", "--", file], {
      cwd: root,
      encoding: "utf8",
    })
      .trim()
      .split("\n")
      .filter(Boolean);
    return {
      file,
      ...m,
      sources: importedSources(file, text, root),
      commits: commits.length,
      lastTouched: commits[0] ?? "",
    };
  });

  const titleOwners = new Map();
  for (const r of rows)
    for (const t of new Set(r.titles)) titleOwners.set(t, [...(titleOwners.get(t) ?? []), r.file]);

  const header = [
    "file",
    "loc",
    "tests",
    "skipped",
    "expects",
    "expects_per_test",
    "module_mocks",
    "spy_assertions",
    "snapshots",
    "titles_shared_with_other_files",
    "sources_imported",
    "first_source",
    "commits",
    "last_touched",
  ];
  const lines = rows.map((r) =>
    [
      r.file,
      r.loc,
      r.tests,
      r.skipped,
      r.expects,
      r.tests ? (r.expects / r.tests).toFixed(1) : "0",
      r.moduleMocks,
      r.spyAssertions,
      r.snapshots,
      new Set(r.titles.filter((t) => titleOwners.get(t).length > 1)).size,
      r.sources.length,
      r.sources[0] ?? "",
      r.commits,
      r.lastTouched,
    ].join("\t"),
  );
  const out = [header.join("\t"), ...lines].join("\n") + "\n";

  const outFile = process.argv[2];
  if (outFile) writeFileSync(outFile, out);
  else process.stdout.write(out);

  const sum = (k) => rows.reduce((n, r) => n + r[k], 0);
  console.error(
    `test files=${rows.length} tests=${sum("tests")} loc=${sum("loc")} expects=${sum("expects")} ` +
      `module_mocks=${sum("moduleMocks")} skipped=${sum("skipped")} no_source_import=${rows.filter((r) => !r.sources.length).length}`,
  );
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main();
