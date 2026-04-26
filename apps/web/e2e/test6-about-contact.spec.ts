import { test, expect } from "@playwright/test";

test.describe("Test 6: About + Contact pages", () => {
  test("about page renders mission, sources, and links to contact", async ({ page }) => {
    await page.goto("/about");
    await page.waitForLoadState("networkidle");

    await expect(page.locator("h1")).toContainText(/About SG Today|About/);

    // Mission language
    await expect(page.locator("body")).toContainText(/non-commercial|aggregat/i);

    // Some representative sources surfaced
    await expect(page.locator("body")).toContainText(/Eventbrite/);
    await expect(page.locator("body")).toContainText(/SISTIC/);
    await expect(page.locator("body")).toContainText(/National Gallery/);

    // Contact link works
    const contactLink = page.locator('a[href="/contact"]').first();
    await expect(contactLink).toBeVisible();
    await contactLink.click();
    await expect(page).toHaveURL(/\/contact$/);
    await expect(page.locator("h1")).toContainText(/Contact/i);
  });

  test("contact form submits successfully and shows confirmation", async ({ page }) => {
    // Stub the API so we don't actually call Resend
    await page.route("**/api/contact", async (route) => {
      const req = route.request();
      const body = JSON.parse(req.postData() ?? "{}");
      // Echo the category back so we can assert it was sent through
      if (!body.email || !body.message || !body.category) {
        return route.fulfill({ status: 400, body: JSON.stringify({ error: "missing" }) });
      }
      return route.fulfill({ status: 200, body: JSON.stringify({ ok: true }) });
    });

    await page.goto("/contact");
    await page.waitForLoadState("networkidle");

    // Heading visible
    await expect(page.locator("h1")).toContainText(/Contact/i);

    // Submit button starts disabled
    const submit = page.getByRole("button", { name: /send|submit/i });
    await expect(submit).toBeDisabled();

    // Fill form
    await page.getByLabel(/email/i).fill("user@example.com");
    await page.getByLabel(/message/i).fill("This is a takedown test message.");

    // Pick the data-source / takedown category
    const categorySelect = page.getByLabel(/issue type|category/i);
    await categorySelect.selectOption("data-source");
    await expect(categorySelect).toHaveValue("data-source");

    // Now enabled
    await expect(submit).toBeEnabled();
    await submit.click();

    // Confirmation
    await expect(page.locator("body")).toContainText(/thank|received|sent/i);
  });

  test("contact form dropdown contains takedown / cease-and-desist option", async ({ page }) => {
    await page.goto("/contact");
    await page.waitForLoadState("networkidle");

    const categorySelect = page.getByLabel(/issue type|category/i);
    const options = await categorySelect.locator("option").allTextContents();
    const all = options.join(" ").toLowerCase();
    expect(all).toMatch(/takedown|cease-and-desist|data source/);
  });

  test("footer contains About + Contact links", async ({ page }) => {
    await page.goto("/");
    await page.waitForLoadState("networkidle");

    const footer = page.locator("footer");
    await expect(footer).toBeVisible();
    await expect(footer.locator('a[href="/about"]')).toBeVisible();
    await expect(footer.locator('a[href="/contact"]')).toBeVisible();
  });
});
