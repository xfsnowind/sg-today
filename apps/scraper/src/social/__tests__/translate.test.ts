import { describe, it, expect } from "vitest";
import {
  isMostlyChinese,
  extractChineseSegment,
  localizeTimeZh,
  resolveTitleZh,
} from "../translate.js";

describe("isMostlyChinese", () => {
  it("returns true for Chinese-only titles", () => {
    expect(isMostlyChinese("余天歌王之王演唱会")).toBe(true);
  });

  it("returns false for English titles", () => {
    expect(isMostlyChinese("Royal Albatross Sunset Cruise")).toBe(false);
  });

  it("returns true when CJK count exceeds latin count", () => {
    expect(isMostlyChinese("余天演唱会 2026")).toBe(true);
  });
});

describe("extractChineseSegment", () => {
  it("extracts Chinese portion from mixed CJK + Latin titles", () => {
    const out = extractChineseSegment(
      "余天《歌王之王》2026演唱会 Yu Tian – King of Ballads Concert 2026",
    );
    expect(out).toContain("余天");
    expect(out).not.toContain("Yu Tian");
  });

  it("returns null for pure English titles", () => {
    expect(extractChineseSegment("Chinese Penjing in Singapore")).toBeNull();
  });

  it("returns null for titles with stray CJK punctuation only", () => {
    expect(extractChineseSegment("Some title 」")).toBeNull();
  });
});

describe("localizeTimeZh", () => {
  it("translates day abbreviations to Chinese", () => {
    expect(localizeTimeZh("Sat, 9:30 am")).toBe("周六 上午 9:30");
    expect(localizeTimeZh("Sun, 6:00 pm")).toBe("周日 下午 6:00");
  });

  it("handles all weekdays", () => {
    expect(localizeTimeZh("Mon, 10:00 am")).toContain("周一");
    expect(localizeTimeZh("Fri, 7:30 pm")).toContain("周五");
  });

  it("leaves untranslatable strings unchanged", () => {
    expect(localizeTimeZh("Daily")).toBe("Daily");
  });
});

describe("resolveTitleZh", () => {
  it("returns Chinese-only titles unchanged", () => {
    expect(resolveTitleZh({ title: "余天歌王之王演唱会" })).toBe("余天歌王之王演唱会");
  });

  it("extracts Chinese portion from mixed titles", () => {
    const out = resolveTitleZh({
      title: "余天《歌王之王》2026演唱会 Yu Tian – King of Ballads Concert 2026",
    });
    expect(out).toContain("余天");
    expect(out).not.toContain("Yu Tian");
  });

  it("returns the original English when no override is provided", () => {
    expect(resolveTitleZh({ title: "Royal Albatross Sunset Dinner Cruise" })).toBe(
      "Royal Albatross Sunset Dinner Cruise",
    );
  });

  it("uses override keyed by source_url", () => {
    expect(
      resolveTitleZh(
        { title: "Pilates for a cause @ Botanics", sourceUrl: "https://example.com/pilates" },
        { "https://example.com/pilates": "公益普拉提 @ 植物园" },
      ),
    ).toBe("公益普拉提 @ 植物园");
  });

  it("uses override keyed by exact title when source_url not matched", () => {
    expect(
      resolveTitleZh(
        { title: "Chinese Penjing in Singapore", sourceUrl: "https://example.com/x" },
        { "Chinese Penjing in Singapore": "新加坡中国盆景展" },
      ),
    ).toBe("新加坡中国盆景展");
  });

  it("override takes precedence over Chinese extraction", () => {
    expect(
      resolveTitleZh(
        { title: "余天《歌王之王》2026演唱会 Yu Tian – King of Ballads Concert 2026" },
        {
          "余天《歌王之王》2026演唱会 Yu Tian – King of Ballads Concert 2026":
            "余天《歌王之王》演唱会",
        },
      ),
    ).toBe("余天《歌王之王》演唱会");
  });
});
