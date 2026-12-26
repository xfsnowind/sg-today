import { describe, it, expect, vi } from "vitest";
import type { Metadata } from "next";

// The /zh pages' SEO head, against the real message files. Until 2026-12-02:
// - every /zh page was CANONICAL to its English URL (buildAlternates ignored
//   the locale from 2026-05-06), so search engines read the Chinese page as a
//   duplicate of the English one;
// - / and every /events/* cell had English <title>, description and og tags
//   on /zh (hard-coded strings);
// - /concerts read "… | SG Today | SG Today" (the message carried the suffix
//   the layout's title template adds again);
// - pages that set their own openGraph lost og:locale and og:siteName, which
//   Next does not merge from the layout.
// The English values are pinned exactly: this change must not move them.

vi.mock("next-intl/server", async () => {
  const { createTranslator } = await import("next-intl");
  const en = (await import("../../messages/en.json")).default;
  const zh = (await import("../../messages/zh.json")).default;
  const messages = { en, zh } as const;
  return {
    getTranslations: async ({ locale, namespace }: { locale: "en" | "zh"; namespace: string }) =>
      createTranslator({ locale, messages: messages[locale], namespace: namespace as never }),
  };
});
vi.mock("@/i18n/navigation", () => ({ Link: () => null }));
vi.mock("@/app/[locale]/home-client", () => ({ default: () => null }));
vi.mock("@/app/[locale]/concerts/concerts-client", () => ({ ConcertsClient: () => null }));
vi.mock("@/lib/supabase-server", () => ({ getServerSupabase: () => ({}) }));
vi.mock("@sg-today/supabase-client", () => ({
  getEvents: async () => ({ data: [], dbMatchCount: 0 }),
}));

import { buildAlternates } from "@/i18n/routing";
import { pageMetadata } from "@/lib/page-metadata";
import { generateMetadata as homeMetadata } from "@/app/[locale]/page";
import { generateMetadata as dateMetadata } from "@/app/[locale]/events/[date]/page";
import { generateMetadata as categoryMetadata } from "@/app/[locale]/events/[date]/[category]/page";
import { generateMetadata as concertsMetadata } from "@/app/[locale]/concerts/page";
import { generateMetadata as aboutMetadata } from "@/app/[locale]/about/page";

const p = <T extends object>(v: T) => ({ params: Promise.resolve(v) });
const og = (m: Metadata) => m.openGraph as Record<string, unknown>;

describe("buildAlternates", () => {
  it("makes each locale canonical to its own URL", () => {
    expect(buildAlternates("/concerts", "en").canonical).toBe("/concerts");
    expect(buildAlternates("/concerts", "zh").canonical).toBe("/zh/concerts");
    expect(buildAlternates("/", "en").canonical).toBe("/");
    expect(buildAlternates("/", "zh").canonical).toBe("/zh");
  });

  it("links the same pair from both locales", () => {
    const languages = { en: "/about", "zh-Hans": "/zh/about", "x-default": "/about" };
    expect(buildAlternates("/about", "en").languages).toEqual(languages);
    expect(buildAlternates("/about", "zh").languages).toEqual(languages);
  });
});

describe("pageMetadata", () => {
  it("carries the locale's canonical and a complete openGraph block", () => {
    const m = pageMetadata({ locale: "zh", path: "/faq", title: "常见问题", description: "说明" });
    expect(m.alternates?.canonical).toBe("/zh/faq");
    expect(og(m)).toEqual({
      type: "website",
      siteName: "SG Today",
      locale: "zh_CN",
      url: "https://sgtoday.sg/zh/faq",
      title: "常见问题",
      description: "说明",
      images: [
        {
          url: "https://sgtoday.sg/opengraph-image",
          width: 1200,
          height: 630,
          type: "image/png",
          alt: "SG Today — Things to Do in Singapore Today",
        },
      ],
    });
  });

  it("uses the bare origin for the English home page", () => {
    const m = pageMetadata({ locale: "en", path: "/", title: "T", description: "D" });
    expect(og(m).url).toBe("https://sgtoday.sg");
    expect(og(m).locale).toBe("en_SG");
  });
});

describe("home metadata", () => {
  it("keeps the English title and description", async () => {
    const m = await homeMetadata(p({ locale: "en" as const }));
    expect(m.title).toBe("Things to Do in Singapore Today");
    expect(m.description).toBe(
      "Find things to do in Singapore today — concerts, exhibitions, family events, free workshops. Refreshed daily from 15 official sources.",
    );
    expect(og(m).title).toBe("Things to Do in Singapore Today");
    expect(m.alternates?.canonical).toBe("/");
  });

  it("is Chinese on /zh, canonical to /zh", async () => {
    const m = await homeMetadata(p({ locale: "zh" as const }));
    expect(m.title).toBe("新加坡今日活动指南");
    expect(m.description).toMatch(/新加坡.*15 个官方来源/);
    expect(og(m).locale).toBe("zh_CN");
    expect(m.alternates?.canonical).toBe("/zh");
  });
});

describe("/events/[date] metadata", () => {
  it("keeps the English title and description", async () => {
    const m = await dateMetadata(p({ locale: "en" as const, date: "weekend" }));
    expect(m.title).toBe("Singapore Events This Weekend");
    expect(m.description).toBe(
      "Discover the best events happening this weekend in Singapore — concerts, exhibitions, markets, outdoor activities and more. Refreshed daily.",
    );
    expect(m.alternates?.canonical).toBe("/events/weekend");
    expect(og(m).url).toBe("https://sgtoday.sg/events/weekend");
  });

  it("is Chinese on /zh, canonical to /zh", async () => {
    const m = await dateMetadata(p({ locale: "zh" as const, date: "weekend" }));
    expect(m.title).toBe("新加坡本周末活动");
    expect(m.description).toMatch(/本周末/);
    expect(m.alternates?.canonical).toBe("/zh/events/weekend");
    expect(og(m).locale).toBe("zh_CN");
  });

  it.each([
    ["en", "Refreshed daily from 15 official sources."],
    ["zh", "每天从 15 个官方来源刷新。"],
  ] as const)("says on the %s page of today how many sources it reads", async (locale, said) => {
    const m = await dateMetadata(p({ locale, date: "today" }));
    expect(m.description).toContain(said);
  });

  it("covers next-week, whose param is not a message key", async () => {
    const m = await dateMetadata(p({ locale: "zh" as const, date: "next-week" }));
    expect(m.title).toBe("新加坡下周活动");
  });
});

describe("/events/[date]/[category] metadata", () => {
  it("keeps the English title and description", async () => {
    const m = await categoryMetadata(
      p({ locale: "en" as const, date: "today", category: "music" }),
    );
    expect(m.title).toBe("Music & Nightlife Events in Singapore Today");
    expect(m.description).toBe(
      "Discover music & nightlife events happening in Singapore today — concerts, live music, gigs, jazz, DJs, nightlife. Refreshed daily.",
    );
    expect(m.alternates?.canonical).toBe("/events/today/music");
  });

  it("keeps 'Other', not the filter pill's 'Others', in the English title", async () => {
    const m = await categoryMetadata(
      p({ locale: "en" as const, date: "week", category: "others" }),
    );
    expect(m.title).toBe("Other Events in Singapore This Week");
  });

  it("is Chinese on /zh, canonical to /zh", async () => {
    const m = await categoryMetadata(
      p({ locale: "zh" as const, date: "weekend", category: "family" }),
    );
    expect(m.title).toBe("新加坡本周末亲子活动");
    expect(m.description).toMatch(/亲子/);
    expect(m.alternates?.canonical).toBe("/zh/events/weekend/family");
  });
});

describe("/about metadata", () => {
  it.each([
    ["en", "covering 15 sources"],
    ["zh", "等 15 个来源"],
  ] as const)("says in %s how many sources are read", async (locale, said) => {
    const m = await aboutMetadata(p({ locale }));
    expect(m.description).toContain(said);
  });
});

describe("/concerts metadata", () => {
  it("leaves the ' | SG Today' suffix to the layout's title template", async () => {
    for (const locale of ["en", "zh"] as const) {
      const m = await concertsMetadata(p({ locale }));
      expect(String(m.title)).not.toMatch(/SG Today/);
    }
  });

  it("is canonical to its own locale", async () => {
    expect((await concertsMetadata(p({ locale: "zh" as const }))).alternates?.canonical).toBe(
      "/zh/concerts",
    );
  });
});
