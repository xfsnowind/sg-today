// CLI: assemble a 9:16 Reel MP4 from an already-generated social post.
//
//   pnpm --filter @sg-today/scraper social:reel -- \
//     --date 2026-07-12 --platform instagram --theme next-week
//
// Optional: --max-events N, --per-frame S, --transition S, --fps N, --silent.
// Composes reel-{date}.mp4 from output/social/{date}/{platform}/{theme}/: prefers the
// skill-rendered reel/ set of 1080×1920 slides (used verbatim); falls back to
// padding the finished 4:5 carousel slides (cover.jpg / event-*.jpg). For
// instagram/facebook it mixes in a royalty-free audio bed
// (src/social/reel-audio.ts); --silent skips the bed, and rednote stays silent.

import { existsSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { dirname } from "node:path";
import { generateReel, type ReelOptions } from "../src/social/reel.js";

const __dirname = dirname(fileURLToPath(import.meta.url));
const SOCIAL_ROOT = resolve(__dirname, "../output/social");

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

async function main(): Promise<void> {
  const date = arg("date");
  const platform = arg("platform");
  const theme = arg("theme");

  if (!date || !platform || !theme) {
    console.error(
      "Usage: social:reel -- --date YYYY-MM-DD --platform <instagram|rednote|facebook> --theme <theme>\n" +
        "       [--max-events N] [--per-frame S] [--transition S] [--fps N] [--silent]",
    );
    process.exit(1);
  }

  const dir = join(SOCIAL_ROOT, date, platform, theme);
  // Frames come from a skill-rendered reel/ set (preferred), or — as a
  // fallback — the finished carousel slides (cover.jpg / event-*.jpg).
  if (
    !existsSync(join(dir, "reel")) &&
    !existsSync(join(dir, "cover.jpg")) &&
    !existsSync(join(dir, "event-1.jpg"))
  ) {
    console.error(
      `No source found at ${dir} — render reel/ slides (1080×1920) or generate the carousel post first.`,
    );
    process.exit(1);
  }

  // Date-stamped output (reel-{date}.mp4) so a downloaded reel stays
  // identifiable outside its folder at manual in-app upload.
  // theme + platform drive audio-bed selection; see src/social/reel-audio.ts.
  const opts: ReelOptions = { date, theme, platform };
  if (process.argv.includes("--silent")) opts.silent = true;
  const maxEvents = arg("max-events");
  const perFrame = arg("per-frame");
  const transition = arg("transition");
  const fps = arg("fps");
  if (maxEvents) opts.maxEvents = Number(maxEvents);
  if (perFrame) opts.perFrameSec = Number(perFrame);
  if (transition) opts.transitionSec = Number(transition);
  if (fps) opts.fps = Number(fps);

  console.log(`🎬 Rendering reel for ${platform}/${theme} (${date})…`);
  const { path: out, audio } = await generateReel(dir, opts);
  console.log(`✅ ${out}`);

  // Exit non-zero when audio was EXPECTED and is missing, so a batch stops here
  // instead of shipping a silent reel that scrolled past in the log. Expected
  // silence (rednote, --silent, no theme) still exits 0.
  if (!audio.attached && !audio.expected) {
    console.error(
      `\n❌ Audio bed missing on a reel that should have one.\n   ${audio.reason}\n` +
        `   Re-run once fixed, or pass --silent to ship deliberately silent.`,
    );
    process.exit(1);
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
