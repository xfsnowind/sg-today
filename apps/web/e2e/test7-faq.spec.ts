import { test, expect } from "@playwright/test";

/**
 * FAQ page + contact ?category= deep-link.
 *
 * Three top-level setups:
 *   /faq                        — page render + takedown anchor + outbound deep-link
 *   /contact?category=…         — query parsing (valid + bogus)
 *   /                           — footer link to FAQ
 */

test.describe("Test 7: FAQ page + contact querystring deep-link", () => {
  // Group A: /faq page. Render + takedown deep-link share the same goto.
  test("FAQ renders sections + takedown link → /contact?category=data-source", async ({ page }) => {
    await page.goto("/faq");
    await page.waitForLoadState("networkidle");

    // Static page render: heading + 3 audience-based sections + multiple details.
    await test.step("renders heading + sections + details", async () => {
      await expect(page.locator("h1")).toContainText(/FAQ|Frequently Asked/i);
      const body = page.locator("body");
      await expect(body).toContainText(/visitor/i);
      await expect(body).toContainText(/publisher|venue|organi[sz]er/i);
      await expect(body).toContainText(/partner|press/i);
      const detailsCount = await page.locator("details").count();
      expect(detailsCount).toBeGreaterThanOrEqual(9);
      await expect(page.locator("details#takedown")).toBeVisible();
    });

    // Expanding takedown surfaces the deep link to /contact?category=data-source.
    // Clicking it preselects the dropdown — guards the FAQ → contact handoff.
    await test.step("takedown link deep-links with category preselected", async () => {
      const takedownDetails = page.locator("details#takedown");
      await takedownDetails.locator("summary").click();
      const takedownLink = takedownDetails.locator('a[href*="category=data-source"]').first();
      await expect(takedownLink).toBeVisible();
      await takedownLink.click();
      await expect(page).toHaveURL(/\/contact\?category=data-source/);
      await expect(page.getByLabel(/issue type|category/i)).toHaveValue("data-source");
    });
  });

  // Group B: /contact ?category= query parsing. Two URLs, share form layout.
  test("contact ?category= preselects valid value, falls back to general for bogus", async ({
    page,
  }) => {
    // Valid category preselects.
    await test.step("?category=partnership → preselected", async () => {
      await page.goto("/contact?category=partnership");
      await page.waitForLoadState("networkidle");
      await expect(page.getByLabel(/issue type|category/i)).toHaveValue("partnership");
    });

    // Unknown category falls back to "general" (avoids leaking arbitrary input).
    await test.step("?category=bogus → general", async () => {
      await page.goto("/contact?category=bogus");
      await page.waitForLoadState("networkidle");
      await expect(page.getByLabel(/issue type|category/i)).toHaveValue("general");
    });
  });

  // Group C: footer link from /. Single goto, single test.
  test("footer links to /faq", async ({ page }) => {
    await page.goto("/");
    await page.waitForLoadState("networkidle");
    await expect(page.locator("footer").locator('a[href="/faq"]')).toBeVisible();
  });
});
