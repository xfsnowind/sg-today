import { describe, it, expect } from "vitest";
import { readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import {
  BODY_STYLES,
  COVER_TEMPLATES,
  HOOK_STYLES,
  SLIDE_TEMPLATES,
  TITLE_STYLES,
  checkVariety,
  coverKey,
  inferBodyStyle,
  inferTitleStyle,
  planVariety,
  slideCode,
  titleShape,
  type PostRecord,
} from "../../src/social/variety.js";

// Xiaohongshu's permanent account warning of 2026-10-18 (账号审核详情) named
// three behaviours, two of them this module exists for: "长期使用相似套路发文 —
// 封面、标题、正文都像套用同一模板", and (via the Saturday repeat) "仅对素材做少量
// 修改". Every RN title that week was "{主题词}｜N场", 32/69 captions said
// "按时间排好👇", and 11 of the 30 slide templates carried 60% of all slides.

const rec = (over: Partial<PostRecord>): PostRecord => ({
  date: "2026-10-20",
  platform: "rednote",
  theme: "tech",
  repost: false,
  slideTemplates: [],
  offPool: [],
  cover: null,
  title: null,
  body: null,
  tags: [],
  titleStyle: null,
  bodyStyle: null,
  hookStyle: null,
  ...over,
});

const THUMBS = join(
  fileURLToPath(new URL(".", import.meta.url)),
  "../../../../.agents/skills/sg-today/_shared/template-thumbs",
);

describe("template catalogue", () => {
  it("SLIDE_TEMPLATES is exactly the P/S thumbnails on disk", () => {
    const onDisk = readdirSync(THUMBS)
      .filter((f) => /^[PS]\d{2}-/.test(f))
      .map((f) => f.slice(0, 3))
      .sort();
    expect([...SLIDE_TEMPLATES].sort()).toEqual(onDisk);
    expect(SLIDE_TEMPLATES).toHaveLength(30);
  });

  it("every cover template has a thumbnail or is C02 (described, not drawn)", () => {
    const thumbs = readdirSync(THUMBS).filter((f) => f.startsWith("sgtoday-"));
    expect(thumbs).toHaveLength(COVER_TEMPLATES.length - 1);
    expect(COVER_TEMPLATES).toContain("C02-grid-overlay");
  });

  it("slideCode normalises a template slug to its code", () => {
    expect(slideCode("P06-stacked-dual-tone")).toBe("P06");
    expect(slideCode("S13")).toBe("S13");
    expect(slideCode("sgtoday-photo-grid")).toBeNull();
  });

  it("coverKey maps a thumbnail name to the cover_template it draws", () => {
    expect(coverKey("sgtoday-photo-grid")).toBe("C06-photo-grid-stacked");
    expect(coverKey("sgtoday-swiss-color-block")).toBe("C07-swiss-color-block");
    expect(coverKey("C02-grid-overlay")).toBe("C02-grid-overlay");
    expect(coverKey("C05")).toBe("C05-programme-listing");
    expect(coverKey("whatever")).toBeNull();
  });
});

describe("titleShape", () => {
  const hints = ["周末必看", "下周值得期待", "本周科技活动", "亲子活动推荐"];
  it("collapses the theme words, numbers and dates — what is left is the template", () => {
    expect(titleShape("周末必看｜10/17-18共17场", hints)).toBe("H｜#");
    expect(titleShape("下周值得期待｜10/19-24共17场", hints)).toBe("H｜#");
    expect(titleShape("本周科技活动｜5场", hints)).toBe("H｜#");
    expect(titleShape("亲子活动推荐｜17场全免费", hints)).toBe("H｜#");
  });
  it("tells a different structure apart", () => {
    expect(titleShape("周末必看17场｜今天就能出门", hints)).toBe("H#｜");
    expect(titleShape("17场周末必看，今天就出门", hints)).toBe("#H，");
    expect(titleShape("周末去哪？周末必看这些", hints)).toBe("？H");
  });
  it("treats ASCII and full-width separators alike", () => {
    expect(titleShape("周末必看|17场", hints)).toBe(titleShape("周末必看｜17场", hints));
  });
});

describe("inferTitleStyle / inferBodyStyle (posts made before styles were recorded)", () => {
  it("a title that is the theme words then a bar is hint-bar", () => {
    expect(inferTitleStyle("周末必看｜10/17-18共17场", "周末必看")).toBe("hint-bar");
    expect(inferTitleStyle("17场周末必看，今天就出门", "周末必看")).toBeNull();
  });
  it("a body with keycap numbers is numbered", () => {
    expect(inferBodyStyle("开头👇\n\n1️⃣ 09:00 a\n2️⃣ 10:00 b")).toBe("numbered");
    expect(inferBodyStyle("开头\n\n【周六】\n· 09:00 a")).toBeNull();
  });
});

describe("planVariety", () => {
  const ranked = [
    "C06-photo-grid-stacked",
    "C07-swiss-color-block",
    "C04-editorial-masthead",
    "C02-grid-overlay",
    "C05-programme-listing",
    "C03-duotone-type",
  ];
  const base = {
    date: "2026-10-20",
    platform: "rednote" as const,
    theme: "tech",
    eventCount: 6,
    coverRanked: ranked,
  };

  it("with no history, takes the catalogue in order", () => {
    const p = planVariety({ ...base, history: [] });
    expect(p.template_pool).toEqual(SLIDE_TEMPLATES.slice(0, 11));
    expect(p.cover_template).toBe("C06-photo-grid-stacked");
    expect(p.title_style).toBe(TITLE_STYLES[0].key);
    expect(p.body_style).toBe(BODY_STYLES[0].key);
    expect(p.hook_style).toBe(HOOK_STYLES[0].key);
  });

  it("pool = event count + slack, capped at the whole library", () => {
    expect(planVariety({ ...base, eventCount: 17, history: [] }).template_pool).toHaveLength(22);
    expect(planVariety({ ...base, eventCount: 40, history: [] }).template_pool).toHaveLength(30);
  });

  it("puts the least-used templates first, so the library rotates across posts", () => {
    const used = SLIDE_TEMPLATES.slice(0, 20);
    const p = planVariety({
      ...base,
      history: [rec({ date: "2026-10-19", theme: "week-preview", slideTemplates: used })],
    });
    // The 10 never-used ones lead, then the oldest-used of the rest.
    expect(p.template_pool.slice(0, 10)).toEqual(SLIDE_TEMPLATES.slice(20));
    expect(p.template_pool.slice(0, 10).some((t) => used.includes(t))).toBe(false);
  });

  it("the template used longest ago comes first", () => {
    const p = planVariety({
      ...base,
      eventCount: 1,
      history: [
        rec({ date: "2026-10-19", theme: "a", slideTemplates: SLIDE_TEMPLATES.slice(0, 15) }),
        rec({ date: "2026-10-10", theme: "b", slideTemplates: SLIDE_TEMPLATES.slice(15) }),
      ],
    });
    expect(p.template_pool[0]).toBe(SLIDE_TEMPLATES[15]);
  });

  it("consecutive posts get different templates even when the history is lopsided", () => {
    // Regression: least-used-first gave the history's 4 rarest templates to all
    // 7 posts of a simulated week. Recency must win over count.
    const heavy = SLIDE_TEMPLATES.slice(4);
    const history = Array.from({ length: 6 }, (_, i) =>
      rec({ date: `2026-10-0${i + 1}`, theme: `t${i}`, slideTemplates: heavy }),
    );
    const a = planVariety({ ...base, date: "2026-10-12", eventCount: 17, history });
    history.push(rec({ date: "2026-10-12", theme: "a", slideTemplates: a.template_pool }));
    const b = planVariety({ ...base, date: "2026-10-13", theme: "b", eventCount: 17, history });
    expect(a.template_pool.slice(0, 4)).toEqual(SLIDE_TEMPLATES.slice(0, 4));
    expect(b.template_pool.slice(0, 8).some((t) => a.template_pool.includes(t))).toBe(false);
  });

  it("only counts the same platform, inside the window", () => {
    const p = planVariety({
      ...base,
      history: [
        rec({ platform: "instagram", slideTemplates: SLIDE_TEMPLATES.slice(0, 11) }),
        rec({ date: "2026-09-01", slideTemplates: SLIDE_TEMPLATES.slice(0, 11) }),
      ],
    });
    expect(p.template_pool).toEqual(SLIDE_TEMPLATES.slice(0, 11));
  });

  it("never gives a cover the adjacent day already has (the old de-collision)", () => {
    const p = planVariety({
      ...base,
      history: [rec({ date: "2026-10-19", theme: "week-preview", cover: ranked[0] })],
    });
    expect(p.cover_template).not.toBe(ranked[0]);
  });

  it("never gives a theme last week's cover", () => {
    const p = planVariety({
      ...base,
      history: [rec({ date: "2026-10-13", theme: "tech", cover: ranked[0] })],
    });
    expect(p.cover_template).not.toBe(ranked[0]);
  });

  it("prefers the least-recently-used allowed cover over the best-ranked one", () => {
    const p = planVariety({
      ...base,
      history: [
        rec({ date: "2026-10-12", theme: "x", cover: "C06-photo-grid-stacked" }),
        rec({ date: "2026-10-14", theme: "y", cover: "C07-swiss-color-block" }),
        rec({ date: "2026-10-16", theme: "z", cover: "C04-editorial-masthead" }),
      ],
    });
    expect(p.cover_template).toBe("C02-grid-overlay");
  });

  it("only offers covers the signals allow", () => {
    const p = planVariety({ ...base, coverRanked: ["C05-programme-listing"], history: [] });
    expect(p.cover_template).toBe("C05-programme-listing");
  });

  it("rotates the title, body and hook styles away from the recent ones", () => {
    const p = planVariety({
      ...base,
      history: [
        rec({
          date: "2026-10-19",
          titleStyle: TITLE_STYLES[0].key,
          bodyStyle: BODY_STYLES[0].key,
          hookStyle: HOOK_STYLES[0].key,
        }),
      ],
    });
    expect(p.title_style).toBe(TITLE_STYLES[1].key);
    expect(p.body_style).toBe(BODY_STYLES[1].key);
    expect(p.hook_style).toBe(HOOK_STYLES[1].key);
  });

  it("instagram gets visual rotation only — its captions have no title/body template", () => {
    const p = planVariety({ ...base, platform: "instagram", history: [] });
    expect(p.title_style).toBeUndefined();
    expect(p.body_style).toBeUndefined();
    expect(p.template_pool).toHaveLength(11);
  });
});

describe("checkVariety", () => {
  const plan = {
    template_pool: ["P01", "P02", "P03", "S01"],
    cover_template: "C04-editorial-masthead",
    title_style: "count-lead",
    body_style: "by-day",
    hook_style: "scene",
  };
  const body = (s: string) => `${s}\n\n#新加坡 #新加坡科技`;
  const good = rec({
    slideTemplates: ["P01", "P02", "S01"],
    cover: "C04-editorial-masthead",
    title: "6场本周科技活动，下班就能去",
    body: body(
      "周四晚上的 AI 代理工作坊最值得去。\n\n【周四】\n· 19:00 a\n\n更多活动看 sgtoday.sg",
    ),
    tags: ["新加坡", "新加坡科技"],
    titleStyle: "count-lead",
    bodyStyle: "by-day",
    hookStyle: "scene",
  });
  const hint = "本周科技活动";

  it("passes a post that follows its plan and differs from its neighbours", () => {
    expect(checkVariety(good, plan, [], hint)).toEqual([]);
  });

  it("fails a slide template used twice in one post", () => {
    const errs = checkVariety({ ...good, slideTemplates: ["P01", "P01", "S01"] }, plan, [], hint);
    expect(errs.join("\n")).toMatch(/P01 used 2×/);
  });

  it("fails a template outside the pool unless selection.json says why", () => {
    const off = { ...good, slideTemplates: ["P01", "P02", "S14"] };
    expect(checkVariety(off, plan, [], hint).join("\n")).toMatch(
      /S14 is not in this post's template_pool/,
    );
    expect(checkVariety({ ...off, offPool: ["S14"] }, plan, [], hint)).toEqual([]);
  });

  it("fails a cover an adjacent-day post on the same platform also has", () => {
    const n = rec({ date: "2026-10-21", theme: "family", cover: "C04-editorial-masthead" });
    expect(checkVariety(good, plan, [n], hint).join("\n")).toMatch(
      /cover C04-editorial-masthead .* 2026-10-21/,
    );
  });

  it("fails a cover the same theme used last week", () => {
    const n = rec({ date: "2026-10-13", theme: "tech", cover: "C04-editorial-masthead" });
    expect(checkVariety(good, plan, [n], hint).join("\n")).toMatch(/same theme/);
  });

  it("fails a title with the same shape as a post 2 days either side", () => {
    const n = rec({
      date: "2026-10-18",
      theme: "next-week",
      title: "17场下周值得期待，周一就开始",
    });
    expect(checkVariety(good, plan, [n], hint).join("\n")).toMatch(/title shape "#H，"/);
    // Six styles cannot cover seven posts a week; 3+ days apart is allowed.
    expect(checkVariety(good, plan, [{ ...n, date: "2026-10-17" }], hint)).toEqual([]);
  });

  it("fails a title without the theme's own words (direct-design §3)", () => {
    expect(
      checkVariety({ ...good, title: "6场科技活动，下班去" }, plan, [], hint).join("\n"),
    ).toMatch(/does not contain the theme words "本周科技活动"/);
  });

  it("fails the burned stock phrases", () => {
    const b = body(
      "这周5场科技活动按时间排好👇\n\n【周四】\n· 19:00 a\n\n收藏起来照着走～更多看 sgtoday.sg",
    );
    const errs = checkVariety({ ...good, body: b }, plan, [], hint).join("\n");
    expect(errs).toMatch(/排好/);
    expect(errs).toMatch(/收藏起来照着走/);
  });

  it("does not mistake 安排好 for the burned 排好", () => {
    const b = body(
      "周末安排好了吗？AI 代理工作坊最值得去。\n\n【周四】\n· 19:00 a\n\n更多活动看 sgtoday.sg",
    );
    expect(checkVariety({ ...good, body: b }, plan, [], hint)).toEqual([]);
  });

  it("fails an opening line or a closing line copied from a post that week", () => {
    const n = rec({
      date: "2026-10-19",
      theme: "week-preview",
      body: body("这周新加坡17场活动值得去。\n\n1️⃣ a\n\n更多活动看 sgtoday.sg"),
    });
    const errs = checkVariety(good, plan, [n], hint).join("\n");
    expect(errs).toMatch(/closing line .* 2026-10-19/);
    // A URL on RedNote is an error of caption-lint: the advice asked for one (#885).
    expect(errs).not.toContain("sgtoday.sg");
  });

  it("fails more than 6 tags shared with a post 2 days either side", () => {
    const tags = ["a", "b", "c", "d", "e", "f", "g", "h"];
    const n = rec({ date: "2026-10-21", theme: "family", tags });
    expect(checkVariety({ ...good, tags }, plan, [n], hint).join("\n")).toMatch(/8 tags shared/);
    expect(checkVariety({ ...good, tags }, plan, [{ ...n, date: "2026-10-24" }], hint)).toEqual([]);
  });

  it("fails a missing or wrong body_style, and one the adjacent day already used", () => {
    expect(checkVariety({ ...good, bodyStyle: null }, plan, [], hint).join("\n")).toMatch(
      /body_style missing/,
    );
    expect(checkVariety({ ...good, bodyStyle: "numbered" }, plan, [], hint).join("\n")).toMatch(
      /body_style "numbered" but the body has no 1️⃣/,
    );
    const n = rec({ date: "2026-10-21", theme: "family", bodyStyle: "by-day" });
    expect(checkVariety(good, plan, [n], hint).join("\n")).toMatch(
      /body_style "by-day" .* 2026-10-21/,
    );
  });

  it("checks only the visual rules on instagram", () => {
    const ig = {
      ...good,
      platform: "instagram" as const,
      title: null,
      body: null,
      bodyStyle: null,
    };
    expect(
      checkVariety(
        ig,
        { template_pool: plan.template_pool, cover_template: plan.cover_template },
        [],
        "x",
      ),
    ).toEqual([]);
  });

  it("skips the slide rules on a repeat (its slides are its source's), not the cover", () => {
    const repeat = { ...good, platform: "instagram" as const, repost: true, slideTemplates: [] };
    const friday = rec({
      platform: "instagram",
      date: "2026-10-19",
      theme: "weekend-essentials",
      cover: good.cover,
    });
    expect(checkVariety(repeat, null, [friday], hint).join("\n")).toMatch(/cover/);
    expect(checkVariety({ ...repeat, cover: "C03-duotone-type" }, null, [friday], hint)).toEqual(
      [],
    );
  });

  it("without a plan (a post made before 2026-10-18) checks only what it can", () => {
    expect(checkVariety({ ...good, titleStyle: null, bodyStyle: null }, null, [], hint)).toEqual(
      [],
    );
  });

  it("ignores neighbours on the other platform", () => {
    const n = rec({ platform: "instagram", date: "2026-10-21", cover: "C04-editorial-masthead" });
    expect(checkVariety(good, plan, [n], hint)).toEqual([]);
  });
});
