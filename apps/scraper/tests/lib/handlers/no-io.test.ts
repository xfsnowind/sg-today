/**
 * `lib/handlers/` holds the pure stages a source calls: parse a body, map a
 * row, read dates and prices out of text. No network, no database, no files
 * (docs/refactor/findings/structure-scraper-sources.md, the stage table).
 *
 * This walks the runtime imports of every handler, and of every module those
 * reach, and fails on anything outside the pure set below. Type-only imports
 * are erased at compile time, so they are not followed. A new import that does
 * no I/O belongs in PURE_MODULES or PURE_PACKAGES; one that does belongs in
 * `sources/`.
 *
 * The two files that decide what a job writes, `lib/store/upsert-plan.ts` and
 * `lib/dedup/plan.ts`, are held to the same set.
 */
import { describe, expect, it } from "vitest";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import ts from "typescript";

const SRC = resolve(import.meta.dirname, "../../../src");
const HANDLERS = join(SRC, "lib/handlers");

/** Modules outside `lib/handlers/` that a handler may reach, as paths under `src/`. */
const PURE_MODULES = new Set([
  "lib/audit/validator.ts",
  "lib/category/categorize.ts",
  "lib/category/category-anchor.ts",
  "lib/dates/date-utils.ts",
  "lib/dedup/dedup-utils.ts",
  "lib/dedup/one-event.ts",
  "lib/fetch/html-utils.ts",
  "lib/jsonld/jsonld-event-safe.ts",
  "lib/jsonld/jsonld-extractor.ts",
  "lib/occurrences/occurrence-classifier.ts",
  "lib/occurrences/occurrence-generator.ts",
  "lib/occurrences/occurrence-text-parser.ts",
  "lib/occurrences/pending-occurrences.ts",
  "lib/dates/schedule-parser.ts",
  "lib/dates/sgt-time.ts",
  // An in-memory list that the digest reads after the run.
  "lib/health/structure-warnings.ts",
  "lib/store/affiliate.ts",
  "lib/store/confirmed-row.ts",
  "lib/store/ended-grace.ts",
  "lib/store/well-formed-text.ts",
]);
const PURE_PACKAGES = new Set(["luxon", "@sg-today/types"]);

function isTypeOnly(node: ts.ImportDeclaration | ts.ExportDeclaration): boolean {
  if (ts.isExportDeclaration(node)) return node.isTypeOnly;
  const clause = node.importClause;
  if (!clause) return false;
  if (clause.isTypeOnly) return true;
  const named = clause.namedBindings;
  return (
    !clause.name &&
    named !== undefined &&
    ts.isNamedImports(named) &&
    named.elements.length > 0 &&
    named.elements.every((e) => e.isTypeOnly)
  );
}

function runtimeSpecifiers(file: string): string[] {
  const source = ts.createSourceFile(file, readFileSync(file, "utf8"), ts.ScriptTarget.Latest);
  const specs: string[] = [];
  const visit = (node: ts.Node) => {
    if (
      (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) &&
      node.moduleSpecifier &&
      ts.isStringLiteral(node.moduleSpecifier) &&
      !isTypeOnly(node)
    ) {
      specs.push(node.moduleSpecifier.text);
    } else if (
      ts.isCallExpression(node) &&
      node.expression.kind === ts.SyntaxKind.ImportKeyword &&
      node.arguments[0] &&
      ts.isStringLiteral(node.arguments[0])
    ) {
      specs.push(node.arguments[0].text);
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return specs;
}

function resolveRelative(from: string, spec: string): string {
  const base = resolve(dirname(from), spec);
  const candidates = [base.replace(/\.js$/, ".ts"), base, `${base}.ts`, join(base, "index.ts")];
  const hit = candidates.find((c) => c.endsWith(".ts") && existsSync(c));
  if (!hit) throw new Error(`cannot resolve "${spec}" from ${relative(SRC, from)}`);
  return hit;
}

/** Every module or package outside the pure set that `entries` reach at runtime, with its importer. */
function impureReach(entries: string[]): string[] {
  const found: string[] = [];
  const seen = new Set<string>();
  const queue = [...entries];
  while (queue.length > 0) {
    const file = queue.shift()!;
    if (seen.has(file)) continue;
    seen.add(file);
    const importer = relative(SRC, file);
    for (const spec of runtimeSpecifiers(file)) {
      if (!spec.startsWith(".")) {
        if (!PURE_PACKAGES.has(spec)) found.push(`${spec} (imported by ${importer})`);
        continue;
      }
      const target = resolveRelative(file, spec);
      const path = relative(SRC, target);
      if (!path.startsWith("lib/handlers/") && !PURE_MODULES.has(path)) {
        found.push(`${path} (imported by ${importer})`);
      }
      queue.push(target);
    }
  }
  return found;
}

describe("lib/handlers/ does no I/O", () => {
  const handlers = readdirSync(HANDLERS, { recursive: true, encoding: "utf8" })
    .filter((f) => f.endsWith(".ts"))
    .map((f) => join(HANDLERS, f));

  it("every handler reaches only pure modules at runtime", () => {
    expect(handlers.length).toBeGreaterThan(20);
    expect(impureReach(handlers)).toEqual([]);
  });

  it.each(["lib/store/upsert-plan.ts", "lib/dedup/plan.ts"])(
    "%s reaches only pure modules at runtime",
    (plan) => {
      expect(impureReach([join(SRC, plan)])).toEqual([]);
    },
  );

  it("the walk reports I/O when a module does reach it", () => {
    const reach = impureReach([join(SRC, "lib/store/upsert.ts")]);
    expect(reach).toContain("lib/store/supabase.ts (imported by lib/store/upsert.ts)");
    expect(reach).toContain("@supabase/supabase-js (imported by lib/store/supabase.ts)");
  });
});
