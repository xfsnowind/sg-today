#!/usr/bin/env node
// Lists apps/scraper/src files that no entry point reaches when test files do not count.
// knip treats test files as entry points, so a module that only its own test imports looks alive there.
// Entry points: every .ts file a package.json script names, every file in scripts/ and src/scripts/,
// src/index.ts and src/audit.ts. A dead script still counts as an entry, so the list is a lower bound.
// Usage: node scripts/refactor/unreachable.mjs [appDir]   (default: apps/scraper)
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

/** Lines the way `wc -l` counts them: a trailing newline does not start a new line. */
function countLines(text) {
  if (text === "") return 0;
  const n = text.split("\n").length;
  return text.endsWith("\n") ? n - 1 : n;
}

const IMPORT = /(?:from|import)\s*\(?\s*["'](\.{1,2}\/[^"']+)["']/g;
const isTest = (f) => /(\.test\.|\.spec\.|\/__tests__\/|\/tests\/)/.test(f);

function walk(dir) {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.name === "node_modules"
      ? []
      : e.isDirectory()
        ? walk(join(dir, e.name))
        : [join(dir, e.name)],
  );
}

function resolveImport(from, spec) {
  const base = resolve(dirname(from), spec).replace(/\.js$/, "");
  return [base, `${base}.ts`, `${base}.tsx`, join(base, "index.ts")].find(
    (p) => existsSync(p) && statSync(p).isFile(),
  );
}

/** Returns the files under `<appDir>/src` that the entry points never import, directly or through other files. */
export function unreachable(appPath) {
  const appDir = resolve(appPath);
  const scripts = Object.values(
    JSON.parse(readFileSync(join(appDir, "package.json"), "utf8")).scripts ?? {},
  );
  const named = scripts
    .flatMap((cmd) => cmd.match(/[\w./-]+\.ts\b/g) ?? [])
    .map((p) => join(appDir, p));
  const topLevel = (dir) =>
    walk(join(appDir, dir)).filter((f) => dirname(f) === join(appDir, dir) && f.endsWith(".ts"));
  const entries = [
    ...named,
    ...topLevel("scripts"),
    ...topLevel("src/scripts"),
    join(appDir, "src/index.ts"),
    join(appDir, "src/audit.ts"),
  ];

  const seen = new Set();
  const stack = entries.filter((f) => existsSync(f) && !isTest(f));
  while (stack.length) {
    const file = stack.pop();
    if (seen.has(file)) continue;
    seen.add(file);
    for (const m of readFileSync(file, "utf8").matchAll(IMPORT)) {
      const target = resolveImport(file, m[1]);
      if (target && !seen.has(target)) stack.push(target);
    }
  }
  return walk(join(appDir, "src"))
    .filter((f) => /\.tsx?$/.test(f) && !isTest(f) && !seen.has(f))
    .map((f) => relative(appDir, f))
    .sort();
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const appDir = process.argv[2] ?? "apps/scraper";
  const files = unreachable(appDir);
  const lines = files.reduce((n, f) => n + countLines(readFileSync(join(appDir, f), "utf8")), 0);
  console.log(files.join("\n"));
  console.error(`unreachable without tests: files=${files.length} lines=${lines} (${appDir}/src)`);
}
