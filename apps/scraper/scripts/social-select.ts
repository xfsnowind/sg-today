// Select events for ONE post — the single-theme counterpart of social:phase-a.
//
//   pnpm social:select -- --date 2026-10-03 --platform rednote --theme weekend-guide
//   pnpm social:select -- --date 2026-10-03 --platform instagram --theme family --max 12
//   pnpm social:select -- ... --dry-run     # print the picks, write nothing
//
// Same selection as a Phase A job — queryEvents at 3x the target, then
// narrowCandidates (filters, activity collapse, cluster cap walk), then the two
// authoritative fact classes (price_fact, venue_zh) — for a date and theme the
// weekly cadence does not cover (weekend-guide, an ad-hoc re-run). Writes the
// same /tmp/{platform}-{theme}.json shape social:prep reads, plus a placeholder
// post.json so a later post's cross-post dedup sees these picks.
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { coverSignalsFor, rankCoverTemplates } from "../src/social/cover-signals.js";
import { VARIETY_WINDOW_DAYS, planVariety } from "../src/social/variety.js";
import { loadPostRecords } from "../src/social/variety-io.js";
import {
  narrowCandidates,
  clusterOf,
  dropStartedBeforeSlot,
  slotCutoff,
  availabilityOpts,
} from "../src/social/phase-a.js";
import { queryEvents } from "../src/social/query.js";
import { priceFact, localizeVenueZh, toSelectedEvent } from "../src/social/event-facts.js";
import { dateRangeOf } from "../src/social/theme-window.js";
import { liveMusicPool } from "../src/social/live-music-io.js";
import { availablePool } from "../src/social/availability-io.js";
import { THEMES, eventFloor, eventTarget, type ThemeKey } from "../src/social/types.js";

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

const date = arg("date");
const platform = arg("platform");
const theme = arg("theme");
if (
  !date ||
  !/^\d{4}-\d{2}-\d{2}$/.test(date) ||
  (platform !== "rednote" && platform !== "instagram") ||
  !theme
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
const themeKey = theme as ThemeKey;
const max = Number(arg("max") ?? eventTarget(themeKey, platform));
const audience = platform === "rednote" ? "cn" : "general";

const { events: candidates } = await queryEvents(THEMES[themeKey], max * 3, audience, {
  releaseDate: date,
  platform,
});
// live-music is the category narrowed to actual music; see src/social/live-music.ts.
const musicPool = theme === "live-music" ? await liveMusicPool(candidates) : candidates;
// Full / sold-out / taken-down events never reach a slide; see src/social/availability.ts.
// Family: NLB programmes whose audience lists no child tier are dropped.
const available = await availablePool(musicPool, console.log, availabilityOpts(theme, date));
// RedNote weekend-essentials goes out Sat 09:00; see slotCutoff in phase-a.ts.
const cutoff = slotCutoff(theme, platform, date);
const { kept: pool, dropped: early } =
  cutoff === null ? { kept: available, dropped: [] } : dropStartedBeforeSlot(available, cutoff);
for (const e of early)
  console.log(`  · starts before 10:00 (09:00 slot + 1h lead), dropped: ${e.title}`);
const picked = narrowCandidates(pool, max);
// The range of what the post shows, not of the 3x candidate pool.
const dateRange = dateRangeOf(picked);
console.log(
  `${platform}/${theme} pub ${date}: ${picked.length}/${max} from ${candidates.length} candidates, ${dateRange}`,
);
picked.forEach((e, i) =>
  console.log(`  ${String(i + 1).padStart(2)}. [${clusterOf(e)}] ${e.title.slice(0, 60)}`),
);
const floor = eventFloor(themeKey, platform);
if (picked.length < floor)
  console.warn(`⚠ UNDER FLOOR: ${picked.length} < ${floor} — surface this; never pad`);

const events = picked.map((e) => {
  const sel = toSelectedEvent(e);
  return {
    ...sel,
    description: e.description ?? "",
    source: e.source,
    source_url: e.source_url,
    price_fact: priceFact(sel),
    venue_zh: localizeVenueZh(sel.venue),
  };
});
if (process.argv.includes("--dry-run")) process.exit(picked.length < floor ? 1 : 0);
// Same cross-post rotation as Phase A (src/social/variety.ts).
const variety = planVariety({
  date,
  platform,
  theme,
  eventCount: picked.length,
  coverRanked: rankCoverTemplates(coverSignalsFor(picked, theme)),
  history: loadPostRecords(join("output", "social"), platform, date, VARIETY_WINDOW_DAYS),
});
const coverTemplate = variety.cover_template;

const tmpPath = `/tmp/${platform}-${theme}.json`;
writeFileSync(
  tmpPath,
  JSON.stringify(
    { events, dateRange, releaseDate: date, cover_template: coverTemplate, variety },
    null,
    2,
  ),
);
console.log(`✓ ${tmpPath} (cover ${coverTemplate})`);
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
