/**
 * What `social:fb-publish` does with a week's posts, decided here and carried
 * out by the script: `planArm` for `--arm`, `planDue` for `--due`. Neither
 * touches a file, the browser or the clock itself, so their test covers what
 * goes up unattended.
 */
import { basename } from "node:path";
import { fridayOfWeek, postByError, type FbGroup } from "./fb-groups.js";
import type { WeekState } from "./fb-history.js";
import { postedOn, type FbFinding, type FbPost, type ReadyPost } from "./fb-lint.js";
import {
  catchUpUntil,
  dueTarget,
  lastPostAt,
  publishAtAfterGap,
  repostGapError,
  stateOf,
  tooSoon,
  type Armed,
  type Outcome,
  type PastWeek,
} from "./fb-schedule.js";

/** A post in a group the publisher cannot post in (`FbGroup.manual`), and why. */
interface ByHand {
  file: string;
  why: string;
}

/** A refused week still names the posts to put up by hand that were met before the problem. */
export type ArmPlan =
  | { ok: true; armed: Armed[]; byHand: ByHand[] }
  | { ok: false; findings: FbFinding[]; byHand: ByHand[] };

/**
 * The schedule for a checked week (named by its Monday), in the order the
 * posts go up, or why it cannot be armed. The first post with no
 * `- Post on:` date, or one after its group's last day (`postByError`), ends
 * the plan. Posts inside their group's repost gap are all reported at once.
 */
export function planArm(
  posts: ReadyPost[],
  week: string,
  history: PastWeek[],
  shaOf: (file: string) => string,
): ArmPlan {
  const byHand: ByHand[] = [];
  const planned: Array<{ armed: Armed; group: FbGroup; last: string | undefined }> = [];
  for (const { file, md, group } of posts) {
    if (group.manual) {
      byHand.push({ file, why: group.manual });
      continue;
    }
    const day = postedOn(md, week);
    if (!day) {
      const message = "no '- Post on:' date";
      return { ok: false, findings: [{ rule: "no-post-on", message, file }], byHand };
    }
    const late = postByError(group, day, fridayOfWeek(week));
    if (late) return { ok: false, findings: [{ rule: "post-by", message: late, file }], byHand };
    const last = lastPostAt(history, group, week);
    // A post whose repost gap ends after its slot goes up just after the gap, same day.
    const at = publishAtAfterGap(group, day, last);
    planned.push({ armed: { file, at, sha: shaOf(file) }, group, last });
  }
  planned.sort((a, b) => a.armed.at.localeCompare(b.armed.at));
  const findings = planned.flatMap(({ armed, group, last }): FbFinding[] => {
    const message = repostGapError(group, armed.at, last);
    return message ? [{ rule: "repost-gap", message, file: armed.file }] : [];
  });
  if (findings.length) return { ok: false, findings, byHand };
  return { ok: true, armed: planned.map((p) => p.armed), byHand };
}

/** `Wed, 16 Dec, 10:06 am`: a time in the script's lines and notifications. */
export const sgt = (iso: string) =>
  new Date(iso).toLocaleString("en-SG", {
    timeZone: "Asia/Singapore",
    weekday: "short",
    day: "numeric",
    month: "short",
    hour: "numeric",
    minute: "2-digit",
  });

/** A week folder with a `_schedule.json`, as `--due` reads it. */
export interface ArmedWeek {
  /** Its path. The folder is named by the week's Monday. */
  dir: string;
  /** Its schedule and results. Throws when one of the files cannot be read. */
  read: () => WeekState;
  /** The post file's sha256 now, or null when the file is gone. */
  shaOf: (file: string) => string | null;
  postOf: (file: string) => FbPost;
}

/** One thing a `--due` run does about one armed post. */
type PostStep = { dir: string; armed: Armed } & (
  | { kind: "record-missed"; outcome: Extract<Outcome, { status: "missed" }> }
  /** The file changed after arming: nothing is recorded, so the post stays due. */
  | { kind: "skip-changed" }
  | { kind: "record-skipped"; outcome: Extract<Outcome, { status: "skipped" }> }
  /** The last post went up too recently: the run stops, and the post stays due. */
  | { kind: "wait-gap" }
  | { kind: "send" }
);

export type DueStep =
  | PostStep
  /**
   * Post was clicked and no result is on record, so the post may be up: the run
   * was killed at the click (#530), or the result was lost since. The post may
   * have left the schedule.
   */
  | {
      kind: "record-cut-off";
      dir: string;
      file: string;
      outcome: Extract<Outcome, { status: "failed" }>;
    }
  /** The week cannot be read, or its folder is not named by a Monday: nothing more of it goes up. */
  | { kind: "broken-week"; dir: string; error: unknown };

/**
 * The steps of one `--due` run, in order. At most one is `wait-gap` or `send`,
 * and it is the last: a run never sends two posts. A post whose group was
 * dropped after arming is recorded as skipped even when the last post was too
 * recent, since a skip sends nothing. So is a post that was already sent from
 * another folder: one of the two is a copy (#529).
 *
 * The steps come one at a time and each week is read when the run reaches it,
 * so what a run has decided is on record before it looks further. A week that
 * cannot be read is one `broken-week` step, and the run goes on to the next
 * (#528). A folder not named by a Monday is broken once a post in it is due: it
 * is most likely someone's copy, whose posts go up from the week itself (#529).
 */
export function* planDue(
  weeks: Iterable<ArmedWeek>,
  recent: Outcome[],
  now: Date,
): Generator<DueStep, void> {
  for (const week of weeks) {
    try {
      if (yield* planWeek(week, recent, now)) return;
    } catch (error) {
      yield { kind: "broken-week", dir: week.dir, error };
    }
  }
}

/** One week's steps. Returns whether they end the run. */
function* planWeek(
  { dir, read, shaOf, postOf }: ArmedWeek,
  recent: Outcome[],
  now: Date,
): Generator<DueStep, boolean> {
  const { armed: posts, outcomes, clicks } = read();
  for (const [file, o] of Object.entries(outcomes)) {
    if (o?.status !== "sending") continue;
    // One run at a time, so the run that clicked is gone.
    const error = `Post was clicked ${sgt(o.at)} and no result is on record: it MAY be up — check the group`;
    yield { kind: "record-cut-off", dir, file, outcome: { status: "failed", at: o.at, error } };
  }
  for (const armed of posts ?? []) {
    const state = stateOf(armed, outcomes[armed.file], now);
    if (state.kind === "expired") {
      const error = `not posted by ${sgt(catchUpUntil(armed.at))} (slot ${sgt(armed.at)}): the Mac was off or asleep`;
      const outcome = { status: "missed", at: now.toISOString(), error } as const;
      yield { kind: "record-missed", dir, armed, outcome };
      continue;
    }
    if (state.kind !== "due") continue;
    if (shaOf(armed.file) !== armed.sha) {
      yield { kind: "skip-changed", dir, armed };
      continue;
    }
    const to = dueTarget(postOf(armed.file), fridayOfWeek(basename(dir)), now);
    if ("skipped" in to) {
      yield { kind: "record-skipped", dir, armed, outcome: to.skipped };
      continue;
    }
    const twin = clicks.find((c) => c.sha === armed.sha);
    if (twin) {
      const error = `the same post was sent from ${twin.week}/${twin.file} (${sgt(twin.at)})`;
      const outcome = { status: "skipped", at: now.toISOString(), error } as const;
      yield { kind: "record-skipped", dir, armed, outcome };
      continue;
    }
    yield { kind: tooSoon(recent, now) ? "wait-gap" : "send", dir, armed };
    return true;
  }
  return false;
}
