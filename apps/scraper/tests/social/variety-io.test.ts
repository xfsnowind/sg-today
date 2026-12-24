import { describe, it, expect, beforeEach } from "vitest";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadPostRecords, readPostRecord, readPlan } from "../../src/social/variety-io.js";

let root: string;
const put = (rel: string, data: unknown) => {
  const p = join(root, rel);
  mkdirSync(join(p, ".."), { recursive: true });
  writeFileSync(p, typeof data === "string" ? data : JSON.stringify(data));
};

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "variety-io-"));
});

const caption = `## 标题
6场本周科技活动，下班就能去

## 正文
周四晚上的工作坊最值得去。

【周四】
· 19:00 a

更多活动看 sgtoday.sg

#新加坡 #新加坡科技
`;

describe("readPostRecord", () => {
  it("reads a finished post: selection templates and cover, caption title/body/tags, post styles", () => {
    const d = "2026-10-20/rednote/tech";
    put(`${d}/post.json`, {
      platform: "rednote",
      theme: "tech",
      cover_template: "C06-photo-grid-stacked",
      title_style: "count-lead",
      body_style: "by-day",
      hook_style: "scene",
      tags: ["ignored-caption-wins"],
    });
    put(`${d}/selection.json`, {
      cover: { template: "sgtoday-swiss-color-block" },
      slides: [
        { n: 1, template: "P06-stacked-dual-tone" },
        { n: 2, template: "S13-industrial-top-text", off_pool: "only window that fits" },
      ],
    });
    put(`${d}/caption.md`, caption);
    const r = readPostRecord(join(root, d));
    expect(r).toEqual({
      date: "2026-10-20",
      platform: "rednote",
      theme: "tech",
      repost: false,
      slideTemplates: ["P06", "S13"],
      offPool: ["S13"],
      cover: "C07-swiss-color-block",
      title: "6场本周科技活动，下班就能去",
      body: expect.stringContaining("【周四】"),
      tags: ["新加坡", "新加坡科技"],
      titleStyle: "count-lead",
      bodyStyle: "by-day",
      hookStyle: "scene",
    });
  });

  it("reads sections past a heading note and CRLF line ends, up to the next heading", () => {
    const d = "2026-10-20/rednote/family";
    put(`${d}/post.json`, { platform: "rednote", theme: "family" });
    put(
      `${d}/caption.md`,
      "## 标题（20字内）\n周末带娃\n备选标题\n\n## 正文\n第一行\n#新加坡 #亲子\n\n## 备注\n#不算\n".replaceAll(
        "\n",
        "\r\n",
      ),
    );
    const r = readPostRecord(join(root, d))!;
    expect([r.title, r.body, r.tags]).toEqual([
      "周末带娃",
      "第一行\r\n#新加坡 #亲子",
      ["新加坡", "亲子"],
    ]);
  });

  it("reads an Instagram caption's tags from ## Hashtags, or from the whole caption without one", () => {
    const d = "2026-10-20/instagram/family";
    put(`${d}/post.json`, { platform: "instagram", theme: "family" });
    put(`${d}/caption.md`, "## Caption\nRide the #MRT\n\n## Hashtags\n#sg #kids\n");
    expect(readPostRecord(join(root, d))).toMatchObject({
      title: null,
      body: null,
      tags: ["sg", "kids"],
    });
    put(`${d}/caption.md`, "## Caption\nRide the #MRT\n#sg\n");
    expect(readPostRecord(join(root, d))!.tags).toEqual(["MRT", "sg"]);
  });

  it("infers the old title/body template on a post made before styles were recorded", () => {
    const d = "2026-10-16/rednote/weekend-essentials";
    put(`${d}/post.json`, {
      platform: "rednote",
      theme: "weekend-essentials",
      hook_style: "question",
    });
    put(
      `${d}/caption.md`,
      "## 标题\n周末必看｜10/17-18共17场\n\n## 正文\n17场按时间排好👇\n\n1️⃣ a\n2️⃣ b\n\n#新加坡\n",
    );
    const r = readPostRecord(join(root, d))!;
    expect(r.titleStyle).toBe("hint-bar");
    expect(r.bodyStyle).toBe("numbered");
    expect(r.hookStyle).toBe("question");
  });

  it("a repeat takes its cover from post.json — its selection.json is the source's copy", () => {
    const d = "2026-10-17/instagram/weekend-essentials";
    put(`${d}/post.json`, {
      platform: "instagram",
      theme: "weekend-essentials",
      repost_of: "2026-10-16/instagram/weekend-essentials",
      cover_template: "C03-duotone-type",
    });
    put(`${d}/selection.json`, {
      cover: { template: "C07-swiss-color-block" },
      slides: [{ n: 1, template: "P06" }],
    });
    const r = readPostRecord(join(root, d))!;
    expect(r.repost).toBe(true);
    expect(r.cover).toBe("C03-duotone-type");
    expect(r.slideTemplates).toEqual([]);
  });

  it("a Phase A placeholder counts its PLAN, so the next job in the run rotates away from it", () => {
    const d = "2026-10-21/rednote/family";
    put(`${d}/post.json`, {
      platform: "rednote",
      theme: "family",
      _placeholder: true,
      variety: {
        template_pool: ["P01", "P02"],
        cover_template: "C04-editorial-masthead",
        title_style: "question",
        body_style: "timeline",
        hook_style: "data",
      },
    });
    const r = readPostRecord(join(root, d))!;
    expect(r.slideTemplates).toEqual(["P01", "P02"]);
    expect(r.cover).toBe("C04-editorial-masthead");
    expect([r.titleStyle, r.bodyStyle, r.hookStyle]).toEqual(["question", "timeline", "data"]);
    expect(r.title).toBeNull();
  });

  it("no post.json → null", () => {
    mkdirSync(join(root, "2026-10-20/rednote/tech"), { recursive: true });
    expect(readPostRecord(join(root, "2026-10-20/rednote/tech"))).toBeNull();
  });
});

describe("loadPostRecords", () => {
  it("returns the platform's posts within the window either side of the date", () => {
    for (const [date, theme] of [
      ["2026-10-05", "a"],
      ["2026-10-06", "b"],
      ["2026-10-20", "c"],
      ["2026-11-03", "d"],
      ["2026-11-04", "e"],
    ]) {
      put(`${date}/rednote/${theme}/post.json`, { platform: "rednote", theme });
    }
    put("2026-10-20/instagram/c/post.json", { platform: "instagram", theme: "c" });
    put("2026-10-20-direct/rednote/x/post.json", { platform: "rednote", theme: "x" });
    const got = loadPostRecords(root, "rednote", "2026-10-20", 14).map(
      (r) => `${r.date} ${r.theme}`,
    );
    expect(got).toEqual(["2026-10-06 b", "2026-10-20 c", "2026-11-03 d"]);
  });

  it("a missing root is an empty history, not a crash", () => {
    expect(loadPostRecords(join(root, "nope"), "rednote", "2026-10-20", 14)).toEqual([]);
  });
});

describe("readPlan", () => {
  it("reads the variety plan from _persist.json", () => {
    put("2026-10-20/rednote/tech/_persist.json", {
      variety: { template_pool: ["P01"], cover_template: "C03-duotone-type" },
    });
    expect(readPlan(join(root, "2026-10-20/rednote/tech"))?.template_pool).toEqual(["P01"]);
  });
  it("null when the post predates it", () => {
    put("2026-10-20/rednote/tech/_persist.json", { events: [] });
    expect(readPlan(join(root, "2026-10-20/rednote/tech"))).toBeNull();
  });
});
