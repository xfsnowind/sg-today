import { test, expect } from "@playwright/test";

test.describe("Test 7: FAQ page + contact querystring deep-link", () => {
  test("FAQ page renders sections, expandable items, and links back", async ({ page }) => {
    await page.goto("/faq");
    await page.waitForLoadState("networkidle");

    // Heading
    await expect(page.locator("h1")).toContainText(/FAQ|Frequently Asked/i);

    // Three audience-based sections
    const body = page.locator("body");
    await expect(body).toContainText(/visitor/i);
    await expect(body).toContainText(/publisher|venue|organi[sz]er/i);
    await expect(body).toContainText(/partner|press/i);

    // Multiple <details> elements
    const detailsCount = await page.locator("details").count();
    expect(detailsCount).toBeGreaterThanOrEqual(9);

    // Takedown question is reachable and links back to /contact (deep-link
    // tested in the next case). Earlier this assertion checked for explicit
    // robots.txt copy; that question was removed in favour of a softer FAQ
    // that doesn't surface backend mechanics to visitors.
    const takedownDetails = page.locator("details#takedown");
    await expect(takedownDetails).toBeVisible();
  });

  test("FAQ takedown link deep-links to contact with category preselected", async ({ page }) => {
    await page.goto("/faq");
    await page.waitForLoadState("networkidle");

    // Expand the takedown details (the answer link is hidden inside <details>)
    const takedownDetails = page.locator("details#takedown");
    await takedownDetails.locator("summary").click();

    // Find the link with the data-source category inside the now-open details
    const takedownLink = takedownDetails.locator('a[href*="category=data-source"]').first();
    await expect(takedownLink).toBeVisible();
    await takedownLink.click();

    await expect(page).toHaveURL(/\/contact\?category=data-source/);

    // Form dropdown should be preselected to data-source
    const categorySelect = page.getByLabel(/issue type|category/i);
    await expect(categorySelect).toHaveValue("data-source");
  });

  test("contact page accepts ?category= querystring for any valid category", async ({ page }) => {
    await page.goto("/contact?category=partnership");
    await page.waitForLoadState("networkidle");

    const categorySelect = page.getByLabel(/issue type|category/i);
    await expect(categorySelect).toHaveValue("partnership");
  });

  test("contact page falls back to default for unknown category", async ({ page }) => {
    await page.goto("/contact?category=bogus");
    await page.waitForLoadState("networkidle");

    const categorySelect = page.getByLabel(/issue type|category/i);
    await expect(categorySelect).toHaveValue("general");
  });

  test("footer contains FAQ link", async ({ page }) => {
    await page.goto("/");
    await page.waitForLoadState("networkidle");

    const footer = page.locator("footer");
    await expect(footer.locator('a[href="/faq"]')).toBeVisible();
  });
});
