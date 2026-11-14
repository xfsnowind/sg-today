// Scaffold a repeat post from its source post (src/social/repost.ts).
//
//   pnpm social:repost -- --date 2026-10-09 --theme weekend-essentials [--force]
//
// For each platform in the theme's REPOSTS entry, scaffolds the repeat's own
// publish-date folder from the finished Friday post at
// output/social/{date}/{platform}/{theme}/: copies _persist/_facts/selection
// and writes a pending post.json (same events, caption fields cleared) whose
// `images` REFERENCE the Friday post's event images — no image is copied
// (owner, 2026-10-03). If an event already started by the repeat's slot, its
// slide must be dropped and the rest renumbered, so that platform falls back
// to copying the event slides + slide HTML + raw/ ("copy" mode). It never
// copies the cover, the caption, _render.json or the reel:
// the repeat's designer makes a new cover and caption, renders the cover with
// `social:render-html --only`, and (IG) rebuilds the reel with `social:reel
// --date {repeat date}`. Selection is not re-run.
//
// Exits 1 when the source is not finished, the target already holds the
// designer's work (a cover slide or caption; --force overwrites), or — after dropping events that
// start before the repeat's slot — the post would fall under its floor.
import {
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import {
  planRepost,
  repostDate,
  repostFor,
  repostInstant,
  withStartTimes,
} from "../src/social/repost.js";
import { eventFloor, type Platform, type ThemeKey } from "../src/social/types.js";
import { SLOT_LEAD_MS } from "../src/social/phase-a.js";

const args = process.argv.slice(2).filter((a) => a !== "--");
const arg = (name: string) => {
  const i = args.indexOf(name);
  return i === -1 ? undefined : args[i + 1];
};
const date = arg("--date");
const theme = arg("--theme");
const force = args.includes("--force");
// --drop <substring>, repeatable: events whose source_url contains it are
// dropped like a started one (e.g. registration closes before the slot).
const drops = args.flatMap((a, i) => (a === "--drop" && args[i + 1] ? [args[i + 1]] : []));
if (!date || !/^\d{4}-\d{2}-\d{2}$/.test(date) || !theme) {
  console.error(
    "usage: social:repost -- --date <source YYYY-MM-DD> --theme <theme> [--drop <source_url part>]... [--force]",
  );
  process.exit(2);
}
const repost = repostFor(theme);
if (!repost) {
  console.error(`social:repost: "${theme}" has no repeat post (src/social/repost.ts REPOSTS)`);
  process.exit(2);
}

const ROOT = join(fileURLToPath(new URL(".", import.meta.url)), "..", "output", "social");
const toDate = repostDate(date, repost);
const slot = repostInstant(date, repost);
const hhmm = `${String(repost.hour).padStart(2, "0")}:${String(repost.minute).padStart(2, "0")}`;

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    return statSync(p).isDirectory() ? walk(p) : [p];
  });
}

let failed = false;
for (const platform of repost.platforms as Platform[]) {
  const src = join(ROOT, date, platform, theme);
  const dst = join(ROOT, toDate, platform, theme);
  const label = `${platform}/${theme}`;
  if (!existsSync(join(src, "caption.md")) || !existsSync(join(src, "post.json"))) {
    console.error(`✗ ${label}: source ${src} is not a finished post (no caption.md / post.json)`);
    failed = true;
    continue;
  }
  // The designer's work — a new cover slide or a caption — must never be
  // clobbered by a re-run; a bare scaffold may be refreshed freely.
  const designed = ["caption.md", "slides/cover.html", "slides/00-cover.html"].filter((f) =>
    existsSync(join(dst, f)),
  );
  if (designed.length && !force) {
    console.error(
      `✗ ${label}: ${dst} already has ${designed.join(", ")} — pass --force to overwrite`,
    );
    failed = true;
    continue;
  }
  const post = JSON.parse(readFileSync(join(src, "post.json"), "utf8"));
  // RedNote's post.json events carry no start_time; _persist.json does.
  const persistPath = join(src, "_persist.json");
  if (existsSync(persistPath)) {
    post.events = withStartTimes(
      post.events ?? [],
      JSON.parse(readFileSync(persistPath, "utf8")).events ?? [],
    );
  }
  const files = walk(src).map((p) => relative(src, p));
  const plan = planRepost(platform, files, post, date, slot, {
    drop: (e) => drops.some((d) => String(e.source_url ?? "").includes(d)),
  });

  mkdirSync(dst, { recursive: true });
  for (const f of plan.copy) {
    mkdirSync(join(dst, f, ".."), { recursive: true });
    cpSync(join(src, f), join(dst, f));
  }
  writeFileSync(join(dst, "post.json"), JSON.stringify(plan.post, null, 2) + "\n");

  const remaining = (post.events?.length ?? 0) - plan.pastEvents.length;
  const floor = eventFloor(theme as ThemeKey, platform);
  console.log(
    `✓ ${label}: ${date} → ${toDate} ${hhmm} SGT — ${plan.mode} mode, copied ${plan.copy.length} file(s), ${post.events?.length ?? 0} events` +
      (plan.mode === "reference" ? ` (images stay in ${date}/${platform}/${theme})` : ""),
  );
  for (const e of plan.pastEvents) {
    console.log(
      `  ⚠ ${e.start_time && Date.parse(e.start_time) < slot + SLOT_LEAD_MS ? `starts before the ${hhmm} slot + 1h lead` : "named by --drop"}, drop its slide and renumber the rest: ${e.title} (${e.start_time})`,
    );
  }
  if (remaining < floor) {
    console.error(
      `  ✗ ${remaining} events left after dropping past ones — under the ${platform} floor of ${floor}`,
    );
    failed = true;
  }
}

if (!failed) {
  console.log(
    `\nNext: design the new cover + caption in each ${toDate}/{platform}/${theme}/ folder`,
  );
  console.log(
    `(cover photos: reference ../../../../${date}/{platform}/${theme}/raw/… from slides/),`,
  );
  console.log(
    `render the cover with social:render-html --only, then (IG) social:reel --date ${toDate}.`,
  );
}
process.exit(failed ? 1 : 0);
