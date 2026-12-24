/**
 * Paths that do not exist (desktop): the 404 page, and the 308 redirects for
 * legacy links our own posts used. Tier-2 cases E2E-31 and E2E-32.
 *
 * Two kinds of missing path reach the site's 404 page by different routes:
 *   - an unknown page (`/no-such-page`) matches no route, so Next serves
 *     `app/not-found.tsx` with status 404. Production serves that one
 *     prerendered artifact for every unknown path in both locales, so it reads
 *     its locale from the path in the client (#355, #356).
 *   - an unknown cell (`/events/bogus`) matches `[locale]/events/[date]`, whose
 *     `notFound()` renders `[locale]/not-found.tsx` inside the site chrome. The
 *     dev server streams that page behind `[locale]/loading.tsx`, so the status
 *     line has already gone out as 200 and only a `noindex` meta marks it.
 * The test.fail case below asserts what the test plan asks for and the code
 * does not do yet.
 */
import { test, expect, type Page } from "@playwright/test";

const UNKNOWN_PAGES = ["/no-such-page", "/zh/no-such-page", "/admin/no-such-page"];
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

  // The home link is the client next-intl <Link> in <NotFoundBody>, which takes
  // its locale from the [locale] layout's provider, as the copy does (#353).
  test("/zh unknown cells link home to /zh", async ({ page }) => {
    await page.goto("/zh/events/bogus");
    await expect(
      page.getByRole("link", { name: /^(Back to SG Today|返回 SG Today)$/ }),
    ).toHaveAttribute("href", "/zh");
  });

  // app/not-found.tsx: the site's own 404 page, with the nav and a link home.
  test("unknown pages show the nav and offer a link home", async ({ page }) => {
    for (const path of UNKNOWN_PAGES) {
      await page.goto(path);
      await expect(
        page.getByRole("link", { name: /Back to SG Today|返回 SG Today/ }),
        path,
      ).toBeVisible();
      await expect(page.getByRole("navigation"), path).toBeVisible();
    }
  });

  // This page brings its own nav, so the search that leaves it swaps the box for
  // the home page's. A pause in the typing must not show (#494).
  test("a search typed in two goes on an unknown page reaches the home page whole", async ({
    page,
  }) => {
    for (const [path, home] of [
      ["/no-such-page", "/"],
      ["/zh/no-such-page", "/zh"],
    ]) {
      await test.step(path, async () => {
        await page.goto(path);
        const box = page.getByRole("searchbox");
        await box.click();
        await page.keyboard.type("jazz");
        await expect(page).toHaveURL(
          (url) => url.pathname === home && url.searchParams.get("search") === "jazz",
        );
        await expect(box).toBeFocused();
        await page.keyboard.type(" concert");
        await expect(box).toHaveValue("jazz concert");
        await expect(page).toHaveURL((url) => url.searchParams.get("search") === "jazz concert");
      });
    }
  });

  // The one cause still open here: unknown cells answer 200, because
  // `notFound()` in app/[locale]/events/[date]/[category]/page.tsx:90 (and
  // [date]/page.tsx) runs after the loading.tsx shell has flushed. Remove the
  // annotation in the commit that fixes it.
  // Dev-server only: in the production build an unmatched cell is no asset, so
  // the worker's catch-all answers 404 and this test.fail reports "expected to
  // fail, but passed" (docs/deployment-and-ops.md → "Prerendered pages").
  test("unknown cells answer 404", async ({ page }) => {
    test.fail(true, "unknown cells answer 200");
    for (const path of UNKNOWN_CELLS) {
      const res = await page.goto(path);
      expect(res?.status(), path).toBe(404);
    }
  });

  // The copy comes from the [locale] layout's client provider, which names the
  // locale, instead of a server getTranslations("common") that cannot (#356).
  test("/zh unknown cells show the Chinese not-found copy and a /zh home link", async ({
    page,
  }) => {
    await page.goto("/zh/events/bogus");
    await expect(page.getByText("页面未找到")).toBeVisible();
    await expect(page.getByRole("link", { name: "返回 SG Today" })).toHaveAttribute("href", "/zh");
  });

  // One prerendered page serves every unknown path, so this copy is English in
  // the HTML and turns Chinese on the render after the one that hydrates it.
  test("/zh unknown pages show the Chinese not-found copy and a /zh home link", async ({
    page,
  }) => {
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
