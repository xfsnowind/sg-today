/**
 * `social:fb-publish`: what each mode prints, what it writes, and the order in
 * which one `--due` run settles the armed posts. The clock rules behind it
 * (`publishAt`, `catchUpUntil`, `repostGapError`) have their own tests in
 * tests/social/. fb-week-run.ts says how a run is kept away from the
 * real Chrome, network and week folders.
 */
import { existsSync, mkdirSync } from "node:fs";
import { afterEach, describe, expect, it } from "vitest";
import { FB_GROUPS, groupLink } from "../../src/social/fb-groups.js";
import {
  expectContained,
  notices,
  of,
  proxyCalls,
  removeRuns,
  runWeeks,
  sha,
  WEB_ACCESS,
  type Run,
  type RunOptions,
  type Scenario,
  type WeekFiles,
} from "./fb-week-run.js";

afterEach(removeRuns);

// Wed 16 Dec 2026, 11:00 SGT. The week folder is named by its Monday.
const NOW = "2026-12-16T03:00:00.000Z";
const WEEK = "2026-12-14";
const FRIDAY = "2026-12-18";
const NEXT_WEEK = "2026-12-21";
const DUE = "2026-12-16T02:50:00.000Z";
const LATER = "2026-12-17T09:00:00.000Z";
// Last Wednesday's slot: its catch-up ended Sat 12 Dec, 12pm.
const LONG_GONE = "2026-12-09T01:00:00.000Z";

const GROUPS = {
  1: "https://www.facebook.com/groups/ExpatSingaporeEvents/",
  5: "https://www.facebook.com/groups/kiddygreat/",
  7: "https://www.facebook.com/groups/355636928205111/",
  13: "https://www.facebook.com/groups/singaporevents/",
  14: "https://www.facebook.com/groups/allaboutsingaporeArtsAndCulture/",
} as const;
type N = keyof typeof GROUPS;
const DROPPED = {
  url: "https://www.facebook.com/groups/327614342839/",
  reason:
    "dropped-group: Singapore Party & Nightlife Guide (dropped 2026-12-10: its admins declined both " +
    "posts the Page made (3 and 10 Dec), with no feedback; the publisher had recorded them as pending approval)",
};

const BODY = (n: N) =>
  `THIS WEEKEND IN SINGAPORE (#${n})\n\nSat: Gardens light trail, free\nSun: Jazz by the bay\n\nhttps://sgtoday.sg/weekend?utm_source=facebook`;
const fileOf = (n: N) => `${n}-group-${n}.md`;
const md = (n: N) =>
  [
    `# Post ${n}`,
    `- Group: ${GROUPS[n]}`,
    "- Post on: Wed 16 Dec",
    `- Image: \`card-${n}.png\``,
    `- Photos: \`photo-${n}a.jpg\` \`photo-${n}b.jpg\``,
    "---",
    BODY(n),
    "",
  ].join("\n");

/** Where a run puts each click on Post on record, at the root of the week folders. */
const CLICKS = ".fb-publish-clicks.txt";

type Published = Record<string, { status: string; at: string; error?: string }>;

/**
 * Arm `posts` (each `[group, slot]`, in schedule order) in one week and run
 * `--due` once. `edited` posts change after arming.
 */
function runDue(
  posts: Array<[N, string]>,
  scenario: Scenario,
  edited: N[] = [],
  webAccess?: RunOptions["webAccess"],
): Run {
  const files: WeekFiles = {
    "_schedule.json": posts.map(([n, at]) => ({ file: fileOf(n), at, sha: sha(md(n)) })),
  };
  for (const [n] of posts)
    files[fileOf(n)] = edited.includes(n) ? md(n).replace("Jazz", "Blues") : md(n);
  return runWeeks(
    "social-fb-publish.ts",
    ["--due"],
    { [WEEK]: files },
    {
      now: NOW,
      scenario,
      webAccess,
    },
  );
}
const published = (r: Run, week = WEEK) => r.json<Published>(week, "_published.json");

describe("social:fb-publish --due", () => {
  it("sends the one due post, records it as published, and leaves the rest for later runs", () => {
    const r = runDue(
      [
        [7, LONG_GONE],
        [5, DUE],
        [1, DUE],
        [13, DUE],
      ],
      "post",
      [5],
    );

    expect(r.status).toBe(0);
    expectContained(r);
    expect(published(r)).toEqual({
      [fileOf(7)]: {
        status: "missed",
        at: NOW,
        error: expect.stringMatching(/^not posted by .*: the Mac was off or asleep$/),
      },
      [fileOf(1)]: { status: "published", at: NOW },
    });
    // One tab, for #1 only: the edited #5 is skipped, and #13 waits for a later run.
    expect(proxyCalls(r, "/new").map((e) => e.body)).toEqual([GROUPS[1]]);
    expect(of(r, "pasted").map((e) => e.text)).toEqual([BODY(1)]);
    expect(proxyCalls(r, "/setFiles").map((e) => JSON.parse(String(e.body)).files)).toEqual([
      ["card-1.png", "photo-1a.jpg", "photo-1b.jpg"].map((f) => r.path(WEEK, f)),
    ]);
    expect(proxyCalls(r, "/clickAt").map((e) => e.body)).toEqual(["[data-sgt=post]"]);
    expect(proxyCalls(r, "/close")).toHaveLength(1);
    expect(notices(r)).toEqual([
      expect.stringContaining('with title "FB post missed"'),
      expect.stringContaining('with title "FB post not sent"'),
      expect.stringContaining(
        '"All About Singapore - Events: published" with title "FB post sent"',
      ),
    ]);
  });

  it("records a post the group holds for admin approval as pending-approval", () => {
    const r = runDue([[1, DUE]], "pending");

    expect(r.status).toBe(0);
    expectContained(r);
    expect(published(r)).toEqual({ [fileOf(1)]: { status: "pending-approval", at: NOW } });
  });

  it("records a composer that stays open after Post as failed, and warns that it may be up", () => {
    const r = runDue([[1, DUE]], "stuck");

    expect(r.status).toBe(0);
    expectContained(r);
    expect(published(r)).toEqual({
      [fileOf(1)]: {
        status: "failed",
        at: NOW,
        error:
          "the composer is still open after Post (Post was clicked: it MAY be up — check the group)",
      },
    });
    // The mouse click did not register, so Post is clicked once more in JS.
    expect(proxyCalls(r, "/clickAt").map((e) => e.body)).toEqual(["[data-sgt=post]"]);
    expect(proxyCalls(r, "/click").map((e) => e.body)).toEqual(["[data-sgt=post]"]);
    expect(proxyCalls(r, "/screenshot").map((e) => String(e.path))).toEqual([
      `/screenshot?target=T1&file=${encodeURIComponent(r.path(WEEK, "_failed-1.png"))}`,
    ]);
    expect(notices(r)).toEqual([expect.stringContaining('with title "FB post FAILED"')]);
  });

  it("records nothing when no tab opens, so the post stays due, and says why", () => {
    const r = runDue([[1, DUE]], "no-tab");

    expect(r.status).toBe(0);
    expectContained(r);
    expect(published(r)).toBeNull();
    expect(r.alerts).toEqual({ [`${WEEK}/${fileOf(1)}`]: NOW });
    expect(proxyCalls(r, "/clickAt")).toEqual([]);
    expect(notices(r)).toEqual([
      expect.stringMatching(/could not open a Chrome tab .*with title "FB post held"/),
    ]);
  });

  it("holds the post when Chrome cannot be reached: nothing recorded, no tab opened, and says so", () => {
    const r = runDue([[1, DUE]], "no-browser");

    expect(r.status).toBe(0);
    expectContained(r);
    // Starting the proxy was tried once, and failed.
    expect(of(r, "check-deps")).toHaveLength(1);
    expect(proxyCalls(r, "/new")).toEqual([]);
    expect(published(r)).toBeNull();
    expect(r.alerts).toEqual({ [`${WEEK}/${fileOf(1)}`]: NOW });
    expect(r.lines[0]).toMatch(/hold 1-group-1\.md: browser not reachable \(Command failed: /);
    expect(notices(r)).toEqual([
      expect.stringMatching(/browser not reachable .*with title "FB post held"/),
    ]);
  });

  it("starts the proxy with the newest installed web-access", () => {
    const versions = { "2.5.4": true, "2.6.0": true, "2.10.0": true, "2.11.0": false };
    const r = runDue([[1, DUE]], "no-browser", [], versions);

    expectContained(r);
    expect(of(r, "check-deps")).toEqual([
      expect.objectContaining({ script: `${WEB_ACCESS}/2.10.0/scripts/check-deps.mjs` }),
    ]);
  });

  it.each([
    [{ "2.6.0": true, "2.6.0-beta.1": true }, "2.6.0"],
    // The plugin cache also names a folder by its commit.
    [{ "1.0.1": true, d182ca456ca0: true }, "1.0.1"],
    [{ "1.0.1": false, d182ca456ca0: true }, "d182ca456ca0"],
  ])("takes a released version before any other folder: %o", (versions, taken) => {
    const r = runDue([[1, DUE]], "no-browser", [], versions);

    expectContained(r);
    expect(of(r, "check-deps")).toEqual([
      expect.objectContaining({ script: `${WEB_ACCESS}/${taken}/scripts/check-deps.mjs` }),
    ]);
  });

  it("holds the post and names the plugin when web-access is not installed", () => {
    const r = runDue([[1, DUE]], "no-browser", [], {});

    expect(r.status).toBe(0);
    expectContained(r);
    expect(of(r, "check-deps")).toEqual([]);
    expect(published(r)).toBeNull();
    expect(r.lines[0]).toMatch(
      /hold 1-group-1\.md: browser not reachable \(web-access is not installed in /,
    );
  });
});

/** One armed week folder: its posts, each `[file, text, slot]`, and its results. */
function armedWeek(posts: Array<[string, string, string]>, results?: Published): WeekFiles {
  return {
    ...Object.fromEntries(posts.map(([file, text]) => [file, text])),
    "_schedule.json": posts.map(([file, text, at]) => ({ file, at, sha: sha(text) })),
    ...(results && { "_published.json": results }),
  };
}

// The order one run settles posts in: until #166 it lived in the script only.
describe("social:fb-publish --due over several weeks", () => {
  const due = (weeks: Record<string, WeekFiles>) =>
    runWeeks("social-fb-publish.ts", ["--due"], weeks, { now: NOW });
  const droppedPost = md(1).replace(GROUPS[1], DROPPED.url);
  const at = (minutesAgo: number) => new Date(Date.parse(NOW) - minutesAgo * 60_000).toISOString();

  it("records a dropped group's post as skipped even right after a post, then waits for the gap", () => {
    const sent = { [fileOf(5)]: { status: "published", at: at(5) } };
    const r = due({
      [WEEK]: armedWeek(
        [
          [fileOf(5), md(5), DUE],
          ["17-nightlife.md", droppedPost, DUE],
          [fileOf(1), md(1), DUE],
          [fileOf(7), md(7), LONG_GONE],
        ],
        sent,
      ),
    });

    expect(r.status).toBe(0);
    expectContained(r);
    // #7's miss sits behind the post that waits, so it is not recorded yet.
    expect(published(r)).toEqual({
      ...sent,
      "17-nightlife.md": { status: "skipped", at: NOW, error: DROPPED.reason },
    });
    expect(proxyCalls(r, "/new")).toEqual([]);
    expect(notices(r)).toEqual([expect.stringContaining('with title "FB post skipped"')]);
    expect(r.lines.map((l) => l.replace(/^\[fb-publish \S+\] /, ""))).toEqual([
      `skipped 17-nightlife.md: ${DROPPED.reason}`,
      `hold ${fileOf(1)}: less than 15 min since the last post`,
      "",
    ]);
  });

  it("sends the first week's due post and leaves the next week's miss to a later run", () => {
    const weeks = {
      [WEEK]: armedWeek([[fileOf(1), md(1), DUE]]),
      [NEXT_WEEK]: armedWeek([[fileOf(7), md(7), LONG_GONE]]),
    };
    const r = due(weeks);

    expect(published(r)).toEqual({ [fileOf(1)]: { status: "published", at: NOW } });
    expect(published(r, NEXT_WEEK)).toBeNull();
    expect(proxyCalls(r, "/new")).toHaveLength(1);
  });

  // `--arm` refuses both posts, so only a schedule edited by hand holds one.
  // The post must not stand in the way of the ones after it.
  it.each([
    ["no text", md(1).slice(0, md(1).indexOf("---")), "the post has no text"],
    ["no card", md(1).replace(/^- Image:.*\n/m, ""), "the post has no card"],
  ])(
    "records a due post with %s as failed, and sends the next one after the gap",
    (_, text, error) => {
      const week = armedWeek([
        [fileOf(1), text, DUE],
        [fileOf(5), md(5), DUE],
      ]);
      const first = due({ [WEEK]: week });

      const failed = { [fileOf(1)]: { status: "failed", at: NOW, error } };
      expect(first.status).toBe(0);
      expectContained(first);
      expect(published(first)).toEqual(failed);
      expect(proxyCalls(first, "/new")).toEqual([]);
      expect(first.lines[0]).toContain(`failed ${fileOf(1)} — ${error}`);
      expect(notices(first)).toEqual([
        expect.stringContaining(`"${fileOf(1)}: failed — ${error}" with title "FB post FAILED"`),
      ]);

      const next = at(-15);
      const second = runWeeks(
        "social-fb-publish.ts",
        ["--due"],
        { [WEEK]: { ...week, "_published.json": published(first) } },
        { now: next },
      );
      expect(second.status).toBe(0);
      expect(published(second)).toEqual({
        ...failed,
        [fileOf(5)]: { status: "published", at: next },
      });
      expect(of(second, "pasted").map((e) => e.text)).toEqual([BODY(5)]);
    },
  );

  // A week folder is edited by hand now and then. What it breaks must not
  // hold a post of a week that comes before it.
  it("still settles the posts ahead of a week whose schedule cannot be read", () => {
    const broken = { "_schedule.json": "[{ not json" };
    const sent = due({ [WEEK]: armedWeek([[fileOf(1), md(1), DUE]]), [NEXT_WEEK]: broken });
    expect(sent.status).toBe(0);
    expect(published(sent)).toEqual({ [fileOf(1)]: { status: "published", at: NOW } });

    // Reached this time: the run says so instead of crashing (#528).
    const missed = due({ [WEEK]: armedWeek([[fileOf(7), md(7), LONG_GONE]]), [NEXT_WEEK]: broken });
    expect(missed.status).toBe(0);
    expect(published(missed)).toEqual({
      [fileOf(7)]: expect.objectContaining({ status: "missed" }),
    });
    expect(notices(missed)).toEqual([
      expect.stringContaining('with title "FB post missed"'),
      expect.stringMatching(/2026-12-21\/_schedule\.json.*with title "FB week broken"/),
    ]);
  });
});

// The owner edits the week folders by hand (#527, #528, #529), and the Mac can
// go down at any moment (#530). A post must never go up twice, and nobody
// watches the runs.
describe("social:fb-publish --due when a week is edited, broken or cut off", () => {
  const EARLIER = "2026-12-07";
  const due = (weeks: Record<string, WeekFiles>, o: Partial<RunOptions> = {}) =>
    runWeeks("social-fb-publish.ts", ["--due"], weeks, { now: NOW, ...o });
  const later = (minutes: number) => new Date(Date.parse(NOW) + minutes * 60_000).toISOString();
  const pasted = (r: Run) => of(r, "pasted").map((e) => e.text);
  const byHand = { status: "published", at: "2026-12-16T02:59:00.000Z", note: "posted by hand" };
  const two = armedWeek([
    [fileOf(1), md(1), DUE],
    [fileOf(5), md(5), DUE],
  ]);
  const saved = (content: unknown, route: string) => ({
    during: { route, week: WEEK, file: "_published.json", content },
  });

  it("keeps a result the owner adds while the run posts, and does not send that post again", () => {
    const first = due({ [WEEK]: two }, saved({ [fileOf(5)]: byHand }, "/new"));

    expect(first.status).toBe(0);
    expectContained(first);
    expect(published(first)).toEqual({
      [fileOf(5)]: byHand,
      [fileOf(1)]: { status: "published", at: NOW },
    });
    const second = due({}, { now: later(20), after: first });
    expect(second.status).toBe(0);
    expect(proxyCalls(second, "/new")).toEqual([]);
  });

  it("does not click Post when the owner records that very post while the run fills the composer", () => {
    const r = due({ [WEEK]: two }, saved({ [fileOf(1)]: byHand }, "/setFiles"));

    expect(r.status).toBe(0);
    expectContained(r);
    expect(proxyCalls(r, "/clickAt")).toEqual([]);
    // The draft is closed, not left in the tab.
    expect(proxyCalls(r, "/click").map((e) => e.body)).toEqual([
      '[aria-label="Close composer dialog"]',
    ]);
    expect(published(r)).toEqual({ [fileOf(1)]: byHand });
    expect(notices(r)).toEqual([expect.stringContaining('with title "FB post not sent"')]);
  });

  // The composer takes a minute or two to fill, and the Mac can sleep in the middle of it.
  const other = md(1).replace("Jazz", "Blues");
  const schedule = (text: string, at: string) => [{ file: fileOf(1), at, sha: sha(text) }];
  const MONDAY = "2026-12-21T02:00:00.000Z";
  it.each([
    {
      what: "the week is disarmed",
      during: { week: WEEK, file: "_schedule.json", content: [] },
      next: later(20),
      sent: [],
      result: null,
    },
    {
      what: "it is armed again with another text",
      during: { week: WEEK, file: "_schedule.json", content: schedule(other, DUE) },
      files: { [fileOf(1)]: other },
      next: later(20),
      sent: [BODY(1).replace("Jazz", "Blues")],
      result: { status: "published", at: later(20) },
    },
    {
      what: "it is moved to a later slot",
      during: { week: WEEK, file: "_schedule.json", content: schedule(md(1), LATER) },
      next: LATER,
      sent: [BODY(1)],
      result: { status: "published", at: LATER },
    },
    {
      what: "its text is edited",
      during: { week: WEEK, file: fileOf(1), content: other },
      next: later(20),
      sent: [],
      result: null,
    },
    {
      what: "the Mac sleeps until its catch-up is over",
      during: { now: MONDAY },
      next: MONDAY,
      sent: [],
      result: expect.objectContaining({ status: "missed" }),
    },
  ])(
    "does not click Post when $what before the click, and the next run takes the post as it stands",
    ({ during, files = {}, next, sent, result }) => {
      const week = armedWeek([[fileOf(1), md(1), DUE]]);
      const first = due({ [WEEK]: week }, { during: { route: "/setFiles", ...during } });
      expect(first.status).toBe(0);
      expectContained(first);
      expect(pasted(first)).toEqual([BODY(1)]);
      expect(proxyCalls(first, "/clickAt")).toEqual([]);
      expect(existsSync(first.path("", CLICKS))).toBe(false);
      expect(published(first)).toBeNull();
      expect(first.lines.at(-2)).toMatch(/skip 1-group-1\.md: .*during this run/);
      expect(notices(first)).toEqual([expect.stringContaining('with title "FB post not sent"')]);

      const second = due({ [WEEK]: files }, { now: next, after: first });
      expect(second.status).toBe(0);
      expect(pasted(second)).toEqual(sent);
      expect(published(second)).toEqual(result && { [fileOf(1)]: result });
    },
  );

  // 10:55 in Singapore, written down as 10:55Z. Until 2026-12-23 it held every post for 8 hours.
  it("goes on posting when a result added by hand lies in the future, and says so once", () => {
    const week = {
      ...two,
      "_published.json": { [fileOf(5)]: { ...byHand, at: "2026-12-16T10:55:00Z" } },
    };
    const first = due({ [WEEK]: week, [NEXT_WEEK]: armedWeek([[fileOf(7), md(7), DUE]]) });
    expect(first.status).toBe(0);
    expectContained(first);
    expect(pasted(first)).toEqual([BODY(1)]);
    expect(notices(first)).toEqual([
      expect.stringMatching(/2026-12-14\/5-group-5\.md.*UTC.*with title "FB result in the future"/),
      expect.stringContaining('with title "FB post sent"'),
    ]);

    const second = due({}, { now: later(80), after: first });
    expect(pasted(second)).toEqual([BODY(7)]);
    expect(notices(second)).toEqual([expect.stringContaining('with title "FB post sent"')]);
  });

  it("says once an hour that a post changed after arming, not on every run", () => {
    const week = { ...armedWeek([[fileOf(1), md(1), DUE]]), [fileOf(1)]: other };
    const first = due({ [WEEK]: week });
    const notSent = [expect.stringMatching(/Re-arm the week.*with title "FB post not sent"/)];
    expect(notices(first)).toEqual(notSent);
    const again = (minutes: number) => due({}, { now: later(minutes), after: first });
    const second = again(50);
    expect(notices(second)).toEqual([]);
    expect(second.lines[0]).toContain(`skip ${fileOf(1)}: `);
    expect(notices(again(60))).toEqual(notSent);
  });

  it("holds the post, unclicked, when its results file breaks before the click", () => {
    const r = due({ [WEEK]: two }, saved("{ half", "/setFiles"));

    expect(r.status).toBe(0);
    expectContained(r);
    expect(proxyCalls(r, "/clickAt")).toEqual([]);
    expect(notices(r)).toEqual([
      expect.stringMatching(/2026-12-14\/_published\.json.*with title "FB post held"/),
    ]);
  });

  it("still says that a post went up when its results file breaks after the click", () => {
    const first = due({ [WEEK]: two }, saved("{ half", "/clickAt"));

    expect(first.status).toBe(0);
    expect(notices(first)).toEqual([
      expect.stringMatching(/2026-12-14\/_published\.json.*with title "FB result not saved"/),
      expect.stringContaining('published" with title "FB post sent"'),
    ]);
    const second = due({}, { now: later(20), after: first });
    expect(pasted(second)).toEqual([]);
    // Repaired without the result that was never saved: #1 is not sent again.
    const third = due({ [WEEK]: { "_published.json": {} } }, { now: later(40), after: second });
    expect(pasted(third)).toEqual([BODY(5)]);
  });

  it.each([
    ["half-written", '{ "5-group-5.md": { "status": "publ'],
    ["empty", ""],
    ["a list, which holds no result by file name", "[]"],
  ])(
    "sends nothing of a week whose results file is %s, says so, and posts the other weeks",
    (_, text) => {
      const broken = { ...armedWeek([[fileOf(5), md(5), DUE]]), "_published.json": text };
      const first = due({ [EARLIER]: broken, [WEEK]: armedWeek([[fileOf(1), md(1), DUE]]) });

      expect(first.status).toBe(0);
      expectContained(first);
      expect(pasted(first)).toEqual([BODY(1)]);
      expect(published(first)).toEqual({ [fileOf(1)]: { status: "published", at: NOW } });
      expect(first.lines[0]).toMatch(/broken week 2026-12-07: .*2026-12-07\/_published\.json/);
      expect(notices(first)).toEqual([
        expect.stringMatching(/2026-12-07\/_published\.json.*with title "FB week broken"/),
        expect.stringContaining('with title "FB post sent"'),
      ]);

      // Still broken: every run logs it, and it notifies once an hour.
      const second = due({}, { now: later(50), after: first });
      expect(second.lines[0]).toContain("broken week 2026-12-07: ");
      expect(notices(second)).toEqual([]);
      const third = due({}, { now: later(60), after: second });
      expect(notices(third)).toHaveLength(1);
      expect(of(third, "pasted")).toEqual([]);
    },
  );

  it("posts a week whose neighbour has an empty entry in its results", () => {
    const week = armedWeek([[fileOf(5), md(5), LATER]]);
    week["_published.json"] = { "7-group-7.md": null };
    const r = due({ [EARLIER]: week, [WEEK]: armedWeek([[fileOf(1), md(1), DUE]]) });

    expect(r.status).toBe(0);
    expect(pasted(r)).toEqual([BODY(1)]);
  });

  it("never posts from a copy of a week folder, says so, and posts the week itself once", () => {
    const copy = `${WEEK} copy`;
    const week = armedWeek([[fileOf(1), md(1), DUE]]);
    const first = due({ [WEEK]: week, [copy]: week });

    expect(first.status).toBe(0);
    expectContained(first);
    expect(pasted(first)).toEqual([BODY(1)]);
    expect(published(first)).toEqual({ [fileOf(1)]: { status: "published", at: NOW } });
    expect(notices(first)).toEqual([
      expect.stringMatching(
        /2026-12-14 copy.*delete its _schedule\.json.*do not rename it.*with title "FB week broken"/,
      ),
      expect.stringContaining('with title "FB post sent"'),
    ]);

    const second = due({}, { now: later(20), after: first });
    expect(second.status).toBe(0);
    expect(pasted(second)).toEqual([]);
    expect(published(second, copy)).toBeNull();
  });

  it("does not send a post again after a run that was killed at the click, and says it may be up", () => {
    const killed = due({ [WEEK]: two }, { scenario: "killed" });
    expect(killed.status).toBeNull();
    expect(pasted(killed)).toEqual([BODY(1)]);

    // Its lock is fresh for 30 minutes, then the next run takes over.
    const locked = due({}, { now: later(10), after: killed });
    expect(of(locked, "proxy")).toEqual([]);

    const next = later(40);
    const second = due({}, { now: next, after: killed });
    expect(second.status).toBe(0);
    expectContained(second);
    expect(pasted(second)).toEqual([BODY(5)]);
    expect(published(second)).toEqual({
      [fileOf(1)]: { status: "failed", at: NOW, error: expect.stringMatching(/MAY be up/) },
      [fileOf(5)]: { status: "published", at: next },
    });
    expect(notices(second)).toEqual([
      expect.stringMatching(/1-group-1\.md: .*MAY be up.*with title "FB post FAILED"/),
      expect.stringContaining('with title "FB post sent"'),
    ]);
  });

  // An editor that opened the file before the run saves its old text after it.
  it("does not send a post again when an old copy of the results is saved over its result", () => {
    const first = due({ [WEEK]: two });
    expect(published(first)).toEqual({ [fileOf(1)]: { status: "published", at: NOW } });

    const old = { [WEEK]: { "_published.json": { [fileOf(5)]: byHand } } };
    const second = due(old, { now: later(20), after: first });
    expect(second.status).toBe(0);
    expectContained(second);
    expect(pasted(second)).toEqual([]);
    expect(published(second)).toEqual({
      [fileOf(5)]: byHand,
      [fileOf(1)]: { status: "failed", at: NOW, error: expect.stringMatching(/MAY be up/) },
    });
    expect(notices(second)).toEqual([
      expect.stringMatching(/1-group-1\.md: .*MAY be up.*with title "FB post FAILED"/),
    ]);
  });

  // The post left the schedule after the click, so no run would look at it.
  it.each([
    ["armed again", ["--arm", WEEK], {}],
    ["disarmed", ["--disarm", WEEK], {}],
    ["armed again without that post", ["--due"], { "_schedule.json": [] }],
  ])(
    "reports a post cut off at the click once the week is %s, and never sends it",
    (_, args, files) => {
      const week = armedWeek([[fileOf(1), post(1), DUE]]);
      const killed = due({ [WEEK]: { ...week, "card-1.png": "" } }, { scenario: "killed" });
      expect(pasted(killed)).toHaveLength(1);

      const run = (a: string[], w: WeekFiles, minutes: number) =>
        runWeeks("social-fb-publish.ts", a, { [WEEK]: w }, { now: later(minutes), after: killed });
      expect(run(args, files, 5).status).toBe(0);
      const next = run(["--due"], {}, 40);
      expect(next.status).toBe(0);
      expect(pasted(next)).toEqual([]);
      expect(published(next)).toEqual({
        [fileOf(1)]: { status: "failed", at: NOW, error: expect.stringMatching(/MAY be up/) },
      });
      expect(notices(next)).toEqual([
        expect.stringMatching(/1-group-1\.md: .*MAY be up.*with title "FB post FAILED"/),
      ]);
      // Once.
      expect(notices(run(["--due"], {}, 60))).toEqual([]);
    },
  );

  // The copy was given the name of another week, so its posts are due there too.
  it("sends a post once when its week folder also exists under another date", () => {
    const week = armedWeek([[fileOf(1), md(1), DUE]]);
    const first = due({ [EARLIER]: week, [WEEK]: week });
    expect(pasted(first)).toEqual([BODY(1)]);
    expect(published(first, EARLIER)).toEqual({ [fileOf(1)]: { status: "published", at: NOW } });

    const second = due({}, { now: later(20), after: first });
    expect(second.status).toBe(0);
    expectContained(second);
    expect(pasted(second)).toEqual([]);
    const error = expect.stringMatching(/2026-12-07\/1-group-1\.md/);
    expect(published(second)).toEqual({ [fileOf(1)]: { status: "skipped", at: later(20), error } });
    expect(notices(second)).toEqual([expect.stringContaining('with title "FB post skipped"')]);
  });

  it("holds the post, unclicked, when the click cannot be put on record", () => {
    const readOnly = { week: "", file: CLICKS };
    const first = due({ [WEEK]: two }, { readOnly });
    expect(first.status).toBe(0);
    expectContained(first);
    expect(pasted(first)).toEqual([BODY(1)]);
    expect(proxyCalls(first, "/clickAt")).toEqual([]);
    expect(notices(first)).toEqual([expect.stringContaining('with title "FB post held"')]);

    const second = due({}, { now: later(20), after: first });
    expect(published(second)).toEqual({ [fileOf(1)]: { status: "published", at: later(20) } });
  });

  // The Mac slept through a run for 30 minutes, and a second run took over. Both
  // found no click on record, and both are about to add theirs.
  it("does not click Post when another run records the same click at that very moment", () => {
    const content = `${NOW} ${sha(md(1))} ${WEEK}/${fileOf(1)}\n`;
    const during = { route: "appendFileSync", week: "", file: CLICKS, content };
    const r = due({ [WEEK]: two }, { during });
    expect(r.status).toBe(0);
    expectContained(r);
    expect(pasted(r)).toEqual([BODY(1)]);
    expect(proxyCalls(r, "/clickAt")).toEqual([]);
    expect(notices(r)).toEqual([expect.stringContaining('with title "FB post not sent"')]);
  });

  // Read as empty, it would send every clicked post without a result again.
  it("sends nothing, and says so once an hour, when the record of clicks cannot be read", () => {
    const before = due({});
    mkdirSync(before.path("", CLICKS));
    const r = due({ [EARLIER]: two, [WEEK]: two, [NEXT_WEEK]: two }, { after: before });
    expect(r.status).toBe(0);
    expect(proxyCalls(r, "/new")).toEqual([]);
    const stopped = [
      expect.stringMatching(/\.fb-publish-clicks\.txt.*with title "FB publisher stopped"/),
    ];
    expect(notices(r)).toEqual(stopped);
    const again = (minutes: number) => due({}, { now: later(minutes), after: before });
    expect(notices(again(50))).toEqual([]);
    expect(notices(again(60))).toEqual(stopped);
  });

  // Until 2026-12-23 every run crashed on it once a post of that week was overdue.
  it("posts the other weeks when a week's results cannot be written, and says so hourly", () => {
    const weeks = {
      [EARLIER]: armedWeek([[fileOf(7), md(7), LONG_GONE]]),
      [WEEK]: armedWeek([[fileOf(1), md(1), DUE]]),
    };
    const readOnly = { week: EARLIER };
    const first = due(weeks, { readOnly });
    expect(first.status).toBe(0);
    expectContained(first);
    expect(pasted(first)).toEqual([BODY(1)]);
    expect(notices(first)).toEqual([
      expect.stringMatching(/2026-12-07\/7-group-7\.md: missed.*with title "FB result not saved"/),
      expect.stringContaining('with title "FB post sent"'),
    ]);
    const again = (minutes: number) => due({}, { now: later(minutes), after: first, readOnly });
    expect(notices(again(50))).toEqual([]);
    expect(notices(again(60))).toHaveLength(1);
  });

  it.each([
    ["no list", {}],
    ["an entry with no fields", [{}]],
    ["an empty entry", [null]],
    ["a time nobody can read", [{ file: fileOf(5), at: "Wed 10am", sha: sha(md(5)) }]],
    ["an entry with no hash", [{ file: fileOf(5), at: DUE }]],
  ])("treats a week whose schedule is %s as broken, and records nothing for it", (_, schedule) => {
    const broken = { [fileOf(5)]: md(5), "_schedule.json": schedule };
    const r = due({ [EARLIER]: broken, [WEEK]: armedWeek([[fileOf(1), md(1), DUE]]) });

    expect(r.status).toBe(0);
    expect(published(r, EARLIER)).toBeNull();
    expect(pasted(r)).toEqual([BODY(1)]);
    expect(notices(r)).toEqual([
      expect.stringMatching(/2026-12-07\/_schedule\.json.*with title "FB week broken"/),
      expect.stringContaining('with title "FB post sent"'),
    ]);
  });

  // The file only spaces the notices out. Until 2026-12-23 a damaged one crashed every run
  // that had to notify, so the good weeks did not post either.
  describe("with a damaged notice record", () => {
    const ALERTS = ".fb-publish-alerts.json";
    const weeks = {
      [EARLIER]: { ...armedWeek([[fileOf(5), md(5), DUE]]), "_published.json": "{ half" },
      [WEEK]: armedWeek([[fileOf(1), md(1), DUE]]),
    };
    const broken = expect.stringContaining('with title "FB week broken"');
    const sent = expect.stringContaining('with title "FB post sent"');

    it.each(["", "{ half", "null", "[]", `{ "${EARLIER}": "soon" }`])(
      "%j: notifies, posts the good week, and repairs the record",
      (text) => {
        const first = due({ "": { [ALERTS]: text }, ...weeks });
        expect(first.status).toBe(0);
        expectContained(first);
        expect(pasted(first)).toEqual([BODY(1)]);
        expect(notices(first)).toEqual([broken, sent]);
        expect(first.alerts).toEqual({ [EARLIER]: NOW });
        expect(notices(due({}, { now: later(50), after: first }))).toEqual([]);
      },
    );

    it("notifies and posts when the record cannot be written", () => {
      const before = due({});
      mkdirSync(before.path("", `${ALERTS}.tmp`));
      const r = due(weeks, { after: before });
      expect(r.status).toBe(0);
      expect(pasted(r)).toEqual([BODY(1)]);
      expect(notices(r)).toEqual([broken, sent]);
    });
  });
});

/** The script's own time format, whatever ICU version runs the test. */
const sgt = (iso: string) =>
  new Date(iso)
    .toLocaleString("en-SG", {
      timeZone: "Asia/Singapore",
      weekday: "short",
      day: "numeric",
      month: "short",
      hour: "numeric",
      minute: "2-digit",
    })
    .replace(/[\u202f\u00a0]/g, " ");

interface PostFields {
  on?: string | null;
  image?: string | null;
  photos?: string[];
  url?: string;
  body?: string;
}
/** A post that passes every check for the weekend of FRIDAY, unless told otherwise. */
function post(n: N, f: PostFields = {}): string {
  const link = groupLink(FB_GROUPS.find((g) => g.n === n)!, FRIDAY);
  const { on = "Wed 16 Dec", image = `card-${n}.png`, photos = [], url = GROUPS[n] } = f;
  return [
    `# Post ${n}`,
    `- Group: ${url}`,
    ...(on ? [`- Post on: **${on}, 2–3pm**`] : []),
    ...(image ? [`- Image: \`${image}\``] : []),
    ...(photos.length ? [`- Photos: ${photos.map((p) => `\`${p}\``).join(", ")}`] : []),
    "",
    "---",
    "",
    f.body ?? `Weekend picks from post ${n}\n\n${link}`,
    "",
  ].join("\n");
}

describe("social:fb-publish --arm", () => {
  const arm = (weeks: Record<string, WeekFiles>) =>
    runWeeks("social-fb-publish.ts", ["--arm", WEEK], weeks, { now: NOW });
  /** Arming stopped: exit 1, and the week's schedule was not written. */
  const expectRefused = (r: Run, lines: string[]) => {
    expect(r.lines).toEqual([...lines, ""]);
    expect(r.status).toBe(1);
    expect(r.json(WEEK, "_schedule.json")).toBeNull();
  };

  it("arms a clean week in slot order, and says which posts are late or armed again", () => {
    const week: WeekFiles = {
      [fileOf(1)]: post(1),
      [fileOf(5)]: post(5, { on: "Thu 17 Dec", photos: ["photo-5-1.jpg"] }),
      [fileOf(13)]: post(13, { on: "Mon 14 Dec" }),
      "card-1.png": "",
      "card-5.png": "",
      "card-13.png": "",
      "photo-5-1.jpg": "",
      "photos.json": [{ file: "photo-5-1.jpg", event: "e1", what: "x" }],
      "_published.json": {
        [fileOf(5)]: { status: "skipped", at: DUE, error: "unknown-group: x" },
        [fileOf(13)]: { status: "published", at: "2026-12-14T02:10:00.000Z" },
      },
    };
    const r = arm({ [WEEK]: week });

    const slots: Array<[N, string]> = [
      [13, "2026-12-14T02:06:00Z"],
      [1, "2026-12-16T02:06:00Z"],
      [5, "2026-12-17T09:13:00Z"],
    ];
    expect(r.status).toBe(0);
    expectContained(r);
    expect(r.lines).toEqual([
      `  ${sgt(slots[0][1]).padEnd(22)} ${fileOf(13)}  (already past: --due posts it now)`,
      `  ${sgt(slots[1][1]).padEnd(22)} ${fileOf(1)}  (already past: --due posts it now)`,
      `  ${sgt(slots[2][1]).padEnd(22)} ${fileOf(5)}  (was skipped: armed again)`,
      "",
      `[fb-publish] armed 3 post(s) in ${r.path(WEEK, "_schedule.json")}`,
      "",
    ]);
    expect(r.json(WEEK, "_schedule.json")).toEqual(
      slots.map(([n, at]) => ({ file: fileOf(n), at, sha: sha(week[fileOf(n)] as string) })),
    );
    expect(Object.keys(published(r)!)).toEqual([fileOf(13)]);
  });

  it("lists every problem of the week, a post without a card included", () => {
    const link = groupLink(FB_GROUPS.find((g) => g.n === 5)!, FRIDAY);
    const r = arm({
      [WEEK]: {
        [fileOf(1)]: post(1, { image: null }),
        [fileOf(5)]: post(5, { photos: ["photo-5-1.jpg"], body: `a ${link}\nb ${link}` }),
        "17-nightlife.md": post(7, { url: DROPPED.url }),
        "photos.json": [
          { file: "photo-5-1.jpg", event: "e1", what: "x" },
          { file: "photo-7-1.jpg", event: "e2", what: "y" },
        ],
      },
    });
    expectRefused(r, [
      `  ✗ ${fileOf(1)}: no '- Image:' card`,
      `  ✗ ${fileOf(5)}: one-link-only: 2 links`,
      `  ✗ ${fileOf(5)}: card-5.png missing`,
      `  ✗ ${fileOf(5)}: photo-5-1.jpg missing`,
      `  ✗ 17-nightlife.md: ${DROPPED.reason}`,
      "  ✗ 17-nightlife.md: card-7.png missing",
      "  ✗ photo-7-1.jpg: no post for group 7 this week",
      "",
      "[fb-publish] not armed: 7 problem(s)",
    ]);
  });

  it("stops at the first post with no date, or dated after its group's last day", () => {
    const cards = { "card-1.png": "", "card-14.png": "" };
    expectRefused(
      arm({
        [WEEK]: {
          ...cards,
          [fileOf(1)]: post(1, { on: null }),
          [fileOf(14)]: post(14, { on: "Fri 18 Dec" }),
        },
      }),
      [`  ✗ ${fileOf(1)}: no '- Post on:' date`],
    );
    expectRefused(
      arm({
        [WEEK]: {
          ...cards,
          [fileOf(1)]: post(1, { on: "Fri 18 Dec" }),
          [fileOf(14)]: post(14, { on: null }),
        },
      }),
      [
        `  ✗ ${fileOf(1)}: post-by: all-about-singapore-events's weekend list must go up by Thu 17 Dec ` +
          `("For events, send it in days or weeks before, never hours before"), not 2026-12-18`,
        "",
        "[fb-publish] not armed: move its '- Post on:' date, or take it out of the week",
      ],
    );
  });

  it("lists every post inside its group's repost gap, counted from the earlier week's results", () => {
    const lastWeek = armedWeek(
      [
        [fileOf(1), post(1), LONG_GONE],
        [fileOf(14), post(14), LONG_GONE],
      ],
      { [fileOf(1)]: { status: "published", at: "2026-12-09T02:10:00.000Z" } },
    );
    const r = arm({
      "2026-12-07": lastWeek,
      [WEEK]: { [fileOf(1)]: post(1), [fileOf(14)]: post(14), "card-1.png": "", "card-14.png": "" },
    });
    expectRefused(r, [
      `  ✗ ${fileOf(1)}: repost-gap: all-about-singapore-events would go up 7.0 days after its last post ` +
        "(Wed 9 Dec, 10.10am SGT); its rule needs 10, so not before Sat 19 Dec, 10.10am SGT",
      `  ✗ ${fileOf(14)}: repost-gap: all-about-singapore-arts would go up 7.2 days after its last post ` +
        "(Wed 9 Dec, 9am SGT); its rule needs 10, so not before Sat 19 Dec, 9am SGT",
      "",
      "[fb-publish] not armed: move the '- Post on:' date of 2 post(s), or take them out of the week",
    ]);
  });
});

describe("social:fb-publish --status", () => {
  it("prints each post's state, and a disarmed week as not armed", () => {
    const states: Array<[string, string, string]> = [
      ["1-waiting.md", md(1), LATER],
      ["2-due.md", md(1), DUE],
      ["3-expired.md", md(1), LONG_GONE],
      ["4-missed.md", md(1), LONG_GONE],
      ["5-done.md", md(1), DUE],
      ["6-pending.md", md(1), DUE],
      ["7-failed.md", md(1), DUE],
      ["8-skipped.md", md(1), DUE],
      ["9-cut-off.md", md(1), DUE],
    ];
    const week = armedWeek(states, {
      "4-missed.md": { status: "missed", at: NOW, error: "not posted" },
      "5-done.md": { status: "published", at: NOW },
      "6-pending.md": { status: "pending-approval", at: NOW },
      "7-failed.md": { status: "failed", at: NOW, error: "the composer did not open" },
      "8-skipped.md": { status: "skipped", at: NOW, error: DROPPED.reason },
    });
    week["1-waiting.md"] = "edited";
    const r = runWeeks(
      "social-fb-publish.ts",
      ["--status"],
      {
        "": { [CLICKS]: `${NOW} ${sha(md(1))} ${WEEK}/9-cut-off.md\n` },
        [WEEK]: week,
        [NEXT_WEEK]: armedWeek([]),
        "2026-12-28": { [fileOf(1)]: md(1) },
      },
      { now: NOW },
    );

    expect(r.status).toBe(0);
    expectContained(r);
    const line = (state: string, at: string, rest: string) =>
      `  ${state.padEnd(8)} ${sgt(at).padEnd(22)} ${rest}`;
    expect(r.lines).toEqual([
      WEEK,
      line("waiting", LATER, "1-waiting.md  ⚠ edited since arming"),
      line("due", DUE, `2-due.md  (late: goes up until ${sgt("2026-12-19T04:00:00.000Z")})`),
      line("missed", LONG_GONE, "3-expired.md"),
      line("missed", LONG_GONE, "4-missed.md  — not posted"),
      line("done", DUE, "5-done.md"),
      line("done", DUE, "6-pending.md"),
      line("failed", DUE, "7-failed.md  — the composer did not open"),
      line("skipped", DUE, `8-skipped.md  — ${DROPPED.reason}`),
      line("sending", DUE, "9-cut-off.md"),
      `${NEXT_WEEK} — not armed`,
      "",
    ]);
  });

  it("reads a result written by hand as a bare word, and goes on to the next post and week", () => {
    const week = armedWeek([
      [fileOf(1), md(1), DUE],
      [fileOf(5), md(5), LATER],
    ]);
    week["_published.json"] = { [fileOf(1)]: "published" };
    const r = runWeeks(
      "social-fb-publish.ts",
      ["--status"],
      { [WEEK]: week, [NEXT_WEEK]: armedWeek([]) },
      { now: NOW },
    );

    expect(r.status).toBe(0);
    expect(r.lines).toEqual([
      WEEK,
      `  done     ${sgt(DUE).padEnd(22)} ${fileOf(1)}`,
      `  waiting  ${sgt(LATER).padEnd(22)} ${fileOf(5)}`,
      `${NEXT_WEEK} — not armed`,
      "",
    ]);
  });
});

describe("social:fb-publish --dry-run", () => {
  const dryRun = (n: number, week: WeekFiles) =>
    runWeeks(
      "social-fb-publish.ts",
      ["--dry-run", WEEK, String(n)],
      { [WEEK]: week },
      { now: NOW },
    );

  it("fills the composer, posts nothing and records nothing", () => {
    const r = dryRun(1, { [fileOf(1)]: post(1), "card-1.png": "" });

    expect(r.status).toBe(0);
    expectContained(r);
    expect(r.lines.slice(1)).toEqual(["  ✓ dry run — nothing posted", ""]);
    expect(r.lines[0]).toMatch(
      /dry run 1-group-1\.md: \d+ chars, 1 images, Post enabled; screenshot /,
    );
    expect(of(r, "pasted")).toHaveLength(1);
    expect(proxyCalls(r, "/clickAt")).toEqual([]);
    expect(existsSync(r.path(WEEK, "_published.json"))).toBe(false);
  });

  it("refuses a post with problems and names only that post's own", () => {
    const r = dryRun(5, {
      [fileOf(1)]: post(1, { image: null }),
      [fileOf(5)]: post(5, { image: null, photos: ["photo-5-1.jpg"] }),
      "photos.json": [],
    });
    expect(r.status).toBe(1);
    expect(r.lines).toEqual([
      `  ✗ ${fileOf(5)}: photo-5-1.jpg missing`,
      `  ✗ ${fileOf(5)}: no '- Image:' card`,
      "",
    ]);
    expect(of(r, "proxy")).toEqual([]);
  });

  it("says when the week has no post for that group", () => {
    const r = dryRun(7, { [fileOf(1)]: post(1) });
    expect(r.status).toBe(2);
    expect(r.stderr).toContain(`no post #7 in ${r.path(WEEK)}`.replace(/\/$/, ""));
  });
});
