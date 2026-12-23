// Select events for ONE post — the single-theme counterpart of social:phase-a.
//
//   pnpm social:select -- --date 2026-10-03 --platform rednote --theme weekend-guide
//   pnpm social:select -- --date 2026-10-03 --platform instagram --theme family --max 12
//   pnpm social:select -- ... --dry-run     # print the picks, write nothing
//
// The selection of a Phase A job (selectPost in src/social/phase-a-io.ts), for a
// date and theme the weekly cadence does not cover (weekend-guide, an ad-hoc
// re-run). Writes the same /tmp/{platform}-{theme}.json, plus a placeholder
// post.json so a later post's cross-post dedup sees these picks.
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { clusterOf, jobFor } from "../src/social/phase-a.js";
import { selectPost, writePhaseAList } from "../src/social/phase-a-io.js";
import { THEMES, eventFloor, type ThemeKey } from "../src/social/types.js";

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? (process.argv[i + 1] ?? "") : undefined;
}

const date = arg("date");
const platform = arg("platform");
const theme = arg("theme");
const maxArg = arg("max");
if (
  !date ||
  !/^\d{4}-\d{2}-\d{2}$/.test(date) ||
  (platform !== "rednote" && platform !== "instagram") ||
  !theme ||
  process.argv.some((a) => a.startsWith("--max=")) ||
  (maxArg !== undefined && !/^[1-9]\d*$/.test(maxArg))
) {
  console.error(
    "usage: social:select -- --date YYYY-MM-DD --platform rednote|instagram --theme <theme> [--max N]",
  );
  process.exit(2);
}
if (!(theme in THEMES)) {
  console.error(`social:select: unknown theme "${theme}" — see THEMES in src/social/types.ts`);
  process.exit(2);
}
const target = jobFor(platform, theme as ThemeKey);
const job = { ...target, max: Number(maxArg ?? target.max) };
const { max } = job;

const post = await selectPost(job, date);
const { candidates, picked, dateRange, events, variety } = post;
console.log(
  `${platform}/${theme} pub ${date}: ${picked.length}/${max} from ${candidates} candidates, ${dateRange}`,
);
picked.forEach((e, i) =>
  console.log(`  ${String(i + 1).padStart(2)}. [${clusterOf(e)}] ${e.title.slice(0, 60)}`),
);
const floor = eventFloor(job.theme, platform);
if (picked.length < floor)
  console.warn(`⚠ UNDER FLOOR: ${picked.length} < ${floor} — surface this; never pad`);

if (process.argv.includes("--dry-run")) process.exit(picked.length < floor ? 1 : 0);
const coverTemplate = variety.cover_template;

const listPath = writePhaseAList(job, date, post);
console.log(`✓ ${listPath} (cover ${coverTemplate})`);
console.log(
  `  variety: pool ${variety.template_pool.join(" ")}` +
    (variety.title_style ? `; title ${variety.title_style}, body ${variety.body_style}` : "") +
    `; hook ${variety.hook_style}`,
);

const outDir = join("output", "social", date, platform, theme);
mkdirSync(outDir, { recursive: true });
const postPath = join(outDir, "post.json");
if (!existsSync(postPath)) {
  writeFileSync(
    postPath,
    JSON.stringify(
      {
        platform,
        theme,
        generated_at: new Date().toISOString(),
        date_range: dateRange,
        cover_template: coverTemplate,
        variety,
        _placeholder: true,
        events: events.map((e) => ({ source_url: e.source_url, title: e.title })),
      },
      null,
      2,
    ),
  );
  console.log(`✓ ${postPath} (placeholder)`);
}
if (picked.length < floor) process.exit(1);
