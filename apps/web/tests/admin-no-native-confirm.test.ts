/**
 * No admin page may use the native `window.confirm()` / `alert()` for its
 * destructive actions.
 *
 * The native dialog renders "sgtoday.sg says" as browser chrome, cannot be
 * styled, blocks the main thread, and cannot name the row being deleted. A
 * source-level guard because a reintroduced `confirm()` would still "work", so
 * nothing else would fail — it would just quietly look broken again.
 */
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const PAGES = [
  "app/admin/rules/page.tsx",
  "app/admin/category-keywords/page.tsx",
  "app/admin/price-patterns/page.tsx",
];

/**
 * Source with comments stripped. Without this the guard matches its own
 * explanatory comments ("replaces alert()", "no native confirm()") and can never
 * pass — the check must look at CODE, not prose.
 */
function read(rel: string): string {
  return readFileSync(join(import.meta.dirname, "..", rel), "utf8")
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/(^|[^:])\/\/.*$/gm, "$1");
}

describe.each(PAGES)("%s", (rel) => {
  const src = read(rel);

  it("does not call the native confirm()", () => {
    // Matches `confirm(` / `window.confirm(` but not `onConfirm` / `confirmLabel`.
    expect(src).not.toMatch(/(?<![A-Za-z])(?:window\.)?confirm\s*\(/);
  });

  it("does not call the native alert()", () => {
    expect(src).not.toMatch(/(?<![A-Za-z])(?:window\.)?alert\s*\(/);
  });

  it("uses the in-app ConfirmDialog instead", () => {
    expect(src).toMatch(/ConfirmDialog/);
  });
});
