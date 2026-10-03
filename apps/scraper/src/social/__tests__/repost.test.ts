import { describe, it, expect } from "vitest";
import { REPOSTS, repostFor, repostDate, repostInstant, planRepost } from "../repost.js";
import { BATCH_THEMES } from "../types.js";

// Owner's call 2026-10-03: the Friday weekend-essentials post repeats on
// Saturday 09:00 SGT on Instagram and RedNote, as its own post from the Saturday
// publish-date folder — same event slides, new cover, new caption.
describe("REPOSTS", () => {
  it("repeats weekend-essentials the next day at 09:00 on IG and RedNote", () => {
    expect(REPOSTS).toEqual([
      {
        theme: "weekend-essentials",
        dayOffset: 1,
        hour: 9,
        minute: 0,
        platforms: ["rednote", "instagram"],
      },
    ]);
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
      { title: "Sat 9am walk", start_time: "2026-10-10T01:00:00+00:00", source_url: "https://a/2" },
      {
        title: "Sat 4pm concert",
        start_time: "2026-10-10T08:00:00+00:00",
        source_url: "https://a/3",
      },
    ],
  });
  const at = Date.parse("2026-10-10T01:00:00Z");

  it("copies the event slides and the post's data, never the cover, caption or render output", () => {
    const p = planRepost("rednote", rnFiles, post("rednote"), "2026-10-09", at);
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
    for (const f of ["caption.md", "cover.jpg", "slides/cover.html", "_render.json", "post.json"]) {
      expect(p.copy).not.toContain(f);
    }
  });

  it("on Instagram also leaves out the reel cover frame and the Friday mp4", () => {
    const p = planRepost("instagram", igFiles, post("instagram"), "2026-10-09", at);
    expect(p.copy).toContain("reel/01.jpg");
    expect(p.copy).toContain("slides/02.html");
    for (const f of [
      "reel/00-cover.jpg",
      "slides/00-cover.html",
      "reel-2026-10-09.mp4",
      "caption.md",
    ]) {
      expect(p.copy).not.toContain(f);
    }
  });

  it("rewrites post.json as a pending repost: same events and images, caption fields cleared", () => {
    const p = planRepost("rednote", rnFiles, post("rednote"), "2026-10-09", at);
    expect(p.post.repost_of).toBe("2026-10-09/rednote/weekend-essentials");
    expect(p.post._repost_pending).toBe(true);
    expect(p.post.events).toHaveLength(3);
    expect(p.post.images).toEqual(["event-3.jpg", "event-1.jpg"]);
    expect(p.post.cover).toBe("cover.jpg");
    expect(p.post.title).toBe("");
    expect(p.post.text).toBe("");
    expect(p.post.tags).toEqual([]);
    expect(p.post.cover_template).toBeNull();
    expect(p.post.hook_style).toBeUndefined();
  });

  // The Friday window starts on Friday, so a Friday-evening event is already
  // over by the Saturday slot; the designer must drop its slide.
  it("lists events that start before the repost slot", () => {
    const p = planRepost("rednote", rnFiles, post("rednote"), "2026-10-09", at);
    expect(p.pastEvents.map((e) => e.title)).toEqual(["Fri night gig"]);
  });
});
