#!/usr/bin/env node
// Moves the files of apps/scraper/src/lib/ into the directories that lib-moves.json names (SRUN-10), and
// repairs every path that named one: imports, vi.mock and its siblings, prose, configs and docs.
// Usage: node scripts/refactor/move-lib.mjs
// It works on any tree. A second run changes nothing, and on a branch that merged the moved tree it moves
// and repairs only what still has an old path. When a relative path points at no file it changes nothing
// and exits 1, because tsc does not see a stale vi.mock path.
//
// To bring the move into a branch that was open while it landed, with MOVE as the commit of the move:
//   git merge MOVE^                               resolve what the branch itself conflicts with
//   node scripts/refactor/move-lib.mjs            then commit
//   git merge -s ours MOVE                        the tool has already made all of it here
//   git merge origin/refactor/integration
import { execFileSync } from "node:child_process";
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { join, posix } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";

const { basename, dirname } = posix;
const LIB = "apps/scraper/src/lib";
const CODE = /^(apps|packages|workers)\/.*\.(ts|tsx|js|mjs)$/;
const TEXT = /\.(ts|tsx|js|mjs|json|md|tsv|yml|yaml|toml|sh|sql)$/;
/** The record of what was (applied migrations too), byte-exact test data, and the tests of this folder, which name invented files. */
const LEAVE =
  /^docs\/(project-history\.md|audits\/)|^supabase\/migrations\/|\/(__golden__|fixtures\/recorded)\/|^scripts\/refactor\/(move-lib\.mjs|.*\.test\.mjs)$/;
/** Files where a bare `lib/x.ts` means the web app's, when the web app has an x.ts. */
const WEB = /^apps\/web\/|^docs\/.*\bweb\b/;
const MODULE_CALL =
  /^(import|require|importActual|importOriginal)$|^(require|import\.meta)\.\w+$|\.(mock|doMock|unmock|doUnmock|importActual|importMock)$/;

/**
 * The relative paths in one source text that name a module or, in `new URL(…, import.meta.url)`, a file.
 * Last one first, so a replacement leaves the positions of the others alone.
 */
function relativePaths(file, text) {
  const sf = ts.createSourceFile(file, text, ts.ScriptTarget.Latest);
  const found = [];
  const take = (node, isUrl = false) => {
    if (node && ts.isStringLiteralLike(node) && /^\.\.?\//.test(node.text))
      found.push({ start: node.getStart(sf) + 1, end: node.end - 1, spec: node.text, isUrl });
  };
  const visit = (node) => {
    if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) take(node.moduleSpecifier);
    else if (ts.isExternalModuleReference(node)) take(node.expression);
    else if (ts.isImportTypeNode(node)) take(node.argument.literal);
    else if (ts.isCallExpression(node) && MODULE_CALL.test(node.expression.getText(sf)))
      take(node.arguments[0]);
    else if (ts.isNewExpression(node) && node.arguments?.[1]?.getText(sf) === "import.meta.url")
      take(node.arguments[0], true);
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return found.sort((a, b) => b.start - a.start);
}

/**
 * Compares the tree under `root` with `dirs` (directory under lib/ -> file names, "." for the files that
 * stay) and returns what is left to do: `renames` as [from, to], `edits` as final path -> new text, and
 * `problems` that need a person first.
 */
export function planMove(root, dirs) {
  const isFile = (path) => statSync(join(root, path), { throwIfNoEntry: false })?.isFile() ?? false;
  const problems = [];
  const newPlace = new Map();
  for (const [dir, names] of Object.entries(dirs))
    for (const name of names) newPlace.set(`${LIB}/${name}`, posix.join(LIB, dir, name));
  const oldPlace = new Map([...newPlace].map(([from, to]) => [to, from]));

  for (const name of readdirSync(join(root, LIB))) {
    const from = `${LIB}/${name}`;
    if (!name.endsWith(".ts")) continue;
    const to = newPlace.get(from);
    if (!to)
      problems.push(
        `${from} is not in lib-moves.json: name it under its directory, or under "." to leave it`,
      );
    else if (to !== from && isFile(to)) problems.push(`${from} and ${to} both exist: keep one`);
  }

  /** Where the file at `path` ends up. Undefined when there is none, there or at its new place. */
  const finalPlace = (path) => {
    const to = newPlace.get(path) ?? path;
    return isFile(path) || isFile(to) ? to : undefined;
  };
  const resolve = (path, isUrl) => {
    const stem = path.replace(/\.js$/, "");
    const hit = [
      `${stem}.ts`,
      `${stem}.tsx`,
      path,
      `${path}.d.ts`,
      `${path}/index.ts`,
      `${path}/index.tsx`,
    ].find(finalPlace);
    return hit ?? (isUrl && existsSync(join(root, path)) ? path : undefined);
  };
  /** The path that means the same file after the move. Undefined when it points at no file. */
  const follow = (file, { spec, isUrl }) => {
    const home = finalPlace(file);
    // A line that a merge carried into a moved file is still written for the old place.
    for (const from of [file, oldPlace.get(file) ?? file]) {
      const path = posix.join(dirname(from), spec);
      const hit = resolve(path, isUrl);
      if (!hit) continue;
      const to = finalPlace(hit) ?? hit;
      if (from === home && to === hit) return spec;
      const target = to === hit ? path : posix.join(dirname(to), basename(path));
      const relative = posix.relative(dirname(home), target);
      const slash = spec.endsWith("/") ? "/" : "";
      return `${relative.startsWith("../") ? "" : "./"}${relative}${slash}`;
    }
    return undefined;
  };

  const names = [...newPlace.keys()].map((path) => basename(path, ".ts")).join("|");
  const mention = new RegExp(
    String.raw`(https?://)?(?<![\w@$-])((?:[\w@.-]+/)*)lib/(${names})\.(ts|js)(?!\w)`,
    "g",
  );
  const followMentions = (file, text) =>
    text.replace(mention, (all, url, before, name, ext) => {
      if (url) return all;
      const bare = /^(\.\.?\/)*$/.test(before);
      const isWeb = bare && WEB.test(file) && isFile(`apps/web/lib/${name}.ts`);
      if (isWeb || !(bare || /(^|\/)src\/$/.test(before))) return all;
      const to = newPlace.get(`${LIB}/${name}.ts`);
      return `${before}lib/${posix.relative(LIB, dirname(to))}/${name}.${ext}`.replace("//", "/");
    });

  const files = execFileSync("git", ["ls-files", "-co", "--exclude-standard", "-z"], {
    cwd: root,
    encoding: "utf8",
    maxBuffer: 64 << 20,
  }).split("\0");
  const renames = [];
  const edits = new Map();
  for (const file of new Set(files)) {
    if (!TEXT.test(file) || LEAVE.test(file) || !isFile(file)) continue;
    if (lstatSync(join(root, file)).isSymbolicLink()) continue;
    const before = readFileSync(join(root, file), "utf8");
    let text = before;
    if (CODE.test(file))
      for (const path of relativePaths(file, before)) {
        const spec = follow(file, path);
        if (spec) text = text.slice(0, path.start) + spec + text.slice(path.end);
        else {
          const line = before.slice(0, path.start).split("\n").length;
          problems.push(`${file}:${line}: "${path.spec}" points at no file`);
        }
      }
    text = followMentions(file, text);
    const home = finalPlace(file);
    if (home !== file) renames.push([file, home]);
    if (text !== before) edits.set(home, text);
  }
  return { renames, edits, problems };
}

export function applyMove(root, { renames, edits }) {
  for (const [from, to] of renames) {
    mkdirSync(join(root, dirname(to)), { recursive: true });
    renameSync(join(root, from), join(root, to));
  }
  for (const [file, text] of edits) writeFileSync(join(root, file), text);
}

function main() {
  const root = execFileSync("git", ["rev-parse", "--show-toplevel"], { encoding: "utf8" }).trim();
  const dirs = JSON.parse(readFileSync(new URL("lib-moves.json", import.meta.url), "utf8"));
  const plan = planMove(root, dirs);
  if (plan.problems.length > 0) {
    console.error(`${plan.problems.join("\n")}\nNothing was changed.`);
    process.exit(1);
  }
  applyMove(root, plan);
  // A longer path can push an import over the line width, a shorter one can bring it back.
  const code = [...plan.edits.keys()].filter((file) => CODE.test(file));
  if (code.length > 0)
    execFileSync("pnpm", ["exec", "oxfmt", "--write", ...code], { cwd: root, stdio: "inherit" });
  const left = planMove(root, dirs);
  if (left.problems.length + left.renames.length + left.edits.size > 0)
    throw new Error(`A second run would not find a finished tree:\n${left.problems.join("\n")}`);
  console.log(`moved=${plan.renames.length} rewritten=${plan.edits.size}`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main();
