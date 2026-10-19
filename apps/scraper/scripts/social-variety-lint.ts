// CLI: the cross-post variety gate (src/social/variety.ts) for one publish date.
//
//   pnpm --filter @sg-today/scraper social:variety-lint -- 2026-10-25
//
// Checks every finished RN / IG post dated {date} against its Phase A plan
// (`_persist.json` `variety`) and against the same platform's posts within the
// variety window: slide templates from the pool and not repeated, a cover the
// adjacent day and the theme's previous edition do not have, and on RedNote a
// title shape, opening/closing line, body structure and tag set that do not
// repeat the neighbours'. Exits 1 on any violation, like caption-lint.
//
// Why a gate: Xiaohongshu's permanent warning of 2026-10-18 — "封面、标题、正文
// 都像套用同一模板". Parallel designers cannot see each other, so nothing short
// of a measured check keeps them apart.
import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { THEMES, type Platform, type ThemeKey } from "../src/social/types.js";
import { VARIETY_WINDOW_DAYS, checkVariety } from "../src/social/variety.js";
import { loadPostRecords, readPlan, readPostRecord } from "../src/social/variety-io.js";

const date = process.argv.slice(2).find((a) => /^\d{4}-\d{2}-\d{2}$/.test(a));
if (!date) {
  console.error("usage: social:variety-lint -- <YYYY-MM-DD>");
  process.exit(2);
}
const ROOT = join(fileURLToPath(new URL(".", import.meta.url)), "..", "output", "social");

let checked = 0;
let failed = 0;
for (const platform of ["rednote", "instagram"] as Platform[]) {
  const pdir = join(ROOT, date, platform);
  if (!existsSync(pdir)) continue;
  const neighbours = loadPostRecords(ROOT, platform, date, VARIETY_WINDOW_DAYS);
  for (const theme of readdirSync(pdir).sort()) {
    const dir = join(pdir, theme);
    const label = `${date}/${platform}/${theme}`;
    const rec = readPostRecord(dir);
    if (!rec || !existsSync(join(dir, "caption.md"))) {
      console.log(`SKIP ${label} — not finished (no post.json / caption.md)`);
      continue;
    }
    checked += 1;
    const hint = THEMES[theme as ThemeKey]?.rednoteTitleHint ?? "";
    const errs = checkVariety(rec, readPlan(dir), neighbours, hint);
    if (errs.length) {
      failed += 1;
      console.log(`FAIL ${label}`);
      for (const e of errs) console.log(`       ${e}`);
    }
  }
}
console.log(`\n[variety-lint] ${checked} post(s): ${checked - failed} pass, ${failed} FAIL`);
process.exit(failed > 0 ? 1 : 0);
