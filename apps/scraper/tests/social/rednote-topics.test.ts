import { describe, it, expect } from "vitest";
import {
  RN_TOPICS,
  RN_TOPIC_MIN_VIEWS,
  parseTopicViews,
  pickTopicRow,
  rednoteTagProblems,
} from "../../src/social/rednote-topics.js";

// 2026-11-20: the owner found RedNote posts carrying low-traffic or brand-new
// 话题. Two causes, both measured that night in the composer:
//  1. The dropdown shows "#tag | 新建话题" the moment the name is typed and the
//     server's real rows (with 浏览 counts) arrive later. The picker matched the
//     first row whose NAME equalled the tag, so it could click the placeholder —
//     e.g. #新加坡演唱会 looked like 新建话题 at 1s and 6658.8万浏览 at 8s.
//  2. The tag palette itself carried dead topics: #新加坡本周 had 868 浏览 (and
//     an id minted in 2026, very likely by this account), #新加坡周五 4.7万.
describe("parseTopicViews", () => {
  it("reads 万 / 亿 / plain counts", () => {
    expect(parseTopicViews("2239.9万浏览")).toBe(22_399_000);
    expect(parseTopicViews("74.4亿浏览")).toBe(7_440_000_000);
    expect(parseTopicViews("1亿浏览")).toBe(100_000_000);
    expect(parseTopicViews("868浏览")).toBe(868);
    expect(parseTopicViews("0浏览")).toBe(0);
  });

  it("returns null for the 新建话题 placeholder and anything else", () => {
    expect(parseTopicViews("新建话题")).toBeNull();
    expect(parseTopicViews("")).toBeNull();
  });
});

describe("pickTopicRow", () => {
  const rows = (...r: [string, string][]) => r.map(([name, sub]) => ({ name, sub }));

  it("never picks the 新建话题 placeholder, even when its name matches exactly", () => {
    expect(
      pickTopicRow(rows(["#新加坡演唱会", "新建话题"], ["#新加坡", "74.4亿浏览"]), "新加坡演唱会"),
    ).toBeNull();
  });

  it("picks the exact real row once the server rows have arrived", () => {
    const r = rows(["#新加坡演唱会", "6658.8万浏览"], ["#新加坡演唱会约妆", "93万浏览"]);
    expect(pickTopicRow(r, "新加坡演唱会")).toBe(0);
  });

  it("matches the exact name, not a prefix-ranked neighbour", () => {
    // #新加坡程序员's list opens on #新加坡程序 (4242浏览).
    const r = rows(["#新加坡程序", "4242浏览"], ["#新加坡程序员", "167万浏览"]);
    expect(pickTopicRow(r, "新加坡程序员")).toBe(1);
  });

  it("refuses an exact real row under the 10万 floor", () => {
    expect(pickTopicRow(rows(["#新加坡本周", "868浏览"]), "新加坡本周")).toBeNull();
    expect(pickTopicRow(rows(["#新加坡周五", "4.7万浏览"]), "新加坡周五")).toBeNull();
    expect(pickTopicRow(rows(["#新加坡下班去哪", "11.5万浏览"]), "新加坡下班去哪")).toBe(0);
  });
});

describe("RN_TOPICS — the measured table", () => {
  it("every usable entry is at or above the floor", () => {
    for (const [name, t] of Object.entries(RN_TOPICS)) {
      if (!t.use) expect(t.views, name).toBeGreaterThanOrEqual(RN_TOPIC_MIN_VIEWS);
    }
  });

  it("every redirect points at a usable entry", () => {
    for (const [name, t] of Object.entries(RN_TOPICS)) {
      if (t.use) {
        const target = RN_TOPICS[t.use];
        expect(target, `${name} → ${t.use}`).toBeDefined();
        expect(target.use, `${t.use} must not redirect again`).toBeUndefined();
        expect(target.views).toBeGreaterThanOrEqual(RN_TOPIC_MIN_VIEWS);
      }
    }
  });

  it("the floor is 10万 (owner, 2026-11-20)", () => {
    expect(RN_TOPIC_MIN_VIEWS).toBe(100_000);
  });
});

describe("rednoteTagProblems", () => {
  it("accepts measured topics above the floor", () => {
    expect(rednoteTagProblems(["新加坡活动", "新加坡演唱会", "BABYMONSTER"])).toEqual([]);
  });

  it("rejects a dead topic and names its views and the replacement", () => {
    const p = rednoteTagProblems(["新加坡本周"]);
    expect(p).toHaveLength(1);
    expect(p[0]).toMatch(/#新加坡本周/);
    expect(p[0]).toMatch(/868/);
    expect(p[0]).toMatch(/#新加坡/);
  });

  it("rejects a topic that has a busier same-meaning spelling", () => {
    const p = rednoteTagProblems(["新加坡下班去哪"]);
    expect(p[0]).toMatch(/#新加坡下班去哪里/);
  });

  it("rejects an unmeasured topic — it may not exist and would be created new", () => {
    const p = rednoteTagProblems(["新加坡某个没人用的话题"]);
    expect(p[0]).toMatch(/unmeasured/);
  });

  it("accepts tags written with or without the leading #", () => {
    expect(rednoteTagProblems(["#新加坡活动"])).toEqual([]);
  });
});
