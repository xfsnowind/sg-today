import { describe, it, expect } from "vitest";
import {
  REPOSTS,
  repostFor,
  repostDate,
  repostInstant,
  planRepost,
  repostFrames,
  withStartTimes,
} from "../../src/social/repost.js";
import { BATCH_THEMES } from "../../src/social/types.js";

// Owner's call 2026-10-03: the Friday weekend-essentials post repeats on
// Saturday 09:00 SGT, as its own post from the Saturday publish-date folder —
// same event slides, new cover, new caption.
//
// Owner's call 2026-10-18: RedNote dropped. Xiaohongshu issued a permanent
// account warning (账号审核详情, 2026-10-18) naming the 10-17 repeat among
// others: "仅对素材做少量修改就发布…核心内容并未改变" — 17/17 of its event
// images were Friday's. RedNote now posts weekend-essentials once, on the
// Saturday (phase-a.ts PLATFORM_DAY_OFFSET). Instagram keeps the repeat.
describe("REPOSTS", () => {
  it("repeats weekend-essentials the next day at 09:00 on Instagram only", () => {
    expect(REPOSTS).toEqual([
      {
        theme: "weekend-essentials",
        dayOffset: 1,
        hour: 9,
        minute: 0,
        platforms: ["instagram"],
      },
    ]);
  });

  it("never repeats a post on RedNote", () => {
    for (const r of REPOSTS) expect(r.platforms).not.toContain("rednote");
  });

  it("only repeats batch themes", () => {
    for (const r of REPOSTS) expect(BATCH_THEMES).toContain(r.theme);
  });

  it("repostFor finds the config by theme", () => {
    expect(repostFor("weekend-essentials")?.dayOffset).toBe(1);
    expect(repostFor("family")).toBeUndefined();
  });
});

describe("repostDate / repostInstant", () => {
  const r = REPOSTS[0];
  it("is the next calendar day, across a month end too", () => {
    expect(repostDate("2026-10-09", r)).toBe("2026-10-10");
    expect(repostDate("2026-10-30", r)).toBe("2026-10-31");
    expect(repostDate("2026-12-31", r)).toBe("2027-01-01");
  });
  it("is 09:00 SGT on that day", () => {
    expect(new Date(repostInstant("2026-10-09", r)).toISOString()).toBe("2026-10-10T01:00:00.000Z");
  });
});

describe("planRepost", () => {
  const rnFiles = [
    "caption.md",
    "cover.jpg",
    "event-1.jpg",
    "event-3.jpg",
    "post.json",
    "_persist.json",
    "_facts.json",
    "_render.json",
    "selection.json",
    "base.css",
    "slides/cover.html",
    "slides/event-1.html",
    "slides/event-3.html",
    "raw/event-1.jpg",
    "raw/event-3.jpg",
  ];
  const igFiles = [
    "caption.md",
    "post.json",
    "_persist.json",
    "_facts.json",
    "_render.json",
    "selection.json",
    "base.css",
    "reel/00-cover.jpg",
    "reel/01.jpg",
    "reel/02.jpg",
    "reel-2026-10-09.mp4",
    "slides/00-cover.html",
    "slides/01.html",
    "slides/02.html",
    "raw/event-2.jpg",
  ];
  const post = (platform: string) => ({
    platform,
    theme: "weekend-essentials",
    generated_at: "2026-10-02T14:00:48Z",
    title: "周末必看｜10/10-11共17场",
    text: "body",
    tags: ["新加坡"],
    hook_style: "question",
    cover: platform === "rednote" ? "cover.jpg" : "reel/00-cover.jpg",
    cover_template: "C06-photo-grid-stacked",
    images:
      platform === "rednote" ? ["event-3.jpg", "event-1.jpg"] : ["reel/01.jpg", "reel/02.jpg"],
    events: [
      {
        title: "Fri night gig",
        start_time: "2026-10-09T12:00:00+00:00",
        source_url: "https://a/1",
      },
      // 10:00, the first start a 09:00 reader can make (SLOT_LEAD_MS). Was 09:00
      // until 2026-11-13, when a start at the slot itself still counted as ahead.
      {
        title: "Sat 10am walk",
        start_time: "2026-10-10T02:00:00+00:00",
        source_url: "https://a/2",
      },
      {
        title: "Sat 4pm concert",
        start_time: "2026-10-10T08:00:00+00:00",
        source_url: "https://a/3",
      },
    ],
  });
  const at = Date.parse("2026-10-10T01:00:00Z");

  // Without past events nothing is re-rendered, so the repeat REFERENCES the
  // Friday images (owner, 2026-10-03: "do not hard copy them"): only the small
  // data files are copied and post.json points into the source folder.
  const future = (platform: string) => ({
    ...post(platform),
    events: post(platform).events.slice(1),
  });
  const SRC = "../../../2026-10-09";

  it("reference mode: copies only the data files, never an image, slide or the caption", () => {
    const p = planRepost("rednote", rnFiles, future("rednote"), "2026-10-09", at);
    expect(p.mode).toBe("reference");
    expect(p.copy.sort()).toEqual(["_facts.json", "_persist.json", "selection.json"]);
  });

  it("reference mode: images point at the source post's files", () => {
    const rn = planRepost("rednote", rnFiles, future("rednote"), "2026-10-09", at);
    expect(rn.post.images).toEqual([
      `${SRC}/rednote/weekend-essentials/event-3.jpg`,
      `${SRC}/rednote/weekend-essentials/event-1.jpg`,
    ]);
    const ig = planRepost("instagram", igFiles, future("instagram"), "2026-10-09", at);
    expect(ig.mode).toBe("reference");
    expect(ig.copy.sort()).toEqual(["_facts.json", "_persist.json", "selection.json"]);
    expect(ig.post.images).toEqual([
      `${SRC}/instagram/weekend-essentials/reel/01.jpg`,
      `${SRC}/instagram/weekend-essentials/reel/02.jpg`,
    ]);
    // the cover is the repeat's own
    expect(ig.post.cover).toBe("reel/00-cover.jpg");
  });

  it("rewrites post.json as a pending repost: same events, caption fields cleared", () => {
    const p = planRepost("rednote", rnFiles, future("rednote"), "2026-10-09", at);
    expect(p.post.repost_of).toBe("2026-10-09/rednote/weekend-essentials");
    expect(p.post._repost_pending).toBe(true);
    expect(p.post.events).toHaveLength(2);
    expect(p.post.cover).toBe("cover.jpg");
    expect(p.post.title).toBe("");
    expect(p.post.text).toBe("");
    expect(p.post.tags).toEqual([]);
    expect(p.post.cover_template).toBeNull();
    expect(p.post.hook_style).toBeUndefined();
  });

  // The Friday window starts on Friday, so a Friday-evening event is already
  // over by the Saturday slot. Dropping its slide changes every other slide's
  // printed "NN / TOTAL", so the event slides must be re-rendered — a reference
  // to Friday's pixels cannot be renumbered. Fall back to copying them.
  it("lists events that start before the repost slot", () => {
    const p = planRepost("rednote", rnFiles, post("rednote"), "2026-10-09", at);
    expect(p.pastEvents.map((e) => e.title)).toEqual(["Fri night gig"]);
  });

  // 2026-11-13 (owner's call): the repeat goes out at 09:00 and a reader needs
  // an hour to get anywhere, so an event starting before 10:00 is as gone as
  // one that already started (SLOT_LEAD_MS, shared with Phase A's
  // dropStartedBeforeSlot). 10:00 itself stays.
  it("treats an event starting within the hour after the slot as past", () => {
    const base = future("rednote");
    const withMorning = {
      ...base,
      events: [
        ...base.events,
        { title: "Sat 09:30 walk", source_url: "https://a/7", start_time: "2026-10-10T01:30:00Z" },
        { title: "Sat 10:00 class", source_url: "https://a/8", start_time: "2026-10-10T02:00:00Z" },
      ],
    };
    const p = planRepost("rednote", rnFiles, withMorning, "2026-10-09", at);
    expect(p.pastEvents.map((e) => e.title)).toEqual(["Sat 09:30 walk"]);
  });

  // 2026-10-17 batch: "Charity work at Shan You!" starts 10:30 Sat, after the
  // slot, but its Meetup page says "Registration closes 8:00 AM on Oct 24" —
  // nothing in post.json says so. `drop` lets the operator name such an event;
  // it is treated exactly like one that already started.
  it("drops events the caller names, even when they start after the slot", () => {
    const p = planRepost("rednote", rnFiles, future("rednote"), "2026-10-09", at, {
      drop: (e) => String(e.source_url).includes("a/3"),
    });
    expect(p.pastEvents.map((e) => e.title)).toEqual(["Sat 4pm concert"]);
    expect(p.mode).toBe("copy");
    expect(p.post.images).toEqual(["event-3.jpg", "event-1.jpg"]);
  });

  // 2026-10-17: every RedNote weekend-essentials post.json since 10-03 carried
  // no `start_time` on its events, so the slot check above silently passed
  // them all. An event the check cannot read must stop the repeat, not pass.
  it("refuses an event with no start_time instead of treating it as future", () => {
    const blind = {
      ...future("rednote"),
      events: [{ title: "No time", source_url: "https://a/9" }],
    };
    expect(() => planRepost("rednote", rnFiles, blind, "2026-10-09", at)).toThrow(/No time/);
  });

  it("withStartTimes fills a missing start_time from _persist.json by source_url", () => {
    const filled = withStartTimes(
      [
        { title: "A", source_url: "https://a/1?utm_source=sgtoday" },
        { title: "B", source_url: "https://a/2", start_time: "2026-10-10T08:00:00+00:00" },
      ],
      [
        {
          title: "A",
          source_url: "https://a/1?utm_source=x",
          start_time: "2026-10-10T01:00:00+00:00",
        },
      ],
    );
    expect(filled.map((e) => e.start_time)).toEqual([
      "2026-10-10T01:00:00+00:00",
      "2026-10-10T08:00:00+00:00",
    ]);
  });

  it("copy mode when an event already started: event slides and their HTML are copied", () => {
    const p = planRepost("rednote", rnFiles, post("rednote"), "2026-10-09", at);
    expect(p.mode).toBe("copy");
    expect(p.copy.sort()).toEqual(
      [
        "_facts.json",
        "_persist.json",
        "base.css",
        "event-1.jpg",
        "event-3.jpg",
        "raw/event-1.jpg",
        "raw/event-3.jpg",
        "selection.json",
        "slides/event-1.html",
        "slides/event-3.html",
      ].sort(),
    );
    expect(p.post.images).toEqual(["event-3.jpg", "event-1.jpg"]);
    const ig = planRepost("instagram", igFiles, post("instagram"), "2026-10-09", at);
    expect(ig.copy).toContain("reel/01.jpg");
    for (const f of [
      "reel/00-cover.jpg",
      "slides/00-cover.html",
      "reel-2026-10-09.mp4",
      "caption.md",
      "_render.json",
      "post.json",
    ]) {
      expect(ig.copy).not.toContain(f);
    }
  });
});

describe("repostFrames", () => {
  it("resolves a repeat's images relative to its own folder", () => {
    const dir = "/x/output/social/2026-10-10/instagram/weekend-essentials";
    expect(
      repostFrames(dir, {
        images: ["../../../2026-10-09/instagram/weekend-essentials/reel/01.jpg"],
      }),
    ).toEqual(["/x/output/social/2026-10-09/instagram/weekend-essentials/reel/01.jpg"]);
  });

  it("resolves plain local images too (copy mode, or any ordinary post)", () => {
    expect(repostFrames("/p", { images: ["event-1.jpg", "reel/02.jpg"] })).toEqual([
      "/p/event-1.jpg",
      "/p/reel/02.jpg",
    ]);
    expect(repostFrames("/p", {})).toEqual([]);
  });
});
