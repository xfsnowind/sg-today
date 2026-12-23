import type { Platform } from "./types.js";

/**
 * `output/social/{YYYY-MM-DD}/{platform}/{theme}` — the layout every social
 * script and the publish skill walk. The date segment is the PUBLISH date, and
 * the future-events guard measures against it, so it is parsed strictly.
 */
export interface PostDir {
  date: string;
  platform: Platform;
  theme: string;
}

export function parsePostDir(dir: string): PostDir {
  const parts = dir.replace(/\/+$/, "").split("/");
  const [date, platform, theme] = parts.slice(-3);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date ?? "")) {
    throw new Error(`parsePostDir: "${date}" in ${dir} is not a YYYY-MM-DD publish date`);
  }
  if (platform !== "rednote" && platform !== "instagram") {
    throw new Error(
      `parsePostDir: "${platform}" in ${dir} — only rednote or instagram posts are rendered`,
    );
  }
  if (!theme) throw new Error(`parsePostDir: no theme segment in ${dir}`);
  return { date, platform, theme };
}

/** The pre-selected event list of one post: Phase A and social:select write it, social:prep reads it. */
export function phaseAListPath(platform: Platform, theme: string): string {
  return `/tmp/${platform}-${theme}.json`;
}
