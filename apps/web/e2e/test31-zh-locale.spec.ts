/**
 * Chinese locale (desktop): switching language with home filters applied, and
 * the Chinese content pages. Tier-2 cases E2E-30 and E2E-35.
 *
 * No particular data is needed. The active date pill is the only pill that
 * carries the `· N` count suffix, and the active category tab is the one with
 * `aria-pressed`.
 *
 * Sister: test31-mobile-zh-locale.spec.ts (the same switch through the mobile
 * `<select>` filters). test10-i18n.spec.ts covers the switcher itself.
 */
import { test, expect } from "@playwright/test";

// ─────────────────────────────────────────────────────────────────────────────
// Group 1: switching language keeps the home filters (E2E-30).
// - /?date=weekend&category=music → 中 → /zh with the same query.
// - Same pill and tab active, Chinese labels.
// - A pill click on /zh writes the URL under /zh.
// ─────────────────────────────────────────────────────────────────────────────
test.describe("home filters across the language switch", () => {
  test("switch to 中 keeps date + category, then a pill stays on /zh", async ({ page }) => {
    await page.goto("/?date=weekend&category=music");
    await expect(page.getByRole("button", { name: /^This Weekend · \d/ })).toBeVisible();

    await page
      .getByRole("navigation", { name: "Main navigation" })
      .getByRole("button", { name: "Switch to Chinese" })
      .click();
    await expect(page).toHaveURL(/\/zh\?date=weekend&category=music$/);

    await test.step("same pill and tab active, in Chinese", async () => {
      await expect(page.getByRole("button", { name: /^本周末 · \d/ })).toBeVisible();
      await expect(page.getByRole("group").getByRole("button", { pressed: true })).toContainText(
        "音乐与夜生活",
      );
      await expect(page.getByRole("button", { name: "明天", exact: true })).toBeVisible();
      await expect(page.getByRole("group").getByRole("button", { name: /全部/ })).toBeVisible();
    });

    await test.step("a pill click stays on /zh", async () => {
      await page.getByRole("button", { name: "明天", exact: true }).click();
      await expect(page).toHaveURL(/\/zh\?date=tomorrow&category=music$/);
      await expect(page.getByRole("button", { name: /^明天 · \d/ })).toBeVisible();
    });
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// Group 2: Chinese content pages (E2E-35).
// - Each page has its Chinese h1 and moves <html lang> to zh after hydration.
// - The FAQ takedown answer links to the contact form with the takedown
//   option preselected.
// - Every internal link on them keeps /zh.
// ─────────────────────────────────────────────────────────────────────────────
test.describe("Chinese content pages", () => {
  test("/zh about, faq, contact, feedback, privacy: Chinese h1 and lang", async ({ page }) => {
    for (const [path, h1] of [
      ["/zh/about", "关于 SG Today"],
      ["/zh/faq", "常见问题"],
      ["/zh/contact", "联系我们"],
      ["/zh/feedback", "发送反馈"],
      ["/zh/privacy", "隐私政策"],
    ]) {
      await test.step(path, async () => {
        await page.goto(path);
        await expect(page.getByRole("heading", { level: 1 })).toHaveText(h1);
        await expect(page.locator("html")).toHaveAttribute("lang", /^zh/);
      });
    }
  });

  test("/zh/faq takedown answer preselects the takedown option", async ({ page }) => {
    await page.goto("/zh/faq");
    const takedown = page.locator("details#takedown");
    await takedown.locator("summary").click();
    await takedown.getByRole("link", { name: /^联系表单/ }).click();

    await expect(page).toHaveURL(/\/contact\?category=data-source$/);
    await expect(page.locator("#contact-category")).toHaveValue("data-source");
  });

  // FAQ answers are server components; the next-intl <Link> they render
  // (app/[locale]/faq/faq-data.zh.tsx) must keep /zh (#353).
  test("/zh/faq takedown link lands on /zh/contact", async ({ page }) => {
    await page.goto("/zh/faq");
    const takedown = page.locator("details#takedown");
    await takedown.locator("summary").click();
    await takedown.getByRole("link", { name: /^联系表单/ }).click();

    await expect(page).toHaveURL(/\/zh\/contact\?category=data-source$/);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("联系我们");
  });

  // The back, about, contact and FAQ links on these pages are rendered by
  // server components. On the prerendered /zh pages they pointed at the
  // English pages, while the client nav and footer kept /zh (#353).
  test("/zh about, faq, contact, feedback, privacy: every internal link keeps /zh", async ({
    page,
  }) => {
    for (const path of ["/zh/about", "/zh/faq", "/zh/contact", "/zh/feedback", "/zh/privacy"]) {
      await test.step(path, async () => {
        await page.goto(path);
        const hrefs = await page
          .locator('a[href^="/"]')
          .evaluateAll((links) => links.map((a) => a.getAttribute("href") ?? ""));
        expect(hrefs.length).toBeGreaterThan(0);
        expect(hrefs.filter((href) => !/^\/zh(?:[/?#]|$)/.test(href))).toEqual([]);
      });
    }
  });
});
