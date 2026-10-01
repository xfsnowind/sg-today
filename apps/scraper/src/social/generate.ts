// =============================================================================
// DEPRECATED — do not use this CLI for shipping social posts.
//
// This script always falls through to the LAYOUTS module (one-size-fits-all
// templated chassis), which produces visibly "templated" carousels. The
// /sg-today-rednote, /sg-today-instagram, and /sg-today-weekly-batch skills
// are the supported path — since 2026-09-30 they orchestrate DIRECT DESIGN
// (the model writes each slide as HTML from one template thumbnail per event;
// `social:render-html` renders and gates it — see
// .agents/skills/sg-today/_shared/direct-design.md). The bespoke P×S SVG
// pipeline (.agents/skills/sg-today/legacy/_shared/single-image-templates.md)
// is kept as the -fixed skills.
//
// This file is kept ONLY for:
//   - legacy reference / git blame
//   - scraper-side smoke tests
//   - existing imports from apps/scraper/src/social/templates/* tests
//
// The `generate:social` package.json script has been removed. If you must run
// this directly (e.g. to repro a historical render), use:
//   pnpm exec tsx --env-file=../../.env src/social/generate.ts [args]
//
// See:
//   - .agents/skills/sg-today/sg-today-rednote/SKILL.md       — single theme, Chinese
//   - .agents/skills/sg-today/sg-today-instagram/SKILL.md     — single theme, English
//   - .agents/skills/sg-today/sg-today-weekly-batch/SKILL.md  — full week, 6×4 in one shot
//   - docs/deployment-and-ops.md §3 (social media post generator)
// =============================================================================

import { THEMES, BATCH_THEMES } from "./types.js";
import type { Platform, ThemeKey } from "./types.js";
import { queryEvents, toSelectedEvent } from "./query.js";
import { generateText } from "./text.js";
import { generateRednotePost } from "./templates/rednote.js";
import { generateInstagramPost } from "./templates/instagram.js";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { dirname } from "node:path";

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

function parseArgs(argv: string[]): {
  platform: Platform;
  themes: ThemeKey[];
  date: string;
  maxEvents: number;
} {
  const args = argv.slice(2);
  let platform: Platform = "rednote";
  let themes: ThemeKey[] = [];
  let isBatch = false;
  let date = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Singapore" });
  let maxEvents = 8;

  for (let i = 0; i < args.length; i++) {
    switch (args[i]) {
      case "--platform":
        platform = args[++i] as Platform;
        break;
      case "--theme":
        themes = [args[++i] as ThemeKey];
        break;
      case "--batch":
        isBatch = true;
        break;
      case "--date":
        date = args[++i];
        break;
      case "--max-events":
        maxEvents = parseInt(args[++i], 10);
        break;
    }
  }

  if (isBatch) themes = [...BATCH_THEMES];
  if (themes.length === 0) themes = ["weekend-guide"];

  if (!["rednote", "instagram"].includes(platform)) {
    console.error(`Invalid platform: ${platform}. Use "rednote" or "instagram".`);
    process.exit(1);
  }

  for (const t of themes) {
    if (!THEMES[t]) {
      console.error(`Invalid theme: ${t}. Valid: ${Object.keys(THEMES).join(", ")}`);
      process.exit(1);
    }
  }

  return { platform, themes, date, maxEvents };
}

async function generateSinglePost(
  platform: Platform,
  theme: ThemeKey,
  date: string,
  maxEvents: number,
): Promise<void> {
  const themeConfig = THEMES[theme];
  console.log(`\n--- Generating ${platform} / ${theme} ---`);

  // 1. Query events — Xiaohongshu picks events skewed toward Chinese visitors
  // (CJK titles, K-pop / world tours, Chinese-cultural keywords).
  const audience = platform === "rednote" ? "cn" : "general";
  console.log(
    `Querying events (${themeConfig.dateFilter} / ${themeConfig.categoryFilter}, audience: ${audience})...`,
  );
  // Pass `date` (the post directory / publish date) as releaseDate so the
  // date-window math uses post-date as baseline, not today. Fixes 2026-05-20
  // RN incident where a Tue-generated post shipped a Mon event.
  const { events, dateRange } = await queryEvents(themeConfig, maxEvents, audience, {
    releaseDate: date,
    platform,
  });

  if (events.length === 0) {
    console.warn(`No events found for theme "${theme}". Skipping.`);
    return;
  }

  const selected = events.map(toSelectedEvent);
  console.log(`Selected ${selected.length} events`);

  // 2. Generate text
  console.log("Generating text via Claude API...");
  const text = await generateText(platform, theme, dateRange, selected);
  console.log(`Title: "${text.title}" (hook: ${text.hook_style})`);

  // 3. Generate images + output
  const outputDir = join(__dirname, "..", "..", "output", "social", date, platform, theme);

  console.log("Generating images...");
  if (platform === "rednote") {
    await generateRednotePost(outputDir, selected, text, dateRange, theme);
  } else {
    await generateInstagramPost(outputDir, selected, text, dateRange, theme);
  }

  console.log(`Done! Output: ${outputDir}`);
}

async function main(): Promise<void> {
  console.warn(
    "\n⚠️  DEPRECATED: src/social/generate.ts (the LAYOUTS-template path).\n" +
      "   Use the /sg-today-rednote or /sg-today-instagram skill instead.\n" +
      "   The skill orchestrates the bespoke P×S SVG render pipeline.\n" +
      "   See .agents/skills/sg-today/sg-today-{rednote,instagram}/SKILL.md\n",
  );

  const { platform, themes, date, maxEvents } = parseArgs(process.argv);

  console.log(`Platform: ${platform}`);
  console.log(`Themes: ${themes.join(", ")}`);
  console.log(`Date: ${date}`);
  console.log(`Max events per post: ${maxEvents}`);

  for (const theme of themes) {
    await generateSinglePost(platform, theme, date, maxEvents);
  }

  console.log("\nAll posts generated successfully!");
}

main().catch((err) => {
  console.error("Fatal error:", err);
  process.exit(1);
});
