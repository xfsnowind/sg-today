/**
 * Client code must not use a regex lookbehind. `apps/web/package.json`
 * browserslist includes Safari and iOS 16.0-16.3, which support lookbehind
 * only from 16.4: there a regex literal with one is a SyntaxError when the
 * module is parsed, and `new RegExp` with one throws when it runs, so a module
 * that builds one at load breaks every page that imports it (#371 review).
 * Scanned: the web's own client folders and the src of every workspace package
 * the web depends on. Scraper code runs on Node and may use lookbehind.
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const WEB = path.resolve(__dirname, "..");
const ROOT = path.resolve(WEB, "../..");
const LOOKBEHIND = /\(\?<[=!]/;

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) return name === "node_modules" ? [] : sourceFiles(full);
    return /\.(ts|tsx|js|jsx|mjs)$/.test(name) ? [full] : [];
  });
}

const pkg = JSON.parse(readFileSync(path.join(WEB, "package.json"), "utf8")) as {
  dependencies: Record<string, string>;
};
const packageDirs = Object.keys(pkg.dependencies)
  .filter((dep) => dep.startsWith("@sg-today/"))
  .map((dep) => path.join(ROOT, "packages", dep.slice("@sg-today/".length), "src"));
const dirs = [...["app", "components", "lib"].map((d) => path.join(WEB, d)), ...packageDirs];

describe("client code regexes", () => {
  it("scans the web's client folders and every workspace package it imports", () => {
    expect(packageDirs.map((d) => path.relative(ROOT, d))).toContain("packages/analytics/src");
    for (const dir of dirs) expect(statSync(dir).isDirectory()).toBe(true);
  });

  it.each(dirs.map((d) => [path.relative(ROOT, d), d]))("%s has no lookbehind", (_rel, dir) => {
    const offenders = sourceFiles(dir).flatMap((file) =>
      readFileSync(file, "utf8")
        .split("\n")
        .flatMap((line, i) =>
          LOOKBEHIND.test(line) ? [`${path.relative(ROOT, file)}:${i + 1}: ${line.trim()}`] : [],
        ),
    );
    expect(
      offenders,
      "regex lookbehind throws a SyntaxError on Safari/iOS 16.0-16.3, which the browserslist in apps/web/package.json still supports",
    ).toEqual([]);
  });
});
