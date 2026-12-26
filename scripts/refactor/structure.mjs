#!/usr/bin/env node
// Structure metrics for every tracked production source file: one TSV row per function and one per file.
// Usage: node scripts/refactor/structure.mjs [outDir]   (default: tmp/refactor-baseline)
// Writes functions.tsv and files.tsv, and prints the counts the refactor is measured against.
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";

/** Lines the way `wc -l` counts them: a trailing newline does not start a new line. */
function countLines(text) {
  if (text === "") return 0;
  const n = text.split("\n").length;
  return text.endsWith("\n") ? n - 1 : n;
}

const SOURCE =
  /^(apps\/(scraper\/(src|scripts)|web\/(app|components|lib|i18n))|packages\/[^/]+\/src|workers\/[^/]+\/src)\/.*\.(ts|tsx)$/;
const TEST = /(\.test\.|\.spec\.|\/__tests__\/|\/tests\/|\.d\.ts$)/;
const HOOK = /^use[A-Z]/;

export const LIMITS = { fileLines: 500, functionLines: 80, branches: 25, hooks: 8, params: 5 };

const BRANCH_KINDS = new Set([
  ts.SyntaxKind.IfStatement,
  ts.SyntaxKind.ForStatement,
  ts.SyntaxKind.ForOfStatement,
  ts.SyntaxKind.ForInStatement,
  ts.SyntaxKind.WhileStatement,
  ts.SyntaxKind.DoStatement,
  ts.SyntaxKind.CaseClause,
  ts.SyntaxKind.CatchClause,
  ts.SyntaxKind.ConditionalExpression,
]);
const NESTING_KINDS = new Set([
  ts.SyntaxKind.IfStatement,
  ts.SyntaxKind.ForStatement,
  ts.SyntaxKind.ForOfStatement,
  ts.SyntaxKind.ForInStatement,
  ts.SyntaxKind.WhileStatement,
  ts.SyntaxKind.DoStatement,
  ts.SyntaxKind.SwitchStatement,
  ts.SyntaxKind.TryStatement,
]);
const SHORT_CIRCUIT = new Set([
  ts.SyntaxKind.AmpersandAmpersandToken,
  ts.SyntaxKind.BarBarToken,
  ts.SyntaxKind.QuestionQuestionToken,
]);

const isFunction = (n) =>
  ts.isFunctionDeclaration(n) ||
  ts.isFunctionExpression(n) ||
  ts.isArrowFunction(n) ||
  ts.isMethodDeclaration(n);

function nameOf(node) {
  if (node.name && ts.isIdentifier(node.name)) return node.name.text;
  const p = node.parent;
  if (p && (ts.isVariableDeclaration(p) || ts.isPropertyAssignment(p)) && ts.isIdentifier(p.name))
    return p.name.text;
  return "(anonymous)";
}

/** Measures every named function in one source text. A nested function is measured on its own and also counts inside its parent. */
export function measureFunctions(fileName, text) {
  const sf = ts.createSourceFile(
    fileName,
    text,
    ts.ScriptTarget.Latest,
    true,
    fileName.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
  );
  const line = (pos) => sf.getLineAndCharacterOfPosition(pos).line + 1;
  const out = [];

  const visit = (node) => {
    if (isFunction(node) && node.body) {
      const name = nameOf(node);
      if (name !== "(anonymous)") {
        const m = {
          name,
          start: line(node.getStart(sf)),
          lines: 0,
          params: node.parameters.length,
          branches: 0,
          depth: 0,
          hooks: 0,
          jsx: 0,
        };
        m.lines = line(node.end) - m.start + 1;
        const walk = (n, depth) => {
          if (BRANCH_KINDS.has(n.kind)) m.branches++;
          if (ts.isBinaryExpression(n) && SHORT_CIRCUIT.has(n.operatorToken.kind)) m.branches++;
          if (
            ts.isCallExpression(n) &&
            ts.isIdentifier(n.expression) &&
            HOOK.test(n.expression.text)
          )
            m.hooks++;
          if (ts.isJsxOpeningElement(n) || ts.isJsxSelfClosingElement(n)) m.jsx++;
          const next = NESTING_KINDS.has(n.kind) ? depth + 1 : depth;
          if (next > m.depth) m.depth = next;
          ts.forEachChild(n, (c) => walk(c, next));
        };
        walk(node.body, 0);
        out.push(m);
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return out;
}

function resolveImport(root, from, spec) {
  const base = (
    spec.startsWith("@/")
      ? resolve(root, from.split("/").slice(0, 2).join("/"), spec.slice(2))
      : resolve(root, dirname(from), spec)
  ).replace(/\.js$/, "");
  const hit = [
    base,
    `${base}.ts`,
    `${base}.tsx`,
    join(base, "index.ts"),
    join(base, "index.tsx"),
  ].find((p) => existsSync(p) && /\.tsx?$/.test(p));
  return hit && relative(root, hit);
}

function main() {
  const root = execFileSync("git", ["rev-parse", "--show-toplevel"], { encoding: "utf8" }).trim();
  const outDir = resolve(process.argv[2] ?? join(root, "tmp/refactor-baseline"));
  mkdirSync(outDir, { recursive: true });
  const tracked = execFileSync("git", ["ls-files"], {
    cwd: root,
    encoding: "utf8",
    maxBuffer: 64 << 20,
  }).split("\n");
  const files = tracked.filter((f) => SOURCE.test(f) && !TEST.test(f));
  const importers = tracked.filter(
    (f) => /\.(ts|tsx)$/.test(f) && !TEST.test(f) && existsSync(join(root, f)),
  );

  const fanIn = new Map();
  for (const f of importers) {
    const text = readFileSync(join(root, f), "utf8");
    const targets = new Set(
      [...text.matchAll(/(?:from|import)\s*\(?\s*["']((?:\.{1,2}|@)\/[^"']+)["']/g)].map((m) =>
        resolveImport(root, f, m[1]),
      ),
    );
    for (const t of targets) if (t && t !== f) fanIn.set(t, (fanIn.get(t) ?? 0) + 1);
  }

  const fnRows = [];
  const fileRows = [];
  for (const f of files) {
    const text = readFileSync(join(root, f), "utf8");
    const fns = measureFunctions(f, text);
    for (const m of fns)
      fnRows.push([f, m.name, m.start, m.lines, m.params, m.branches, m.depth, m.hooks, m.jsx]);
    fileRows.push([
      f,
      countLines(text),
      fns.length,
      Math.max(0, ...fns.map((m) => m.lines)),
      (text.match(/^export\s/gm) ?? []).length,
      (text.match(/^import\s/gm) ?? []).length,
      fanIn.get(f) ?? 0,
    ]);
  }
  const tsv = (header, rows) => [header, ...rows.map((r) => r.join("\t"))].join("\n") + "\n";
  writeFileSync(
    join(outDir, "functions.tsv"),
    tsv(
      "file\tfunction\tline\tlines\tparams\tbranches\tdepth\thooks\tjsx",
      fnRows.sort((a, b) => b[3] - a[3]),
    ),
  );
  writeFileSync(
    join(outDir, "files.tsv"),
    tsv(
      "file\tlines\tfunctions\tlongest_function\texports\timports\timported_by",
      fileRows.sort((a, b) => b[1] - a[1]),
    ),
  );

  const n = (pred) => fnRows.filter(pred).length;
  console.log(
    `files=${fileRows.length} over_${LIMITS.fileLines}_lines=${fileRows.filter((r) => r[1] > LIMITS.fileLines).length} ` +
      `functions=${fnRows.length} over_${LIMITS.functionLines}_lines=${n((r) => r[3] > LIMITS.functionLines)} ` +
      `over_${LIMITS.branches}_branches=${n((r) => r[5] > LIMITS.branches)} over_${LIMITS.params}_params=${n((r) => r[4] > LIMITS.params)} ` +
      `components_with_${LIMITS.hooks}_or_more_hooks=${n((r) => r[7] >= LIMITS.hooks)}`,
  );
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main();
