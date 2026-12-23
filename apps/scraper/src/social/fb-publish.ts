/**
 * What `social:fb-publish` does with a week's posts, decided here and carried
 * out by the script: `planArm` for `--arm`. It reads no file and no clock, so
 * its test covers what goes up unattended.
 */
import { fridayOfWeek, postByError, type FbGroup } from "./fb-groups.js";
import { postedOn, type FbFinding, type ReadyPost } from "./fb-lint.js";
import {
  lastPostAt,
  publishAtAfterGap,
  repostGapError,
  type Armed,
  type PastWeek,
} from "./fb-schedule.js";

/** A post in a group the publisher cannot post in (`FbGroup.manual`), and why. */
export interface ByHand {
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
