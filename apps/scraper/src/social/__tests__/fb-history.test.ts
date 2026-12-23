import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  closeSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { FB_GROUPS, postDate } from "../fb-groups.js";
import { armSchedule, disarm, pastWeeks, readOutcomes, recordOutcome } from "../fb-history.js";
import { lastPostedDate, publishAt, type Outcome } from "../fb-schedule.js";

// `social:fb-pool` and `social:fb-publish -- --arm` both read the repost gap
// from every earlier week folder, through this loader.
describe("pastWeeks", () => {
  let root: string;
  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "fb-history-"));
  });
  afterEach(() => rmSync(root, { recursive: true, force: true }));

  const post = (n: number, slug: string, url: string, postOn: string) =>
    `# ${slug}\n\n- Group: ${url}\n- Post on: **${postOn}, 2.13pm**\n- Image: \`card-${n}.png\`\n\n---\n\nText\n`;

  it("reads each week's posts, schedule and results", () => {
    const w = join(root, "2026-12-07");
    mkdirSync(w);
    writeFileSync(
      join(w, "14-all-about-singapore-arts.md"),
      post(
        14,
        "arts",
        "https://www.facebook.com/groups/allaboutsingaporeArtsAndCulture/",
        "Sat 12 Dec",
      ),
    );
    writeFileSync(join(w, "README.md"), "# not a post\n");
    const armed = [
      { file: "14-all-about-singapore-arts.md", at: "2026-12-12T06:27:00Z", sha: "x" },
    ];
    writeFileSync(join(w, "_schedule.json"), JSON.stringify(armed));
    const results = {
      "14-all-about-singapore-arts.md": { status: "missed", at: "2026-12-12T09:33:03Z" },
    };
    writeFileSync(join(w, "_published.json"), JSON.stringify(results));
    mkdirSync(join(root, "_dropped-notes"));

    expect(pastWeeks(root)).toEqual([
      {
        week: "2026-12-07",
        posts: [
          {
            file: "14-all-about-singapore-arts.md",
            slug: "all-about-singapore-arts",
            postOn: "2026-12-12",
          },
        ],
        schedule: { kind: "armed", armed },
        outcomes: results,
      },
    ]);
  });

  // 2026-10-19 and 2026-10-26 were posted by hand: no schedule, no results.
  it("gives a week posted by hand no schedule and no results", () => {
    const w = join(root, "2026-10-26");
    mkdirSync(w);
    writeFileSync(
      join(w, "1-all-about-singapore-events.md"),
      post(1, "events", "https://www.facebook.com/groups/ExpatSingaporeEvents/", "Sat 31 Oct"),
    );
    const [week] = pastWeeks(root);
    expect(week.schedule).toEqual({ kind: "none" });
    expect(week.outcomes).toEqual({});
    expect(week.posts[0].postOn).toBe("2026-10-31");
  });

  // #108: a week armed and then disarmed (`social:fb-publish -- --disarm`)
  // sent nothing after the disarm. Its unsent posts must not count toward the
  // repost gap, or the group sits out the next week too.
  describe("a disarmed week", () => {
    const events = FB_GROUPS.find((g) => g.slug === "all-about-singapore-events")!;
    const arts = FB_GROUPS.find((g) => g.slug === "all-about-singapore-arts")!;
    const eventsFile = "1-all-about-singapore-events.md";
    const artsFile = "14-all-about-singapore-arts.md";
    const armWeek = () => {
      const w = join(root, "2026-12-14");
      mkdirSync(w);
      writeFileSync(join(w, eventsFile), post(1, "events", events.url, "Wed 16 Dec"));
      writeFileSync(join(w, artsFile), post(14, "arts", arts.url, "Wed 16 Dec"));
      const armed = [
        { file: eventsFile, at: publishAt(events, "2026-12-16"), sha: "x" },
        { file: artsFile, at: publishAt(arts, "2026-12-16"), sha: "x" },
      ];
      writeFileSync(join(w, "_schedule.json"), JSON.stringify(armed));
      return w;
    };

    it("does not count a post disarmed before its slot as posted", () => {
      expect(disarm(armWeek())).toBe(true);
      const weeks = pastWeeks(root);
      expect(weeks[0].schedule).toEqual({ kind: "armed", armed: [] });
      const last = lastPostedDate(weeks, events, "2026-12-21");
      expect(last).toBeUndefined();
      // So the next week's list goes up on its usual Wednesday.
      expect(postDate(events, "2026-12-25", last)).toBe("2026-12-23");
    });

    it("still counts a post that went up before the week was disarmed", () => {
      const w = armWeek();
      const results = { [eventsFile]: { status: "published", at: "2026-12-16T02:07:00Z" } };
      writeFileSync(join(w, "_published.json"), JSON.stringify(results));
      disarm(w); // Wed noon: #1 is up, #14's 2.13pm slot has not come
      const weeks = pastWeeks(root);
      expect(lastPostedDate(weeks, events, "2026-12-21")).toBe("2026-12-16");
      expect(lastPostedDate(weeks, arts, "2026-12-21")).toBeUndefined();
    });

    // A disarm on a week that was never armed (posted by hand) must leave it
    // a hand-posted week, so its `- Post on:` posts still count.
    it("leaves a never-armed week as posted by hand", () => {
      const w = join(root, "2026-12-14");
      mkdirSync(w);
      writeFileSync(join(w, eventsFile), post(1, "events", events.url, "Wed 16 Dec"));
      expect(disarm(w)).toBe(false);
      expect(existsSync(join(w, "_schedule.json"))).toBe(false);
      const weeks = pastWeeks(root);
      expect(weeks[0].schedule).toEqual({ kind: "none" });
      expect(lastPostedDate(weeks, events, "2026-12-21")).toBe("2026-12-16");
    });
  });
});

// --due sends a due post that has no entry, so an entry someone added or
// changed by hand must come back, whatever is in it.
describe("readOutcomes", () => {
  it("reads every entry as it is, and none when nothing is recorded", () => {
    const w = mkdtempSync(join(tmpdir(), "fb-outcomes-"));
    const f = join(w, "_published.json");
    expect(readOutcomes(f)).toEqual({});
    const byHand = {
      "1-a.md": { status: "published", at: "2026-12-16T02:07:00Z", note: "posted by hand" },
      "2-b.md": { status: "missed", at: "2026-12-19T04:00:00Z" },
      "3-c.md": { status: "declined", at: "2026-12-19T04:00:00Z" },
    };
    writeFileSync(f, JSON.stringify(byHand));
    expect(readOutcomes(f)).toEqual(byHand);
    rmSync(w, { recursive: true, force: true });
  });

  // #528: read as "nothing recorded", such a file would send its week again.
  it.each(["", "{ half", "[]", "null", '"published"'])(
    "throws on %j, and names the file",
    (text) => {
      const w = mkdtempSync(join(tmpdir(), "fb-outcomes-"));
      writeFileSync(join(w, "_published.json"), text);
      expect(() => readOutcomes(join(w, "_published.json"))).toThrow(
        join(basename(w), "_published.json"),
      );
      rmSync(w, { recursive: true, force: true });
    },
  );
});

// #527, #530: the owner edits this file while a run is posting, and what it
// says decides whether a post goes up again.
describe("recordOutcome", () => {
  let w: string;
  beforeEach(() => {
    w = mkdtempSync(join(tmpdir(), "fb-record-"));
  });
  afterEach(() => rmSync(w, { recursive: true, force: true }));

  const at = "2026-12-16T02:07:00Z";
  const sending: Outcome = { status: "sending", at };
  const published: Outcome = { status: "published", at };
  const failed: Outcome = { status: "failed", at, error: "x" };
  const read = () => JSON.parse(readFileSync(join(w, "_published.json"), "utf8"));
  const write = (v: unknown) => writeFileSync(join(w, "_published.json"), JSON.stringify(v));

  it("adds one entry, keeps the others, and leaves no other file behind", () => {
    expect(recordOutcome(w, "1-a.md", published)).toBe(true);
    write({ ...read(), "2-b.md": "published by hand" });
    expect(recordOutcome(w, "3-c.md", failed)).toBe(true);
    expect(read()).toEqual({
      "1-a.md": published,
      "2-b.md": "published by hand",
      "3-c.md": failed,
    });
    expect(readdirSync(w)).toEqual(["_published.json"]);
  });

  it("replaces `sending` with what became of the post, once", () => {
    expect(recordOutcome(w, "1-a.md", sending)).toBe(true);
    // Another run cannot start on a post that one is sending.
    expect(recordOutcome(w, "1-a.md", { ...sending, at: "2026-12-16T03:00:00Z" })).toBe(false);
    expect(read()).toEqual({ "1-a.md": sending });
    expect(recordOutcome(w, "1-a.md", published)).toBe(true);
    expect(recordOutcome(w, "1-a.md", failed)).toBe(false);
    expect(read()).toEqual({ "1-a.md": published });
  });

  it("never replaces an entry written by hand, whatever is in it", () => {
    const byHand = { "1-a.md": "published", "2-b.md": { status: "declined" } };
    write(byHand);
    for (const file of Object.keys(byHand))
      for (const o of [sending, failed]) expect(recordOutcome(w, file, o)).toBe(false);
    expect(read()).toEqual(byHand);
  });

  // A run killed halfway would leave half a file, and the week would stop.
  it("replaces the file in one step: whoever reads it meanwhile gets the whole old text", () => {
    write({ "1-a.md": published });
    const open = openSync(join(w, "_published.json"), "r");
    recordOutcome(w, "2-b.md", failed);
    expect(JSON.parse(readFileSync(open, "utf8"))).toEqual({ "1-a.md": published });
    closeSync(open);
    expect(Object.keys(read())).toEqual(["1-a.md", "2-b.md"]);
  });

  it("writes nothing over a file it cannot read", () => {
    writeFileSync(join(w, "_published.json"), "{ half");
    expect(() => recordOutcome(w, "1-a.md", published)).toThrow();
    expect(readFileSync(join(w, "_published.json"), "utf8")).toBe("{ half");
  });
});

// #109: --due records a post `skipped` once its group has left FB_GROUPS. A
// re-arm after the group is back (or its post fixed) must send it again, so
// arming clears the skips of the posts it arms. A result that may have gone
// up, or a miss, stays: a post never goes up twice.
describe("armSchedule", () => {
  let w: string;
  beforeEach(() => {
    w = mkdtempSync(join(tmpdir(), "fb-arm-"));
  });
  afterEach(() => rmSync(w, { recursive: true, force: true }));

  const read = (f: string) => JSON.parse(readFileSync(join(w, f), "utf8"));
  const armed = (file: string) => ({ file, at: "2026-12-23T02:07:00Z", sha: "x" });

  it("writes the schedule", () => {
    expect(armSchedule(w, [armed("1-a.md")])).toEqual([]);
    expect(read("_schedule.json")).toEqual([armed("1-a.md")]);
    expect(existsSync(join(w, "_published.json"))).toBe(false);
  });

  it("clears a skipped result for a post it arms, and keeps every other result", () => {
    const results = {
      "1-a.md": { status: "skipped", at: "2026-12-20T14:46:00Z", error: "unknown-group: u" },
      "2-b.md": { status: "published", at: "2026-12-16T02:07:00Z" },
      "3-c.md": { status: "failed", at: "2026-12-16T02:30:00Z", error: "e" },
      "4-d.md": { status: "missed", at: "2026-12-19T04:00:00Z" },
      "5-e.md": { status: "skipped", at: "2026-12-20T14:46:00Z", error: "dropped-group: E" },
    };
    writeFileSync(join(w, "_published.json"), JSON.stringify(results));
    const all = ["1-a.md", "2-b.md", "3-c.md", "4-d.md"].map(armed);
    expect(armSchedule(w, all)).toEqual(["1-a.md"]);
    // 5-e.md is not armed this time: its skip is still what happened to it.
    const { "1-a.md": _, ...kept } = results;
    expect(read("_published.json")).toEqual(kept);
  });
});
