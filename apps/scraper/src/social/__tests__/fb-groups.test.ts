import { describe, it, expect } from "vitest";
import {
  FB_GROUPS,
  areaOf,
  groupByUrl,
  groupLink,
  postDate,
  weekDir,
  weekTag,
} from "../fb-groups.js";

const bySlug = (slug: string) => FB_GROUPS.find((g) => g.slug === slug)!;

describe("FB_GROUPS", () => {
  it("has unique slugs, numbers, urls and UTM campaigns", () => {
    const uniq = (xs: unknown[]) => new Set(xs).size === xs.length;
    expect(uniq(FB_GROUPS.map((g) => g.slug))).toBe(true);
    expect(uniq(FB_GROUPS.map((g) => g.n))).toBe(true);
    expect(uniq(FB_GROUPS.map((g) => g.url))).toBe(true);
    expect(uniq(FB_GROUPS.filter((g) => g.utmCampaign).map((g) => g.utmCampaign))).toBe(true);
  });

  // A group that allows a link needs a campaign, or its traffic is invisible in GA4.
  it("gives every link-allowing group a UTM campaign, and no-link groups none", () => {
    for (const g of FB_GROUPS) expect(Boolean(g.utmCampaign)).toBe(g.links);
  });

  it("points sharesMembersWith at real groups, both ways", () => {
    for (const g of FB_GROUPS)
      for (const s of g.sharesMembersWith) expect(bySlug(s).sharesMembersWith).toContain(g.slug);
  });
});

describe("weekTag / weekDir", () => {
  // Week 1 (Fri 23 Oct) shipped as 2026-10-w4 and week 2 (Fri 30 Oct) as
  // 2026-10-w5; GA4 compares weeks by this string, so it must not drift.
  it("numbers the weekend by its Friday's week of the month", () => {
    expect(weekTag("2026-10-23")).toBe("2026-10-w4");
    expect(weekTag("2026-10-30")).toBe("2026-10-w5");
    expect(weekTag("2026-11-06")).toBe("2026-11-w1");
  });

  it("files the week under its Monday", () => {
    expect(weekDir("2026-10-23")).toBe("2026-10-19");
    expect(weekDir("2026-10-30")).toBe("2026-10-26");
  });

  it("refuses a date that is not a Friday", () => {
    expect(() => weekTag("2026-10-31")).toThrow(/Friday/);
  });
});

describe("groupLink", () => {
  it("builds the landing URL with the group's campaign and the week tag", () => {
    expect(groupLink(bySlug("sengkang-punggol-neighbours"), "2026-10-30")).toBe(
      "https://sgtoday.sg/events/weekend?utm_source=facebook&utm_medium=group&utm_campaign=sk-pg-neighbours&utm_content=2026-10-w5",
    );
    expect(groupLink(bySlug("great-activities-for-kids"), "2026-10-30")).toContain(
      "/events/weekend/family?",
    );
  });

  it("is null for a group whose rules ban links", () => {
    expect(groupLink(bySlug("sg-childrens-activities"), "2026-10-30")).toBeNull();
  });
});

describe("postDate", () => {
  it("is the group's slot weekday in the week of the weekend", () => {
    expect(postDate(bySlug("great-activities-for-kids"), "2026-10-30")).toBe("2026-10-29");
    expect(postDate(bySlug("sengkang-punggol-neighbours"), "2026-10-30")).toBe("2026-10-30");
  });

  // All About Singapore - Events: a repost needs 10+ days. Posted Wed 21 Oct,
  // so the next Wednesday slot (28 Oct) is too early and Sat 31 Oct is first.
  it("moves past the slot when the repost gap since the last post has not passed", () => {
    const g = bySlug("all-about-singapore-events");
    expect(postDate(g, "2026-10-30")).toBe("2026-10-28");
    expect(postDate(g, "2026-10-30", "2026-10-21")).toBe("2026-10-31");
  });

  it("is null when the gap ends after the weekend's Saturday, so the group sits the week out", () => {
    const g = bySlug("all-about-singapore-events");
    expect(postDate(g, "2026-11-06", "2026-10-31")).toBeNull();
    expect(postDate(g, "2026-11-13", "2026-10-31")).toBe("2026-11-11");
  });
});

describe("areaOf", () => {
  it("tags Northeast venues", () => {
    expect(areaOf("Punggol Library")).toBe("northeast");
    expect(areaOf("One Punggol, Level 1 Celebration Square")).toBe("northeast");
    expect(areaOf("457A Sengkang West Rd #01-352")).toBe("northeast");
    expect(areaOf("Punggol CC, 3 Hougang Ave 6")).toBe("northeast");
    expect(areaOf("Serangoon Library")).toBe("northeast");
  });

  // Serangoon Road runs through Little India, nowhere near the Northeast groups.
  it("does not tag Serangoon Road or venues elsewhere", () => {
    expect(areaOf("Indian Heritage Centre, 5 Campbell Lane off Serangoon Road")).toBeNull();
    expect(areaOf("Esplanade Theatre")).toBeNull();
    expect(areaOf("")).toBeNull();
  });
});

describe("groupByUrl", () => {
  it("finds a group by its URL, ignoring a trailing slash", () => {
    expect(groupByUrl("https://www.facebook.com/groups/kiddygreat")?.slug).toBe(
      "great-activities-for-kids",
    );
    expect(groupByUrl("https://www.facebook.com/groups/nope/")).toBeUndefined();
  });
});
