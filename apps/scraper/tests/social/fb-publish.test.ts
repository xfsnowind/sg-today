import { describe, expect, it } from "vitest";
import { DROPPED_FB_GROUPS, FB_GROUPS, type FbGroup } from "../../src/social/fb-groups.js";
import type { FbPost, ReadyPost } from "../../src/social/fb-lint.js";
import { planArm, planDue, type ArmedWeek, type DueStep } from "../../src/social/fb-publish.js";
import type { Click } from "../../src/social/fb-history.js";
import type { Outcome, PastWeek } from "../../src/social/fb-schedule.js";

const WEEK = "2026-12-14"; // Monday. The weekend starts Fri 18 Dec.

/** A made-up group, so that a change to the registry moves nothing here. */
const group = (n: number, over: Partial<FbGroup> = {}): FbGroup => ({
  n,
  slug: `group-${n}`,
  name: `Group ${n}`,
  url: `https://www.facebook.com/groups/fixture-${n}/`,
  members: "1K",
  audience: "events",
  area: null,
  link: { campaign: `g${n}`, landing: "weekend" },
  hashtags: true,
  englishOnly: false,
  capsAudienceLine: false,
  priceRequired: false,
  repostGapDays: null,
  slot: { day: "wed", time: "12–1pm" },
  sharesMembersWith: [],
  angle: "x",
  ...over,
});
const post = (g: FbGroup, postOn: string | null): ReadyPost => ({
  file: `${g.n}-${g.slug}.md`,
  md: postOn ? `- Post on: **${postOn}, 12–1pm**\n` : "- Post on: soon\n",
  group: g,
  body: "Text",
  image: `card-${g.n}.png`,
  photos: [],
});
const shaOf = (file: string) => `sha of ${file}`;

describe("planArm", () => {
  it("schedules each post at its group's time on its date, earliest first, with its hash", () => {
    const late = post(group(1, { slot: { day: "thu", time: "8–9pm" } }), "Thu 17 Dec");
    const early = post(group(2), "Wed 16 Dec");
    const plan = planArm([late, early], WEEK, [], shaOf);

    expect(plan).toEqual({
      ok: true,
      byHand: [],
      armed: [
        // 12pm and 5pm SGT, plus the group's own 0 to 19 minutes.
        {
          file: early.file,
          at: expect.stringMatching(/^2026-12-16T04:[01]\d:00Z$/),
          sha: shaOf(early.file),
        },
        {
          file: late.file,
          at: expect.stringMatching(/^2026-12-17T09:[01]\d:00Z$/),
          sha: shaOf(late.file),
        },
      ],
    });
  });

  it("leaves a group the publisher cannot post in to be posted by hand, with the reason", () => {
    const manual = post(group(1, { manual: "no composer for a Page" }), null);
    const plan = planArm([manual, post(group(2), "Wed 16 Dec")], WEEK, [], shaOf);

    expect(plan.byHand).toEqual([{ file: manual.file, why: "no composer for a Page" }]);
    expect(plan.ok && plan.armed.map((a) => a.file)).toEqual(["2-group-2.md"]);
  });

  it("stops at the first post with no readable date, and still names the by-hand posts before it", () => {
    const plan = planArm(
      [
        post(group(1, { manual: "by hand" }), null),
        post(group(2), null),
        post(group(3), null),
        post(group(4, { manual: "by hand" }), null),
      ],
      WEEK,
      [],
      shaOf,
    );
    expect(plan).toEqual({
      ok: false,
      byHand: [{ file: "1-group-1.md", why: "by hand" }],
      findings: [{ rule: "no-post-on", message: "no '- Post on:' date", file: "2-group-2.md" }],
    });
  });

  it("stops at the first post dated after its group's last day", () => {
    const thu = { postBy: "thu" as const };
    const plan = planArm(
      [post(group(1, thu), "Fri 18 Dec"), post(group(2, thu), "Fri 18 Dec")],
      WEEK,
      [],
      shaOf,
    );
    expect(!plan.ok && plan.findings.map((f) => [f.rule, f.file])).toEqual([
      ["post-by", "1-group-1.md"],
    ]);
  });

  it("moves a post behind its group's repost gap when the gap ends later that day", () => {
    const g = group(1, { repostGapDays: 10 });
    const history: PastWeek[] = [
      {
        week: "2026-11-30",
        posts: [{ file: "1-group-1.md", slug: g.slug, postOn: null }],
        schedule: { kind: "armed", armed: [] },
        // Sun 6 Dec, 3pm SGT: ten days later is 3pm on Wed 16 Dec, after the 12pm slot.
        outcomes: { "1-group-1.md": { status: "published", at: "2026-12-06T07:00:00Z" } },
      },
    ];
    const plan = planArm([post(g, "Wed 16 Dec")], WEEK, history, shaOf);

    // Five minutes after the gap ends, still the same day.
    expect(plan.ok && plan.armed.map((a) => a.at)).toEqual(["2026-12-16T07:05:00Z"]);
  });

  it("reports every post inside its group's repost gap, counted from the earlier weeks", () => {
    const gap = { repostGapDays: 10 };
    const groups = [group(1, gap), group(2, gap), group(3, gap)];
    const sentAt = ["2026-12-09T04:05:00Z", "2026-12-10T04:05:00Z", "2026-12-02T04:05:00Z"];
    const files = groups.map((g) => `${g.n}-${g.slug}.md`);
    const history: PastWeek[] = [
      {
        week: "2026-12-07",
        posts: groups.map((g, i) => ({ file: files[i], slug: g.slug, postOn: null })),
        schedule: { kind: "armed", armed: [] },
        outcomes: Object.fromEntries(
          files.map((f, i) => [f, { status: "published" as const, at: sentAt[i] }]),
        ),
      },
    ];
    const posts = groups.map((g) => post(g, "Wed 16 Dec"));
    const plan = planArm(posts, WEEK, history, shaOf);

    expect(!plan.ok && plan.findings.map((f) => [f.rule, f.file]).sort()).toEqual([
      ["repost-gap", files[0]],
      ["repost-gap", files[1]],
    ]);
    // With no earlier week the same posts are armed.
    expect(planArm(posts, WEEK, [], shaOf).ok).toBe(true);
  });
});

// Until #166 this order lived in the script's `--due` loop with no test.
describe("planDue", () => {
  const NOW = new Date("2026-12-16T05:00:00Z"); // Wed, 1pm SGT
  const DUE = "2026-12-16T04:07:00Z";
  const WAITING = "2026-12-17T04:07:00Z";
  const EXPIRED = "2026-12-09T04:07:00Z"; // last Wednesday
  const minutesAgo = (m: number) => new Date(NOW.getTime() - m * 60e3).toISOString();

  const inGroup = (url: string): FbPost => ({
    group: FB_GROUPS.find((g) => g.url === url),
    groupUrl: url,
    image: "card.png",
    photos: [],
    body: "Text",
  });
  const live = inGroup(FB_GROUPS[0].url);
  const dropped = inGroup(DROPPED_FB_GROUPS[0].url);

  /** A week whose posts are `[name, slot]`, unchanged since arming unless `over` says so. */
  const week = (
    dir: string,
    posts: Array<[string, string]>,
    {
      outcomes = {},
      clicks = [],
      ...over
    }: Partial<ArmedWeek> & { outcomes?: Record<string, Outcome>; clicks?: Click[] } = {},
  ): ArmedWeek => ({
    dir: `/weeks/${dir}`,
    read: () => ({
      armed: posts.map(([file, at]) => ({ file, at, sha: `sha of ${file}` })),
      outcomes,
      clicks,
    }),
    shaOf: (file) => `sha of ${file}`,
    postOf: () => live,
    ...over,
  });
  const plan = (weeks: Iterable<ArmedWeek>, recent: Outcome[] = []) => [
    ...planDue(weeks, recent, NOW),
  ];
  const brief = (steps: DueStep[]) =>
    steps.map((s) => [
      s.kind,
      s.kind === "broken-week" ? s.dir : s.kind === "record-cut-off" ? s.file : s.armed.file,
    ]);

  it("records a miss met before the first due post, sends that post, and stops", () => {
    const w = week("2026-12-14", [
      ["wait", WAITING],
      ["old", EXPIRED],
      ["a", DUE],
      ["b", DUE],
      ["old2", EXPIRED],
    ]);
    const steps = plan([w]);
    expect(brief(steps)).toEqual([
      ["record-missed", "old"],
      ["send", "a"],
    ]);
    expect(steps[0]).toMatchObject({
      dir: "/weeks/2026-12-14",
      outcome: {
        status: "missed",
        at: NOW.toISOString(),
        error: expect.stringMatching(/^not posted by Sat.*12 Dec.*\(slot Wed.*9 Dec.*\): the Mac/),
      },
    });
  });

  it("never sends a post that has an outcome, whatever it is", () => {
    const at = minutesAgo(60);
    const outcomes: Record<string, Outcome> = {
      a: { status: "published", at },
      b: { status: "pending-approval", at },
      c: { status: "failed", at, error: "x" },
      d: { status: "missed", at, error: "x" },
      e: { status: "skipped", at, error: "x" },
    };
    const posts = Object.keys(outcomes).map((f): [string, string] => [f, DUE]);
    expect(plan([week("2026-12-14", posts, { outcomes })])).toEqual([]);
    expect(brief(plan([week("2026-12-14", posts)]))).toEqual([["send", "a"]]);
  });

  // #530: the Mac went down between the click on Post and the result.
  it("records a post whose run was cut off as failed, at the time of the click, and goes on", () => {
    const at = minutesAgo(40);
    const posts: Array<[string, string]> = [
      ["cut", DUE],
      ["cut and expired", EXPIRED],
      ["a", DUE],
    ];
    const sending = { status: "sending", at } as const;
    const w = week("2026-12-14", posts, {
      outcomes: { cut: sending, "cut and expired": sending, "cut and disarmed": sending },
    });
    const steps = plan([w], [sending]);
    expect(brief(steps)).toEqual([
      ["record-cut-off", "cut"],
      ["record-cut-off", "cut and expired"],
      ["record-cut-off", "cut and disarmed"],
      ["send", "a"],
    ]);
    expect(steps[0]).toMatchObject({
      outcome: { status: "failed", at, error: expect.stringContaining("MAY be up") },
    });
    // It may have gone up, so it counts for the 15 minutes between posts.
    expect(
      brief(plan([week("2026-12-14", [["a", DUE]])], [{ ...sending, at: minutesAgo(5) }])),
    ).toEqual([["wait-gap", "a"]]);
  });

  it("passes over a post edited or deleted since arming, and does not read it", () => {
    const w = week(
      "2026-12-14",
      [
        ["edited", DUE],
        ["deleted", DUE],
        ["a", DUE],
      ],
      {
        shaOf: (f) => (f === "deleted" ? null : f === "edited" ? "another sha" : `sha of ${f}`),
        postOf: (f) => {
          if (f !== "a") throw new Error(`read ${f}`);
          return live;
        },
      },
    );
    expect(brief(plan([w]))).toEqual([
      ["skip-changed", "edited"],
      ["skip-changed", "deleted"],
      ["send", "a"],
    ]);
  });

  it("records a dropped group's post as skipped and goes on, even right after another post", () => {
    const w = week(
      "2026-12-14",
      [
        ["gone", DUE],
        ["a", DUE],
        ["old", EXPIRED],
      ],
      { postOf: (f) => (f === "gone" ? dropped : live) },
    );
    const steps = plan([w], [{ status: "published", at: minutesAgo(14) }]);
    expect(brief(steps)).toEqual([
      ["record-skipped", "gone"],
      ["wait-gap", "a"],
    ]);
    expect(steps[0]).toMatchObject({
      outcome: {
        status: "skipped",
        at: NOW.toISOString(),
        error: expect.stringMatching(/^dropped-group: /),
      },
    });
    // 15 minutes after the last post the same run sends.
    expect(brief(plan([w], [{ status: "published", at: minutesAgo(15) }]))).toEqual([
      ["record-skipped", "gone"],
      ["send", "a"],
    ]);
  });

  // #529: a copy of a week folder, renamed to another week's date.
  it("records a post that was already sent from another folder as skipped, and goes on", () => {
    const at = minutesAgo(20);
    const clicks = [{ at, sha: "sha of a", week: "2026-12-14", file: "1-a.md" }];
    const steps = plan([
      week(
        "2026-12-21",
        [
          ["a", DUE],
          ["b", DUE],
        ],
        { clicks },
      ),
    ]);
    expect(brief(steps)).toEqual([
      ["record-skipped", "a"],
      ["send", "b"],
    ]);
    expect(steps[0]).toMatchObject({
      outcome: { status: "skipped", error: expect.stringContaining("2026-12-14/1-a.md") },
    });
  });

  it("leaves a later week, its misses included, to the next run once a post is sent", () => {
    const later = week("2026-12-21", [["old", EXPIRED]]);
    expect(brief(plan([week("2026-12-14", [["a", DUE]]), later]))).toEqual([["send", "a"]]);
    expect(brief(plan([week("2026-12-14", [["a", WAITING]]), later]))).toEqual([
      ["record-missed", "old"],
    ]);
  });

  it("reads a week only when the run reaches it, after the steps before it", () => {
    const read: string[] = [];
    function* weeks() {
      read.push("first");
      yield week("2026-12-14", [
        ["old", EXPIRED],
        ["a", DUE],
      ]);
      read.push("second");
      throw new Error("a schedule that is not JSON");
    }
    expect(brief(plan(weeks()))).toEqual([
      ["record-missed", "old"],
      ["send", "a"],
    ]);
    expect(read).toEqual(["first"]);
  });

  // #528: one damaged file used to stop every week.
  it("passes over a week that cannot be read, wherever it breaks, and goes on with the next", () => {
    const fail = () => {
      throw new Error("damaged");
    };
    const next = week("2026-12-21", [["a", DUE]]);
    const unread = week("2026-12-07", [["x", DUE]], { read: fail });
    expect(brief(plan([unread, next]))).toEqual([
      ["broken-week", "/weeks/2026-12-07"],
      ["send", "a"],
    ]);
    const halfway = week(
      "2026-12-14",
      [
        ["old", EXPIRED],
        ["x", DUE],
        ["y", DUE],
      ],
      { postOf: fail },
    );
    const steps = plan([halfway, next]);
    expect(brief(steps)).toEqual([
      ["record-missed", "old"],
      ["broken-week", "/weeks/2026-12-14"],
      ["send", "a"],
    ]);
    expect(steps[1]).toMatchObject({ error: new Error("damaged") });
  });

  // #529: a copy's due post is the week's own post. Sent from both, it goes up twice.
  it("never sends from a folder that is not named by a Monday", () => {
    const copy = week("2026-12-14 copy", [["a", DUE]]);
    expect(brief(plan([copy, week("2026-12-14", [["a", DUE]])]))).toEqual([
      ["broken-week", "/weeks/2026-12-14 copy"],
      ["send", "a"],
    ]);
  });

  // Someone's copy of a week folder must not stop the run.
  it("does not need the folder to be named by a Monday while nothing in it is due", () => {
    const w = week("2026-12-14 copy", [
      ["wait", WAITING],
      ["old", EXPIRED],
    ]);
    expect(brief(plan([w]))).toEqual([["record-missed", "old"]]);
  });
});
