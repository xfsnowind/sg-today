/**
 * Every earlier week folder under `output/social/fb-groups/`, as the repost
 * gap reads it: each post's group and `- Post on:` date, the week's
 * `_schedule.json` and its `_published.json`. Read by `social:fb-publish --
 * --arm` and, since 2026-12-15, by `social:fb-pool`, which until then read
 * only last week's `- Post on:` lines and so counted a missed post as posted.
 */
import { existsSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { basename, join } from "node:path";
import { parseFbPost, postFiles, postedOn } from "./fb-lint.js";
import type { Armed, PastWeek, Result } from "./fb-schedule.js";

function readJson<T>(path: string, fallback: T): T {
  return existsSync(path) ? (JSON.parse(readFileSync(path, "utf8")) as T) : fallback;
}

export function pastWeeks(root: string): PastWeek[] {
  return readdirSync(root, { withFileTypes: true })
    .filter((d) => d.isDirectory() && /^\d{4}-\d{2}-\d{2}$/.test(d.name))
    .map((d) => {
      const dir = join(root, d.name);
      const posts: PastWeek["posts"] = [];
      for (const f of postFiles(dir)) {
        const md = readFileSync(f, "utf8");
        const group = parseFbPost(md).group;
        if (group)
          posts.push({ file: basename(f), slug: group.slug, postOn: postedOn(md, d.name) });
      }
      return {
        week: d.name,
        posts,
        armed: readJson<Armed[]>(join(dir, "_schedule.json"), []),
        results: readJson<Record<string, Result>>(join(dir, "_published.json"), {}),
      };
    });
}

/** What `social:fb-publish -- --disarm <week dir>` does. */
export function disarm(dir: string): void {
  rmSync(join(dir, "_schedule.json"), { force: true });
}
