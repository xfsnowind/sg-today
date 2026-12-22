/**
 * Paths that do not exist (desktop): the 404 page, and the 308 redirects for
 * legacy links our own posts used. Tier-2 cases E2E-31 and E2E-32.
 *
 * Two kinds of missing path render differently today:
 *   - an unknown page (`/no-such-page`) matches no route, so Next serves its
 *     built-in 404 page with status 404.
 *   - an unknown cell (`/events/bogus`) matches `[locale]/events/[date]`, whose
 *     `notFound()` renders `[locale]/not-found.tsx` inside the site chrome. The
 *     dev server streams that page behind `[locale]/loading.tsx`, so the status
 *     line has already gone out as 200 and only a `noindex` meta marks it.
 * The test.fail cases below assert what the test plan asks for and the code
 * does not do yet.
 */
import { test, expect, type Page } from "@playwright/test";

const UNKNOWN_PAGES = ["/no-such-page", "/zh/no-such-page"];
const UNKNOWN_CELLS = ["/events/bogus", "/events/today/bogus"];

function notFoundHeading(page: Page) {
  return page.getByRole("heading", { name: "404" });
}

// ─────────────────────────────────────────────────────────────────────────────
// Group 1: missing paths (E2E-31).
// - Every missing path shows the 404 heading.
// - An unknown page answers 404.
// - An unknown cell shows the site's not-found copy, a link home, and noindex.
// ─────────────────────────────────────────────────────────────────────────────
test.describe("404 pages", () => {
  test("unknown pages answer 404 with the 404 heading", async ({ page }) => {
    for (const path of UNKNOWN_PAGES) {
      await test.step(path, async () => {
        const res = await page.goto(path);
        expect(res?.status()).toBe(404);
        await expect(notFoundHeading(page)).toBeVisible();
      });
    }
  });

  test("unknown cells show the site's not-found page, a link home, and noindex", async ({
    page,
  }) => {
    for (const path of UNKNOWN_CELLS) {
      await test.step(path, async () => {
        await page.goto(path);
        await expect(notFoundHeading(page)).toBeVisible();
        await expect(page.getByText("Page not found")).toBeVisible();
        await expect(page.getByRole("link", { name: "Back to SG Today" })).toHaveAttribute(
          "href",
          "/",
        );
        await expect(page.locator('meta[name="robots"][content="noindex"]').first()).toBeAttached();
      });
    }
  });

  // Unknown pages get Next's bare built-in page (no app/not-found.tsx and no
  // catch-all under app/[locale]), which has no way back to the site. Unknown
  // cells answer 200, because `notFound()` in
  // app/[locale]/events/[date]/[category]/page.tsx:90 (and [date]/page.tsx)
  // runs after the loading.tsx shell has flushed. Remove the annotation when
  // every missing path answers 404 with a link home.
  test("every missing path answers 404 with a link home", async ({ page }) => {
    test.fail(true, "unknown pages have no link home; unknown cells answer 200");
    for (const path of [...UNKNOWN_PAGES, ...UNKNOWN_CELLS]) {
      const res = await page.goto(path);
      expect(res?.status(), path).toBe(404);
      await expect(
        page.getByRole("link", { name: /Back to SG Today|返回 SG Today/ }),
      ).toBeVisible();
    }
  });

  // `/zh/no-such-page` gets the same bare English page as above. On
  // `/zh/events/bogus` the chrome is Chinese but [locale]/not-found.tsx:5 calls
  // getTranslations("common") with no locale, which falls back to English, and
  // its home link points at "/". Remove the annotation when both are Chinese.
  test("/zh missing paths show the Chinese not-found copy and a /zh home link", async ({
    page,
  }) => {
    test.fail(true, "the not-found copy on /zh is English");
    for (const path of ["/zh/no-such-page", "/zh/events/bogus"]) {
      await page.goto(path);
      await expect(page.getByText("页面未找到"), path).toBeVisible();
      await expect(page.getByRole("link", { name: "返回 SG Today" })).toHaveAttribute(
        "href",
        "/zh",
      );
    }
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// Group 2: legacy redirects (E2E-32).
// - Links in old posts 308 to the real route and keep the query string, so the
//   UTM attribution on them survives the hop.
// ─────────────────────────────────────────────────────────────────────────────
test.describe("legacy redirects", () => {
  test("legacy event paths 308 to the real routes, query kept", async ({ request }) => {
    for (const [from, to] of [
      ["/events", "/"],
      ["/events/this-weekend/music?utm_source=x", "/events/weekend/music?utm_source=x"],
      ["/events/this-week", "/events/week"],
    ]) {
      const res = await request.get(from, { maxRedirects: 0 });
      expect(res.status(), from).toBe(308);
      const location = new URL(res.headers()["location"] ?? "", "http://localhost");
      expect(location.pathname + location.search, from).toBe(to);
    }
  });
});
