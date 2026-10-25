// Check one week of Facebook group posts against each group's rules.
//
//   pnpm social:fb-lint -- output/social/fb-groups/2026-10-26
//
// Per post (src/social/fb-lint.ts): known group, one link with the group's
// exact UTM (or none where the rules ban links), no hashtags / Chinese / a
// lowercase audience line where the rules say so, and its card on disk.
// Across posts: one per group, groups sharing members don't read alike, and no
// group's post is a light reword of last week's. Exits 1 on any finding.
import { existsSync, globSync, readFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { lintFbPost, lintFbWeek, parseFbPost } from "../src/social/fb-lint.js";

const dirArg = process.argv.slice(2).find((a) => a !== "--" && !a.startsWith("--"));
if (!dirArg) {
  console.error("usage: social:fb-lint -- <fb-groups week dir>");
  process.exit(2);
}
const dir = resolve(dirArg);
const monday = basename(dir);
const day = (iso: string, plus: number) =>
  new Date(Date.parse(`${iso}T00:00:00Z`) + plus * 864e5).toISOString().slice(0, 10);
const friday = day(monday, 4);
const read = (d: string) =>
  globSync(`${d}/[0-9]-*.md`)
    .sort()
    .map((f) => ({ f, p: parseFbPost(readFileSync(f, "utf8")) }));

const posts = read(dir);
if (posts.length === 0) {
  console.error(`[fb-lint] no posts in ${dir}`);
  process.exit(1);
}
const previous = read(join(dirname(dir), day(monday, -7)));

let failed = 0;
for (const { f, p } of posts) {
  const errs = lintFbPost(p, friday);
  if (p.image && !existsSync(join(dir, p.image)))
    errs.push(`missing-card: ${p.image} not rendered`);
  if (errs.length) failed += 1;
  console.log(
    `  ${errs.length ? "✗" : "✓"} ${basename(f)}${errs.map((e) => `\n      ${e}`).join("")}`,
  );
}
const week = lintFbWeek(
  posts.map((x) => x.p),
  previous.map((x) => x.p),
);
for (const e of week) console.log(`  ✗ ${e}`);
console.log(`\n[fb-lint] ${posts.length} post(s), ${failed + week.length} finding(s)`);
process.exit(failed + week.length ? 1 : 0);
