/**
 * i18n locale routing and switcher (desktop).
 *
 * Covers: locale URL shape, nav/footer switcher, cookie persistence,
 * admin redirect, query-string preservation, hreflang tags.
 *
 * Decision notes:
 *   Decision 1: English at /, Chinese at /zh/... (localePrefix: "as-needed").
 *   Decision 2: no auto-redirect from Accept-Language (localeDetection: false).
 *   Decision 3b: /zh/admin/* → 308 redirect to /admin (admin not localized).
 *
 * Implementation note: The home page (/) wraps Nav inside HomeClient ("use
 * client"), which is blocked by a React hydration issue in dev (async server
 * components inside client components). /exhibitions is a server-rendered
 * page with a proper Nav, so switcher tests use /exhibitions as the starting
 * page. The hreflang test still uses /, which loads the <head> tags without
 * needing the Nav to hydrate.
 *
 * Sister: test10-mobile-i18n.spec.ts (mobile switcher reachability).
 */

import { test, expect } from "@playwright/test";

// ─────────────────────────────────────────────────────────────────────────────
// Group 1: locale URL shape and English chrome.
// - /exhibitions renders English; nav switcher shows "中".
// - Footer switcher also works.
// - sg-locale cookie is set after click.
// - After switch, URL is /zh/exhibitions.
// (All sub-checks share the same /exhibitions setup.)
// ─────────────────────────────────────────────────────────────────────────────
test.describe("locale URL shape and English chrome", () => {
  test("/exhibitions renders English switcher; click → /zh/exhibitions; cookie set", async ({
    page,
  }) => {
    await page.goto("/exhibitions");
    await page.waitForLoadState("networkidle");

    // URL at /exhibitions — English locale (no /zh prefix).
    await expect(page).toHaveURL(/\/exhibitions\/?$/);

    // Nav switcher shows "中" (aria-label "Switch to Chinese").
    const navSwitcher = page.locator('[aria-label="Switch to Chinese"]').first();
    await expect(navSwitcher).toBeVisible();
    await expect(navSwitcher).toContainText("中");

    // The "Exhibitions" nav link is hidden on /exhibitions itself
    // (a self-link is dead weight — PR #29 review feedback).
    await test.step("Exhibitions self-link hidden", async () => {
      await expect(
        page
          .getByRole("navigation", { name: /main navigation/i })
          .getByRole("link", { name: "Exhibitions" }),
      ).toHaveCount(0);
    });

    // Clicking nav switcher routes to /zh/exhibitions.
    await test.step("clicking nav switcher → /zh/exhibitions", async () => {
      await navSwitcher.click();
      await expect(page).toHaveURL(/\/zh\/exhibitions\/?$/);

      // sg-locale cookie is set.
      const cookies = await page.context().cookies();
      const localeCookie = cookies.find((c) => c.name === "sg-locale");
      expect(localeCookie?.value).toBe("zh");
    });

    // On /zh/exhibitions, switcher now shows "EN" (aria-label "Switch to English").
    await test.step("/zh/exhibitions switcher shows EN", async () => {
      const switchBack = page.locator('[aria-label="Switch to English"]').first();
      await expect(switchBack).toBeVisible();
      await expect(switchBack).toContainText("EN");
    });
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// Group 2: cookie persistence — no auto-redirect (Decision 2).
// - After setting sg-locale=zh cookie, visiting /exhibitions still serves English.
//   (localeDetection: false → no Accept-Language / cookie-based redirect.)
// ─────────────────────────────────────────────────────────────────────────────
test.describe("no auto-redirect even with locale cookie (Decision 2)", () => {
  test("visiting /exhibitions after sg-locale=zh cookie stays on /exhibitions", async ({
    page,
    context,
  }) => {
    await context.addCookies([{ name: "sg-locale", value: "zh", url: "http://localhost:3000" }]);
    await page.goto("/exhibitions");
    await page.waitForLoadState("networkidle");

    // Must stay at /exhibitions — no redirect to /zh/exhibitions.
    await expect(page).toHaveURL(/\/exhibitions\/?$/);
    expect(page.url()).not.toMatch(/\/zh\//);

    // English switcher ("中") confirms English locale is active.
    await expect(page.locator('[aria-label="Switch to Chinese"]').first()).toBeVisible();
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// Group 3: admin redirect (Decision 3b).
// - /zh/admin/login → 308 to /admin/login (admin not localized).
// ─────────────────────────────────────────────────────────────────────────────
test.describe("admin locale redirect (Decision 3b)", () => {
  test("/zh/admin/login redirects to /admin/login", async ({ page }) => {
    await page.goto("/zh/admin/login");
    // Playwright follows redirects; assert final URL has no /zh/ prefix.
    await expect(page).toHaveURL(/\/admin\/login\/?$/);
    // /zh must not appear in the final URL.
    expect(page.url()).not.toMatch(/\/zh\//);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// Group 4: footer switcher.
// - Same behaviour as nav switcher but scoped to <footer>.
// ─────────────────────────────────────────────────────────────────────────────
test.describe("footer locale switcher", () => {
  test("footer 中 button routes /exhibitions → /zh/exhibitions", async ({ page }) => {
    await page.goto("/exhibitions");
    await page.waitForLoadState("networkidle");

    // <footer> has role="contentinfo". Scope the switcher to footer
    // to hit the footer copy rather than the nav copy.
    await page.getByRole("contentinfo").locator('[aria-label="Switch to Chinese"]').click();

    await expect(page).toHaveURL(/\/zh\/exhibitions\/?$/);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// Group 5: locale switch preserves the query string.
// - Filters live in the URL (?from/?to/?date/?category/?search) — switching
//   language must not reset the visitor's view.
// - LocaleSwitcher appends window.location.search at click time (read in the
//   handler rather than useSearchParams(), which would demand a Suspense
//   boundary in the root layout).
// - Deliberately REVERSES the pre-2026-07-06 "drops query string" behaviour
//   this group used to document.
// ─────────────────────────────────────────────────────────────────────────────
test.describe("locale switch preserves query string", () => {
  test("switching locale from /exhibitions?from=... lands on /zh/exhibitions with the query intact", async ({
    page,
  }) => {
    await page.goto("/exhibitions?from=2099-09-01");
    await page.waitForLoadState("networkidle");

    await page.locator('[aria-label="Switch to Chinese"]').first().click();

    await expect(page).toHaveURL(/\/zh\/exhibitions\?from=2099-09-01/);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// Group 6: hreflang alternate link tags.
// - / renders <link rel="alternate" hreflang="en"> and hreflang="zh-Hans".
// - Next.js metadata alternates.languages emits these in <head>.
// ─────────────────────────────────────────────────────────────────────────────
test.describe("hreflang alternate link tags", () => {
  test("/ has hreflang en and zh-Hans alternate links", async ({ page }) => {
    await page.goto("/");
    // The <head> hreflang tags are server-rendered; no hydration needed.
    await page.waitForLoadState("domcontentloaded");

    // Next.js renders <link rel="alternate" hreflang="..."> from metadata.alternates.
    const enHref = await page
      .locator('link[rel="alternate"][hreflang="en"]')
      .first()
      .getAttribute("href");
    const zhHref = await page
      .locator('link[rel="alternate"][hreflang="zh-Hans"]')
      .first()
      .getAttribute("href");

    expect(enHref).not.toBeNull();
    expect(zhHref).not.toBeNull();
    // The zh-Hans href must point at /zh or https://.../zh.
    expect(zhHref).toMatch(/\/zh\/?$/);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// Group 7: internal link locale prefix preservation from /zh page.
// - From /zh/exhibitions, clicking "About" in footer → /zh/about.
// ─────────────────────────────────────────────────────────────────────────────
test.describe("internal link locale prefix from /zh page", () => {
  test("/zh/exhibitions footer 关于 → /zh/about", async ({ page }) => {
    await page.goto("/zh/exhibitions");
    await page.waitForLoadState("networkidle");

    // Footer "About" link. On the /zh locale the footer renders "关于" (from
    // messages/zh.json footer.about). The footer uses Link from @/i18n/navigation
    // which auto-prefixes /zh when on a /zh page.
    const aboutLink = page.getByRole("contentinfo").getByRole("link", { name: "关于" });
    await expect(aboutLink).toBeVisible();

    const href = await aboutLink.getAttribute("href");
    // The href should be /zh/about (locale-prefixed).
    expect(href).toMatch(/\/zh\/about/);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// Group 8: /concerts localization (#60).
// - /zh/concerts renders Chinese hero, intro, filter labels.
// - The nav "演唱会" link on a /zh page keeps the /zh prefix.
// - The self-hiding rule applies in Chinese too.
// - Regex over literals per README: punctuation in the zh copy may shift.
// ─────────────────────────────────────────────────────────────────────────────
test.describe("/concerts localization", () => {
  test("/zh/concerts Chinese copy, prefixed links, self-hiding nav link", async ({ page }) => {
    await page.goto("/zh/concerts");
    await page.waitForLoadState("networkidle");

    await expect(page).toHaveURL(/\/zh\/concerts\/?$/);

    // Hero comes from concerts.pageHeading = "<city>新加坡</city>演唱会".
    await test.step("hero + back link in Chinese", async () => {
      const h1 = page.getByRole("heading", { level: 1 });
      await expect(h1).toBeVisible();
      await expect(h1).toContainText(/新加坡/);
      await expect(h1).toContainText(/演唱会/);
      await expect(page.getByRole("link", { name: /返回今日/ }).first()).toBeVisible();
    });

    // The nav Concerts link hides on its own page — same rule as English,
    // asserted against the Chinese label so a missing translation cannot make
    // this pass vacuously.
    await test.step("演唱会 nav link hidden on /zh/concerts", async () => {
      const nav = page.getByRole("navigation", { name: /Main navigation|主导航/ });
      await expect(nav.getByRole("link", { name: "演唱会" })).toHaveCount(0);
    });

    // Filter controls are localized on both surfaces. The empty state has no
    // filter bar, so both branches are handled.
    await test.step("filter labels in Chinese (or localized empty state)", async () => {
      if ((await page.getByText(/暂时没有即将举行的演唱会/).count()) > 0) return;
      await expect(page.getByRole("button", { name: /^全部 · \d+$/ })).toBeVisible();
      await expect(page.getByText(/开票时刻/)).toBeVisible();
    });
  });

  test("演唱会 nav link from /zh/exhibitions keeps the /zh prefix", async ({ page }) => {
    await page.goto("/zh/exhibitions");
    await page.waitForLoadState("networkidle");

    // Link comes from @/i18n/navigation, which auto-prefixes. A next/link here
    // would drop the locale and bounce the user to English.
    const link = page
      .getByRole("navigation", { name: /Main navigation|主导航/ })
      .getByRole("link", { name: "演唱会" });
    await expect(link).toBeVisible();
    expect(await link.getAttribute("href")).toMatch(/\/zh\/concerts/);
  });
});
