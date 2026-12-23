/**
 * Caption length rules must be MEASURED, not merely written down.
 *
 * 2026-08-26 audit of the last 28 generated caption files found 10 violations of
 * limits the skills already stated — including EVERY Instagram caption, whose
 * posted body ran 436-1395 chars against a documented "200-500". Nothing had
 * ever flagged one:
 *
 *   - the numbers lived in three different SKILL.md files, some as prose
 *     ("~250 words") rather than bounds;
 *   - Phase D's audit scores six VISUAL axes and never counts a character;
 *   - the final verify step asks a human to "read each caption", which is how a
 *     7/24 violation rate survived unnoticed.
 *
 * Character counts are computable facts. They belong in a deterministic check,
 * not in a prompt the model is asked to police itself against.
 *
 * The Instagram case also showed a rule can be WRONG rather than the output:
 * a 500-char cap is unreachable when the same skill mandates 9 event slides each
 * needing a caption line. Limits here are set from what the platform actually
 * enforces (IG 2200 chars / 30 tags) and what the format needs.
 */
import { describe, expect, it } from "vitest";
import { lintCaption, PLATFORM_LIMITS, RN_NO_URL_FROM } from "../../src/social/caption-lint.js";

describe("lintCaption — instagram", () => {
  const body = (n: number) => "x".repeat(n);
  const file = (b: string, tags = 10) =>
    `## Caption\n\n${b}\n\n## Hashtags\n\n${Array.from({ length: tags }, (_, i) => `#t${i}`).join(" ")}\n`;

  it("accepts a caption inside the real bounds", () => {
    expect(lintCaption("instagram", file(body(420)))).toEqual([]);
  });

  it("rejects a body over the 500-char editorial cap", () => {
    // 500 is an owner UX decision, not Instagram's 2200 ceiling: a wall of text
    // past the "more" fold costs more than the extra detail gains.
    const errs = lintCaption("instagram", file(body(900)));
    expect(errs.some((e) => /body/.test(e) && /900/.test(e))).toBe(true);
  });

  it("rejects a body too short to carry the mandated event list", () => {
    const errs = lintCaption("instagram", file(body(90)));
    expect(errs.some((e) => /body/.test(e))).toBe(true);
  });

  it("rejects more than 30 hashtags — Instagram refuses to publish", () => {
    const errs = lintCaption("instagram", file(body(420), 31));
    expect(errs.some((e) => /hashtag/i.test(e))).toBe(true);
  });

  it("reports the missing section rather than silently passing", () => {
    const errs = lintCaption("instagram", "no sections here");
    expect(errs.some((e) => /Caption/.test(e))).toBe(true);
  });
});

describe("lintCaption — rednote", () => {
  // Since 2026-11-20 every RedNote tag must be a MEASURED 话题 (rednote-topics.ts),
  // so the fixture uses real ones instead of placeholder #标签N.
  const REAL = [
    "新加坡活动",
    "新加坡生活",
    "新加坡免费",
    "新加坡图书馆",
    "新加坡攻略",
    "新加坡留学生",
    "新加坡新移民",
    "新加坡周末好去处",
    "周末去哪玩",
    "今天做什么",
    "新加坡亲子",
  ];
  const f = (title: string, bodyLen: number, tags = 8) =>
    `## 标题\n\n${title}\n\n## 正文\n\n${"字".repeat(bodyLen)}\n\n${REAL.slice(0, tags)
      .map((t) => `#${t}`)
      .join(" ")}\n`;

  it("accepts a well-formed Chinese post", () => {
    expect(lintCaption("rednote", f("新加坡本周末好去处", 700))).toEqual([]);
  });

  it("rejects a title over Xiaohongshu's 20-char cap", () => {
    const errs = lintCaption(
      "rednote",
      f("这个标题实在是太长了完全超过了小红书的标题上限限制", 700),
    );
    expect(errs.some((e) => /title/i.test(e))).toBe(true);
  });

  it("rejects more than 10 tags", () => {
    const errs = lintCaption("rednote", f("正常标题", 700, 11));
    expect(errs.some((e) => /tag/i.test(e))).toBe(true);
  });

  // 2026-11-20: #新加坡本周 (868 浏览) came from the skill's own palette.
  it("rejects a 话题 under the 10万 floor and names the replacement", () => {
    const errs = lintCaption(
      "rednote",
      `## 标题\n\n标题\n\n## 正文\n\n${"字".repeat(700)}\n\n#新加坡活动 #新加坡本周\n`,
    );
    expect(errs.some((e) => /#新加坡本周/.test(e) && /868/.test(e))).toBe(true);
  });

  it("rejects an unmeasured 话题", () => {
    const errs = lintCaption(
      "rednote",
      `## 标题\n\n标题\n\n## 正文\n\n${"字".repeat(700)}\n\n#新加坡活动 #完全没测过的话题\n`,
    );
    expect(errs.some((e) => /unmeasured/.test(e))).toBe(true);
  });

  it("instagram tags are not held to the RedNote topic table", () => {
    const ig = `## Caption\n\n${"x".repeat(420)}\n\n## Hashtags\n\n#SGToday #新加坡本周\n`;
    expect(lintCaption("instagram", ig).some((e) => /新加坡本周/.test(e))).toBe(false);
  });

  it("rejects #SGToday — zero search volume in the Chinese index", () => {
    const errs = lintCaption(
      "rednote",
      `## 标题\n\n标题\n\n## 正文\n\n${"字".repeat(700)}\n\n#SGToday\n`,
    );
    expect(errs.some((e) => /SGToday/.test(e))).toBe(true);
  });

  // Owner's rule, 2026-10-22: Xiaohongshu restricted a note for 网址/站外 links,
  // so a RedNote caption carries no URL and no sgtoday.sg — the closing CTA the
  // skill asked for until #132 included.
  for (const closing of [
    "收藏这篇，周末照着排～更多活动看 sgtoday.sg",
    "购票链接 https://www.sistic.com.sg/events/abc",
    "报名在 www.meetup.com",
    "收藏这篇～sgtoday.sg",
  ]) {
    it(`rejects a link in the caption and quotes its line: ${closing}`, () => {
      const errs = lintCaption(
        "rednote",
        f("新加坡本周末好去处", 700).replace("\n\n#新加坡活动", `\n${closing}\n\n#新加坡活动`),
      );
      expect(errs.filter((e) => /url/i.test(e))).toEqual([`url in caption: "${closing}"`]);
    });
  }

  for (const closing of ["报名 lu.ma/sg-ai-night", "购票 bit.ly/3xYz"]) {
    it(`rejects a short link or a non-.sg/.com host: ${closing}`, () => {
      const errs = lintCaption(
        "rednote",
        f("新加坡本周末好去处", 700).replace("\n\n#新加坡活动", `\n${closing}\n\n#新加坡活动`),
      );
      expect(errs.filter((e) => /url/i.test(e))).toEqual([`url in caption: "${closing}"`]);
    });
  }

  it("does not read a time, price, volume or date with a dot as a link", () => {
    const body =
      "7.30pm 开场 · S$12.50 · Vol.2 · 3.5小时 · No.1 · 2026.12.25 · $9.90 · 10 a.m. 入场";
    const errs = lintCaption(
      "rednote",
      f("新加坡本周末好去处", 650).replace("\n\n#新加坡活动", `\n${body}\n\n#新加坡活动`),
    );
    expect(errs).toEqual([]);
  });

  // The rule dates from the 2026-10-22 restriction; the first batch written
  // without the CTA is 2026-10-24. Captions dated before it are history, and an
  // all-dates caption-lint run must not fail on them.
  const withCta = () =>
    f("新加坡本周末好去处", 700).replace("\n\n#新加坡活动", "\n详情 👉 sgtoday.sg\n\n#新加坡活动");
  it(`does not URL-check a caption dated before ${RN_NO_URL_FROM}`, () => {
    expect(RN_NO_URL_FROM).toBe("2026-10-24");
    expect(lintCaption("rednote", withCta(), "2026-10-23")).toEqual([]);
  });
  it(`URL-checks a caption dated ${RN_NO_URL_FROM} or later, and an undated one`, () => {
    const want = ['url in caption: "详情 👉 sgtoday.sg"'];
    expect(lintCaption("rednote", withCta(), "2026-10-24").filter((e) => /url/.test(e))).toEqual(
      want,
    );
    expect(lintCaption("rednote", withCta()).filter((e) => /url/.test(e))).toEqual(want);
  });

  it("rejects a link in the title too", () => {
    const errs = lintCaption("rednote", f("sgtoday.sg 本周末", 700));
    expect(errs.filter((e) => /url/i.test(e))).toEqual(['url in caption: "sgtoday.sg 本周末"']);
  });

  it("leaves Instagram's sgtoday.sg CTA alone", () => {
    const ig = `## Caption\n\n${"x".repeat(400)} More at sgtoday.sg\n\n## Hashtags\n\n#sg\n`;
    expect(lintCaption("instagram", ig)).toEqual([]);
  });
});

describe("lintCaption — threads", () => {
  it("enforces the 500-char HARD per-post limit on the main post", () => {
    // Threads silently disables "Add to thread" past 500c, which breaks the
    // publish skill's chaining loop — so this is a hard failure, not style.
    const errs = lintCaption(
      "threads",
      `## Threads post\n\n**Main thread:**\n${"x".repeat(560)}\n`,
    );
    expect(errs.some((e) => /500/.test(e))).toBe(true);
  });

  it("enforces 500 chars on each reply variant individually", () => {
    const t = `## Threads post\n\n**Main thread:**\nshort\n\n## Reply-bait variants\n\n**Variant 1 (curiosity):**\n${"y".repeat(560)}\n`;
    expect(lintCaption("threads", t).some((e) => /Variant 1/.test(e))).toBe(true);
  });

  // The skills and parse_caption.py label variants with letters ("Variant A
  // (curiosity)"). The lint only matched digits, so on every real caption the
  // per-variant 500 cap was never checked (found 2026-10-01).
  it("caps a letter-labelled Threads variant too", () => {
    const t = `## Threads post\n\n**Main thread:**\nshort\n\n**Reply-bait variants:**\n\n**Variant A (curiosity):**\n${"y".repeat(560)}\n\n**Variant B (practical):**\nok\n`;
    const errs = lintCaption("threads", t);
    expect(errs.some((e) => /Variant A 560 chars/.test(e))).toBe(true);
    expect(errs.some((e) => /Variant B/.test(e))).toBe(false);
  });

  it("matches a heading that carries a parenthetical note", () => {
    // Files written before 2026-06 use
    // `## Threads post (text-only, conversational, <=500 chars)`. An exact-match
    // heading regex reported 6 such files as "missing section" — a linter bug
    // that would have read as 6 broken captions.
    const t = `## Threads post (text-only, conversational, \u2264500 chars)\n\n**Main thread:**\n${"x".repeat(300)}\n`;
    expect(lintCaption("threads", t)).toEqual([]);
  });

  it("accepts a compliant thread", () => {
    const t = `## Threads post\n\n**Main thread:**\n${"x".repeat(300)}\n\n## Reply-bait variants\n\n**Variant 1 (practical):**\n${"y".repeat(200)}\n`;
    expect(lintCaption("threads", t)).toEqual([]);
  });
});

describe("lintCaption — facebook", () => {
  // Real Page posts run 1300-1800 chars; the fixture must clear bodyMin or the
  // assertion tests the fixture rather than the hook rule.
  const fb = (hook: string, rest = "b".repeat(300)) =>
    `## Page post\n\n**Body (Page post):**\n${hook}\n${rest}\n\n## Group post\n\n**Body (Group post):**\nrewritten softer variant\n`;

  it("rejects a hook outside 60-80 chars", () => {
    // The hook is what shows above the fold; 198 chars was shipped on 2026-08-26.
    expect(lintCaption("facebook", fb("y".repeat(198))).some((e) => /hook/i.test(e))).toBe(true);
  });

  it("accepts a hook in range", () => {
    expect(lintCaption("facebook", fb("y".repeat(70)))).toEqual([]);
  });

  it("requires the Group post variant — FB groups enforce no-spam", () => {
    const errs = lintCaption(
      "facebook",
      `## Page post\n\n**Body (Page post):**\n${"y".repeat(70)}\n`,
    );
    expect(errs.some((e) => /Group/.test(e))).toBe(true);
  });

  it("takes the pre-2026-06 heading for the Group post too", () => {
    const old = fb("y".repeat(70)).replace("## Group post", "## Group cross-post");
    expect(lintCaption("facebook", old)).toEqual([]);
  });
});

describe("lintCaption: where a section starts and ends", () => {
  const ig = (body: string, tags: string) => `## Caption\n\n${body}\n\n## Hashtags\n\n${tags}\n`;

  it("ends a section at the next heading and the last one at the end of the file", () => {
    expect(lintCaption("instagram", ig("x".repeat(500), "#a #b"))).toEqual([]);
    expect(lintCaption("instagram", ig("x".repeat(501), "#a #b"))).toEqual([
      "Caption body 501 chars > max 500",
    ]);
  });

  it("reads a file with CRLF line ends the same way", () => {
    const text = ig("x".repeat(501), Array.from({ length: 31 }, (_, i) => `#t${i}`).join(" "));
    expect(lintCaption("instagram", text.replaceAll("\n", "\r\n"))).toEqual([
      "Caption body 501 chars > max 500",
      "31 hashtags > max 30",
    ]);
  });

  it("counts the tags in the body when there is no Hashtags section", () => {
    const tags = Array.from({ length: 31 }, (_, i) => `#t${i}`).join(" ");
    expect(lintCaption("instagram", `## Caption\n\n${"x".repeat(300)}\n${tags}\n`)).toEqual([
      "31 hashtags > max 30",
    ]);
  });
});

describe("PLATFORM_LIMITS — deliberate editorial choices", () => {
  it("caps Instagram at 500, well under the 2200 the platform allows", () => {
    // Owner decision 2026-08-26: too much text hurts the post. Do NOT raise this
    // to 2200 "because Instagram allows it" — that is the platform limit, not
    // the editorial one. An earlier version of this file did exactly that, on
    // the false premise that the 9-slide mandate forced a long caption.
    expect(PLATFORM_LIMITS.instagram.bodyMax).toBe(500);
    expect(PLATFORM_LIMITS.instagram.perPostMax).toBe(2200);
  });

  it("holds RedNote body to 600-800", () => {
    // Measured across 39 files: min 404, median 688, max 1059. 800 sits just
    // above the median and near where Xiaohongshu folds the text behind 展开.
    expect(PLATFORM_LIMITS.rednote.bodyMin).toBe(600);
    expect(PLATFORM_LIMITS.rednote.bodyMax).toBe(800);
  });

  it("keeps the RedNote title cap strict at 20", () => {
    expect(PLATFORM_LIMITS.rednote.titleMax).toBe(20);
  });
});

describe("PLATFORM_LIMITS", () => {
  it("covers all four platforms so no platform silently skips linting", () => {
    expect(Object.keys(PLATFORM_LIMITS).sort()).toEqual([
      "facebook",
      "instagram",
      "rednote",
      "threads",
    ]);
  });
});
