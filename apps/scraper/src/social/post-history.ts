import { readFileSync, readdirSync, existsSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { addDays } from "../lib/dates/sgt-time.js";
import type { Platform } from "./types.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

/**
 * Build a dedup set of `source_url`s from the other posts of the same release
 * window (release date itself and the 6 calendar days before it).
 *
 * Why: the marketing cadence publishes 5 themes across Mon/Wed/Fri/Sat/Sun.
 * Without memory, week-preview (Mon) and family (Wed) and weekend-guide (Fri)
 * all rank against the same event pool and pick the same marquee shows. The
 * scoring penalty (-5 in `scoreEvent`) lets the next theme bypass already-
 * featured events unless the marquee is so strong it outscores even with the
 * penalty.
 *
 * The release-date directory itself is **included** in the window. This is
 * defence-in-depth: weekly-batch (since the publish-date-per-theme rewrite)
 * writes each theme to its OWN publish-date directory (Mon/Wed/Fri/Sat/Sun),
 * so cross-theme dedup is read from the 6 prior days, not the release day
 * itself. But if a future caller writes two themes under the same date —
 * e.g. a hotfix that re-renders one theme alongside an existing same-day
 * post — the same-day scan catches it. Cost: one extra readdir per call,
 * usually finding zero files.
 *
 * The post being selected is not another post: what an earlier run of the same
 * `theme` left in its folder does not count, or each rerun would take 5 points
 * from its own picks and choose others.
 *
 * Reads `apps/scraper/output/social/{YYYY-MM-DD}/{platform}/*\/post.json` for
 * every date in the window, harvesting events[].source_url. The function is
 * tolerant — missing files, malformed JSON, unreadable dirs all return empty
 * rather than throwing. We never want dedup-discovery to break a generator
 * run.
 *
 * Scope notes:
 * - Per-platform: rednote post.json doesn't suppress instagram and vice versa
 *   — the audiences don't see each other.
 * - 7-day window (today + 6 prior): chosen because the marketing cadence is
 *   weekly. ISO-week boundary would be more correct but adds DoW math; rolling
 *   7 is simpler and the failure mode (Sun post sees Mon-Sat of same calendar
 *   week) is the desired behaviour anyway.
 */
export function loadRecentSelectedUrls(
  releaseDate: string,
  platform: Platform,
  theme: string,
  outputBase?: string,
): Set<string> {
  const urls = new Set<string>();
  const base = outputBase ?? join(__dirname, "..", "..", "output", "social");
  if (!existsSync(base)) return urls;

  for (let offset = 0; offset <= 6; offset++) {
    const dateDir = addDays(releaseDate, -offset);
    const platformDir = join(base, dateDir, platform);
    if (!existsSync(platformDir)) continue;

    let folders: string[];
    try {
      folders = readdirSync(platformDir);
    } catch {
      continue;
    }
    for (const folder of folders) {
      if (offset === 0 && folder === theme) continue;
      const postPath = join(platformDir, folder, "post.json");
      if (!existsSync(postPath)) continue;
      try {
        const raw = readFileSync(postPath, "utf8");
        const post = JSON.parse(raw) as { events?: Array<{ source_url?: string }> };
        for (const ev of post.events ?? []) {
          if (ev.source_url) urls.add(ev.source_url);
        }
      } catch {
        // Malformed post.json — skip, don't fail the generator.
      }
    }
  }
  return urls;
}

/**
 * `source_url`s from the SAME theme's previous post, 7-13 days back.
 *
 * The cadence is weekly, so a theme's previous post is exactly 7 days before
 * its next one — one day past `loadRecentSelectedUrls`' window. That never
 * mattered for themes whose events sit inside a 7-day window (last week's
 * picks are already over), but live-music admits shows months ahead, and the
 * 2026-10-08 posts repeated 8 of 17 picks from 2026-10-01. Up to 13 days back
 * so a slipped cadence still finds it. Same tolerance as loadRecentSelectedUrls.
 */
export function loadPreviousThemeUrls(
  releaseDate: string,
  platform: Platform,
  theme: string,
  outputBase?: string,
): Set<string> {
  const urls = new Set<string>();
  const base = outputBase ?? join(__dirname, "..", "..", "output", "social");
  for (let offset = 7; offset <= 13; offset++) {
    const dateDir = addDays(releaseDate, -offset);
    const postPath = join(base, dateDir, platform, theme, "post.json");
    if (!existsSync(postPath)) continue;
    try {
      const post = JSON.parse(readFileSync(postPath, "utf8")) as {
        events?: Array<{ source_url?: string }>;
      };
      for (const ev of post.events ?? []) {
        if (ev.source_url) urls.add(ev.source_url);
      }
    } catch {
      // Malformed post.json — skip, don't fail the generator.
    }
  }
  return urls;
}
