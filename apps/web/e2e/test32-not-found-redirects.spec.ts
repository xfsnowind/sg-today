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

  // The home link is a next-intl <Link> in a server component, like the
  // content pages' links (#353). Its copy is a separate cause, the test.fail
  // for /zh unknown cells below.
  test("/zh unknown cells link home to /zh", async ({ page }) => {
    await page.goto("/zh/events/bogus");
    await expect(
      page.getByRole("link", { name: /^(Back to SG Today|返回 SG Today)$/ }),
    ).toHaveAttribute("href", "/zh");
  });

  // Each test.fail below names ONE cause, so fixing it turns exactly that test
  // red: remove its annotation in the commit that fixes the cause.

  // Unknown pages get Next's bare built-in page (no app/not-found.tsx and no
  // catch-all under app/[locale]), which has no way back to the site.
  test("unknown pages offer a link home", async ({ page }) => {
    test.fail(true, "unknown pages get Next's built-in page, with no link home");
    for (const path of UNKNOWN_PAGES) {
      await page.goto(path);
      await expect(
        page.getByRole("link", { name: /Back to SG Today|返回 SG Today/ }),
        path,
      ).toBeVisible();
    }
  });

  // Unknown cells answer 200, because `notFound()` in
  // app/[locale]/events/[date]/[category]/page.tsx:90 (and [date]/page.tsx)
  // runs after the loading.tsx shell has flushed.
  test("unknown cells answer 404", async ({ page }) => {
    test.fail(true, "unknown cells answer 200");
    for (const path of UNKNOWN_CELLS) {
      const res = await page.goto(path);
      expect(res?.status(), path).toBe(404);
    }
  });

  // On `/zh/events/bogus` the chrome is Chinese but [locale]/not-found.tsx:5
  // calls getTranslations("common") with no locale, which falls back to
  // English, and its home link points at "/".
  test("/zh unknown cells show the Chinese not-found copy and a /zh home link", async ({
    page,
  }) => {
    test.fail(true, "[locale]/not-found.tsx renders in English on /zh");
    await page.goto("/zh/events/bogus");
    await expect(page.getByText("页面未找到")).toBeVisible();
    await expect(page.getByRole("link", { name: "返回 SG Today" })).toHaveAttribute("href", "/zh");
  });

  // `/zh/no-such-page` gets the same bare English page as `/no-such-page`.
  // It turns Chinese only once BOTH causes above are fixed (a route that
  // reaches [locale]/not-found.tsx, and that page reading its locale), so it
  // stays failing until the second of those two lands.
  test("/zh unknown pages show the Chinese not-found copy and a /zh home link", async ({
    page,
  }) => {
    test.fail(true, "unknown pages get Next's built-in page, which is English");
    await page.goto("/zh/no-such-page");
    await expect(page.getByText("页面未找到")).toBeVisible();
    await expect(page.getByRole("link", { name: "返回 SG Today" })).toHaveAttribute("href", "/zh");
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
