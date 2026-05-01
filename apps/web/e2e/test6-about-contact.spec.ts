import { test, expect } from "@playwright/test";

/**
 * About + Contact pages.
 *
 * Three top-level setups so we can't fully consolidate:
 *   /about             — about page render + outbound link to contact
 *   /contact           — form submit + dropdown options (share setup)
 *   /                  — footer references both pages
 */

test.describe("Test 6: About + Contact pages", () => {
  // Group A: /about page. Single goto, single test.
  test("about renders mission + sources + links to contact", async ({ page }) => {
    // Prewarm /contact: this is the suite's first hit to that route, and
    // Turbopack's first-compile in CI dev mode can exceed the default 5s
    // expect timeout, causing the post-click toHaveURL below to flake.
    await page.goto("/contact");

    await page.goto("/about");
    await page.waitForLoadState("networkidle");

    await expect(page.locator("h1")).toContainText(/About SG Today|About/);
    // Mission copy
    await expect(page.locator("body")).toContainText(/non-commercial|aggregat/i);
    // Representative sources surfaced
    await expect(page.locator("body")).toContainText(/Eventbrite/);
    await expect(page.locator("body")).toContainText(/SISTIC/);
    await expect(page.locator("body")).toContainText(/National Gallery/);

    // Outbound to /contact resolves.
    const contactLink = page.locator('a[href="/contact"]').first();
    await expect(contactLink).toBeVisible();
    await contactLink.click();
    await expect(page).toHaveURL(/\/contact$/);
    await expect(page.locator("h1")).toContainText(/Contact/i);
  });

  // Group B: /contact page. Form-submit + dropdown both load /contact.
  test("contact form submission + category dropdown options", async ({ page }) => {
    // Stub the API so we don't actually call Resend.
    await page.route("**/api/contact", async (route) => {
      const body = JSON.parse(route.request().postData() ?? "{}");
      if (!body.email || !body.message || !body.category) {
        return route.fulfill({ status: 400, body: JSON.stringify({ error: "missing" }) });
      }
      return route.fulfill({ status: 200, body: JSON.stringify({ ok: true }) });
    });

    await page.goto("/contact");
    await page.waitForLoadState("networkidle");

    await expect(page.locator("h1")).toContainText(/Contact/i);

    // Dropdown surfaces the legally-important takedown / data-source option.
    await test.step("dropdown contains takedown / data-source option", async () => {
      const categorySelect = page.getByLabel(/issue type|category/i);
      const options = (await categorySelect.locator("option").allTextContents())
        .join(" ")
        .toLowerCase();
      expect(options).toMatch(/takedown|cease-and-desist|data source/);
    });

    // Submit button starts disabled, enables after required fields, calls API.
    await test.step("happy-path submit + confirmation", async () => {
      const submit = page.getByRole("button", { name: /send|submit/i });
      await expect(submit).toBeDisabled();

      await page.getByLabel(/email/i).fill("user@example.com");
      await page.getByLabel(/message/i).fill("This is a takedown test message.");

      const categorySelect = page.getByLabel(/issue type|category/i);
      await categorySelect.selectOption("data-source");
      await expect(categorySelect).toHaveValue("data-source");

      await expect(submit).toBeEnabled();
      await submit.click();
      await expect(page.locator("body")).toContainText(/thank|received|sent/i);
    });
  });

  // Group C: footer links from /. Single goto, single test.
  test("footer links to About + Contact", async ({ page }) => {
    await page.goto("/");
    await page.waitForLoadState("networkidle");

    const footer = page.locator("footer");
    await expect(footer).toBeVisible();
    await expect(footer.locator('a[href="/about"]')).toBeVisible();
    await expect(footer.locator('a[href="/contact"]')).toBeVisible();
  });
});
