/**
 * Every earlier week folder under `output/social/fb-groups/`, as the repost
 * gap reads it: each post's group and `- Post on:` date, the week's
 * `_schedule.json` and its `_published.json`. Read by `social:fb-publish --
 * --arm` and, since 2026-12-15, by `social:fb-pool`, which until then read
 * only last week's `- Post on:` lines and so counted a missed post as posted.
 */
import { createHash } from "node:crypto";
import {
  appendFileSync,
  existsSync,
  readFileSync,
  readdirSync,
  renameSync,
  writeFileSync,
} from "node:fs";
import { basename, dirname, join } from "node:path";
import { fromISO } from "../lib/dates/sgt-time.js";
import { parseFbPost, postFiles, postedOn } from "./fb-lint.js";
import { stateOf, type Armed, type Outcome, type PastWeek } from "./fb-schedule.js";

/** A JSON file, or `fallback` when there is none. An error names the file: its week and name. */
export function readJson<T>(path: string, fallback: T): T {
  if (!existsSync(path)) return fallback;
  try {
    return JSON.parse(readFileSync(path, "utf8")) as T;
  } catch (e) {
    throw new Error(`${nameOf(path)}: ${(e as Error).message}`);
  }
}
const nameOf = (path: string) => join(basename(dirname(path)), basename(path));

/** A file's sha256, by which an armed post's text is known. */
export const shaOfFile = (path: string) =>
  createHash("sha256").update(readFileSync(path)).digest("hex");

/** Write a JSON file in one step: a killed run leaves the old text or the new one, never half. */
export function writeJson(path: string, value: unknown) {
  writeFileSync(`${path}.tmp`, JSON.stringify(value, null, 2) + "\n");
  renameSync(`${path}.tmp`, path);
}

/** A JSON file that holds values by key, `{}` when there is none. Anything else throws. */
export function readRecord<T>(path: string): Record<string, T> {
  const record = readJson<Record<string, T>>(path, {});
  if (!record || typeof record !== "object" || Array.isArray(record))
    throw new Error(`${nameOf(path)}: not an object`);
  return record;
}

/**
 * A week's `_published.json`, or `{}` when nothing is recorded. `--due` writes
 * these shapes, and now and then a person adds an entry (a post put up by hand
 * counts as `published`) or takes one out. An entry is passed on as it is,
 * never checked away: `--due` sends a due post that has none. For the same
 * reason a file that is no object of entries (`[]`) throws. Read as empty, it
 * would send the whole week again (#528).
 */
export const readOutcomes = (path: string) => readRecord<Outcome>(path);

const isArmed = (a: Partial<Armed> | null) =>
  typeof a?.file === "string" &&
  typeof a.sha === "string" &&
  typeof a.at === "string" &&
  fromISO(a.at).isValid;

/** A week's `_schedule.json`, or null when there is none. Edited by hand now and then, so it is checked. */
function readSchedule(path: string): Armed[] | null {
  if (!existsSync(path)) return null;
  const armed = readJson<Armed[]>(path, []);
  if (!Array.isArray(armed) || !armed.every(isArmed))
    throw new Error(`${nameOf(path)}: not a list of posts, each with a file, a time and a sha`);
  return armed;
}

/**
 * Every click on Post, in one file above the week folders, written just before
 * the click and never changed after. It is what keeps a post from going up
 * twice when its result is not in `_published.json`: the run was killed at the
 * click (#530), someone saved an old copy of the file over it, or the week
 * folder was copied. A line is `{time} {sha256 of the post} {week}/{file}`.
 */
export const CLICKS = ".fb-publish-clicks.txt";
const CLICK = /(\d{4}-\d{2}-\d{2}T[\d:.]+Z) ([0-9a-f]{64}) ([^/\n]+)\/(.+)/g;

/** One line of CLICKS. */
export interface Click {
  at: string;
  sha: string;
  week: string;
  file: string;
}

export function readClicks(root: string): Click[] {
  const path = join(root, CLICKS);
  if (!existsSync(path)) return [];
  return Array.from(readFileSync(path, "utf8").matchAll(CLICK), ([, at, sha, week, file]) => ({
    at,
    sha,
    week,
    file,
  }));
}

/** A week folder as the publisher left it. */
export interface WeekState {
  /** `_schedule.json`, or null for a week that was never armed. */
  armed: Armed[] | null;
  /** `_published.json`, plus `sending` for each post that was clicked and has no result there. */
  outcomes: Record<string, Outcome>;
  /** The clicks of every week. */
  clicks: Click[];
}

export function readWeekState(dir: string): WeekState {
  const armed = readSchedule(join(dir, "_schedule.json"));
  const outcomes = readOutcomes(join(dir, "_published.json"));
  const clicks = readClicks(dirname(dir));
  for (const { week, file, at } of clicks)
    if (week === basename(dir)) outcomes[file] ||= { status: "sending", at };
  return { armed, outcomes, clicks };
}

/**
 * Decide on the click on Post, and put it on record. Returns null, or why the
 * caller must not click. The composer takes minutes to fill, and the Mac may
 * sleep through that, so the week is read again here: the owner may have
 * recorded, disarmed, moved or edited the post (#527), a second run may have
 * sent it, or its catch-up may be over. The line starts with the newline, so it
 * stands alone after any last line.
 */
export function recordClick(dir: string, post: Armed, now: Date): string | null {
  const { file, at, sha } = post;
  const { armed, outcomes } = readWeekState(dir);
  if (outcomes[file]) return "it was sent, or got a result in _published.json, during this run";
  if (!armed?.some((a) => a.file === file && a.at === at && a.sha === sha))
    return "it was disarmed or armed anew during this run";
  if (shaOfFile(join(dir, file)) !== sha)
    return "its text was edited during this run. Re-arm the week";
  if (stateOf(post, undefined, now).kind !== "due") return "its catch-up ended during this run";
  const [root, week] = [dirname(dir), basename(dir)];
  const line = `\n${now.toISOString()} ${sha} ${week}/${file}`;
  appendFileSync(join(root, CLICKS), line, { flush: true });
  // When two runs got this far, both lines are there, and neither run clicks.
  const lines = readClicks(root).filter((c) => c.week === week && c.file === file);
  return lines.length === 1 ? null : "another run reached the click during this run";
}

/**
 * Put one post's outcome in the week's `_published.json`. The file is read
 * again here, not carried over from the start of the run: the owner may have
 * added an entry since (#527), and an outcome already there stays. Returns
 * whether `o` was written.
 */
export function recordOutcome(dir: string, file: string, o: Outcome): boolean {
  const path = join(dir, "_published.json");
  const outcomes = readOutcomes(path);
  if (outcomes[file]) return false;
  writeJson(path, { ...outcomes, [file]: o });
  return true;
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
      const { armed, outcomes } = readWeekState(dir);
      return {
        week: d.name,
        posts,
        schedule: armed ? { kind: "armed", armed } : { kind: "none" },
        outcomes,
      };
    });
}

/**
 * What `social:fb-publish -- --disarm <week dir>` does: empty the week's
 * `_schedule.json`, not delete it. A week with no schedule reads as posted by
 * hand, so every post it never sent counted toward its group's repost gap and
 * the group sat out the next week too (#108). A week with no schedule was
 * never armed and is left as it is: writing `[]` there would turn a
 * hand-posted week into an armed one and stop its posts counting. Returns
 * whether there was a schedule to empty.
 */
export function disarm(dir: string): boolean {
  const f = join(dir, "_schedule.json");
  if (!existsSync(f)) return false;
  writeJson(f, []);
  return true;
}

/**
 * What `social:fb-publish -- --arm` writes: the week's `_schedule.json`, and
 * a `_published.json` without the `skipped` results of the posts it arms. A
 * post `--due` skipped because its group had left FB_GROUPS (#109) goes up
 * again once the group is back and the week is re-armed. Every other result
 * stays, so a post never goes up twice. Returns the posts whose skip it
 * cleared.
 */
export function armSchedule(dir: string, armed: Armed[]): string[] {
  writeJson(join(dir, "_schedule.json"), armed);
  const pubFile = join(dir, "_published.json");
  const outcomes = readOutcomes(pubFile);
  const cleared = armed.map((a) => a.file).filter((f) => outcomes[f]?.status === "skipped");
  if (!cleared.length) return [];
  for (const f of cleared) delete outcomes[f];
  writeJson(pubFile, outcomes);
  return cleared;
}
