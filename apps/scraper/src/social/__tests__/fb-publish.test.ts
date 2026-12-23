import { describe, expect, it } from "vitest";
import type { FbGroup } from "../fb-groups.js";
import type { ReadyPost } from "../fb-lint.js";
import { planArm } from "../fb-publish.js";
import type { PastWeek } from "../fb-schedule.js";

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
  links: true,
  hashtags: true,
  englishOnly: false,
  capsAudienceLine: false,
  priceRequired: false,
  repostGapDays: null,
  slot: { day: "wed", time: "12–1pm" },
  scope: "weekend",
  utmCampaign: `g${n}`,
  landing: "weekend",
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
