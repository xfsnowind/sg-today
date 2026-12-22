/**
 * Machine-readable surfaces (desktop, requests only): the sitemap, llms.txt,
 * the RSS feed and data-sources.txt, and the canonical and hreflang links of
 * each page family. Tier-2 cases E2E-37 and E2E-39.
 *
 * The feed needs live rows; everything else is fixed by the code. The head
 * links are read from the raw response, which is what a crawler gets.
 *
 * Sister: test10-link-headers.spec.ts (Link headers, robots.txt).
 */
import { test, expect } from "@playwright/test";

const ORIGIN = "https://sgtoday.sg";
const DATES = ["today", "tomorrow", "weekend", "week", "next-week"];
const CATEGORIES = ["music", "arts", "food", "sports", "family", "tech", "workshops", "others"];

// ─────────────────────────────────────────────────────────────────────────────
// Group 1: the four machine endpoints (E2E-37).
// ─────────────────────────────────────────────────────────────────────────────
test.describe("machine endpoints", () => {
  test("sitemap lists both homes and every cell in both locales", async ({ request }) => {
    const res = await request.get("/sitemap.xml");
    expect(res.status()).toBe(200);
    expect(res.headers()["content-type"]).toMatch(/xml/);
    const locs = [...(await res.text()).matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]);

    expect(locs).toContain(ORIGIN);
    expect(locs).toContain(`${ORIGIN}/zh`);
    for (const prefix of ["", "/zh"]) {
      const cells = locs.filter((l) =>
        new RegExp(`^${ORIGIN}${prefix}/events/[a-z-]+/[a-z]+$`).test(l),
      );
      const expected = DATES.flatMap((d) =>
        CATEGORIES.map((c) => `${ORIGIN}${prefix}/events/${d}/${c}`),
      );
      expect(cells.sort(), `cells under "${prefix}"`).toEqual(expected.sort());
    }
  });

  test("llms.txt, data-sources.txt and the RSS feed", async ({ request }) => {
    await test.step("llms.txt", async () => {
      const res = await request.get("/llms.txt");
      expect(res.status()).toBe(200);
      expect(res.headers()["content-type"]).toMatch(/^text\/plain/);
      expect(await res.text()).toMatch(/^# SG Today\n/);
    });

    await test.step("data-sources.txt", async () => {
      const res = await request.get("/data-sources.txt");
      expect(res.status()).toBe(200);
      expect(res.headers()["content-type"]).toMatch(/^text\/plain/);
      expect(await res.text()).toMatch(/^# SG Today — Data Sources \(\d+\)\n/);
    });

    await test.step("feed.xml is RSS with items", async () => {
      const res = await request.get("/feed.xml");
      expect(res.status()).toBe(200);
      expect(res.headers()["content-type"]).toMatch(/^application\/rss\+xml/);
      const body = await res.text();
      expect(body).toContain('<rss version="2.0"');
      expect(body.split("<item>").length - 1).toBeGreaterThan(0);
    });
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// Group 2: canonical and hreflang per page family (E2E-39).
// - The canonical is the page's own absolute URL on sgtoday.sg.
// - hreflang en and zh-Hans point at the English and Chinese twins.
// ─────────────────────────────────────────────────────────────────────────────
test.describe("canonical and hreflang", () => {
  for (const { path, en } of [
    { path: "/exhibitions", en: "/exhibitions" },
    { path: "/concerts", en: "/concerts" },
    { path: "/events/today/music", en: "/events/today/music" },
    { path: "/zh/about", en: "/about" },
  ]) {
    test(`${path}: canonical is itself, hreflang pairs en and zh-Hans`, async ({ request }) => {
      const html = await (await request.get(path)).text();
      const linkHref = (attrs: RegExp) =>
        [...html.matchAll(/<link\b[^>]*>/g)]
          .map((m) => m[0])
          .filter((tag) => attrs.test(tag))
          .map((tag) => /\bhref="([^"]*)"/.exec(tag)?.[1]);

      expect(linkHref(/\brel="canonical"/)).toEqual([`${ORIGIN}${path}`]);
      expect(linkHref(/\bhreflang="en"/i)).toEqual([`${ORIGIN}${en}`]);
      expect(linkHref(/\bhreflang="zh-Hans"/i)).toEqual([`${ORIGIN}/zh${en}`]);
    });
  }
});
