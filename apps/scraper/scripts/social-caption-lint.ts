// CLI: check generated caption.md files against the per-platform limits in
// src/social/caption-lint.ts. Exits 1 on any violation so it works as a gate.
//
//   pnpm --filter @sg-today/scraper social:caption-lint            # all dates
//   pnpm --filter @sg-today/scraper social:caption-lint -- 2026-09-01
//
// Why a gate and not a warning: an audit of the 68 most recent caption files
// (2026-08-26) found 19 violations of limits the skills ALREADY stated. The
// numbers were there; nothing measured them.
import { readFileSync, globSync } from "node:fs";
import { lintCaption } from "../src/social/caption-lint.js";

const dateArg = process.argv.slice(2).find((a) => !a.startsWith("-"));
const pattern = `output/social/${dateArg ?? "*"}/*/*/caption.md`;
const files = globSync(pattern).sort();

if (files.length === 0) {
  console.error(`[caption-lint] no caption.md matched ${pattern}`);
  process.exit(1);
}

let failed = 0;
for (const f of files) {
  const parts = f.split("/");
  const platform = parts[parts.length - 3];
  const date = parts[parts.length - 4];
  const errs = lintCaption(platform, readFileSync(f, "utf8"), date);
  if (errs.length > 0) {
    failed += 1;
    console.log(`FAIL ${f}`);
    for (const e of errs) console.log(`       ${e}`);
  }
}

const clean = files.length - failed;
console.log(`\n[caption-lint] ${files.length} file(s): ${clean} pass, ${failed} FAIL`);
process.exit(failed > 0 ? 1 : 0);
