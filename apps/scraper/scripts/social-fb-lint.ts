// Check one week of Facebook group posts against each group's rules.
//
//   pnpm social:fb-lint -- output/social/fb-groups/2026-10-26
//
// Per post (src/social/fb-lint.ts): known group, one link with the group's
// exact UTM (or none where the rules ban links), no hashtags / Chinese / a
// lowercase audience line where the rules say so, and its card on disk.
// Across posts: one per group, groups sharing members don't read alike, and no
// group's post is a light reword of last week's. Exits 1 on any finding.
import { existsSync, readFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { fridayOfWeek } from "../src/social/fb-groups.js";
import {
  finding,
  findingLine,
  lintFbPost,
  lintFbWeek,
  parseFbPost,
  postFiles,
} from "../src/social/fb-lint.js";
import { validatePhotos, type FbPhoto } from "../src/social/fb-photos.js";

const dirArg = process.argv.slice(2).find((a) => a !== "--" && !a.startsWith("--"));
if (!dirArg) {
  console.error("usage: social:fb-lint -- <fb-groups week dir>");
  process.exit(2);
}
const dir = resolve(dirArg);
const monday = basename(dir);
const friday = fridayOfWeek(monday);
const lastMonday = new Date(Date.parse(`${monday}T00:00:00Z`) - 7 * 864e5)
  .toISOString()
  .slice(0, 10);
const read = (d: string) =>
  postFiles(d).map((f) => ({ f, p: parseFbPost(readFileSync(f, "utf8")) }));

const posts = read(dir);
if (posts.length === 0) {
  console.error(`[fb-lint] no posts in ${dir}`);
  process.exit(1);
}
const previous = read(join(dirname(dir), lastMonday));

let failed = 0;
for (const { f, p } of posts) {
  const errs = lintFbPost(p, friday);
  if (p.image && !existsSync(join(dir, p.image)))
    errs.push(finding("missing-card", `${p.image} not rendered`));
  for (const ph of p.photos)
    if (!existsSync(join(dir, ph)))
      errs.push(finding("missing-photo", `${ph} not downloaded (social:fb-photos)`));
  if (errs.length) failed += 1;
  console.log(
    `  ${errs.length ? "✗" : "✓"} ${basename(f)}${errs.map((e) => `\n      ${findingLine(e)}`).join("")}`,
  );
}
const week = lintFbWeek(
  posts.map((x) => x.p),
  previous.map((x) => x.p),
);
// photos.json is optional: a week without it posts the card alone.
if (existsSync(join(dir, "photos.json")))
  week.push(
    ...validatePhotos(
      JSON.parse(readFileSync(join(dir, "photos.json"), "utf8")) as FbPhoto[],
      posts.map((x) => x.p),
    ),
  );
for (const e of week) console.log(`  ✗ ${findingLine(e)}`);
console.log(`\n[fb-lint] ${posts.length} post(s), ${failed + week.length} finding(s)`);
process.exit(failed + week.length ? 1 : 0);
