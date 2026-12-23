/**
 * Contact form failures (desktop): a 500 or a 429 from /api/contact shows an
 * error, keeps what the visitor typed, and lets them send again. Tier-2 case
 * E2E-36.
 *
 * /api/contact is stubbed with page.route, so nothing reaches Resend.
 * The error line has no role or live region (contact-form.tsx), so it is found
 * as the form's only paragraph.
 *
 * Sister: test6-about-contact.spec.ts (the happy path).
 */
import { test, expect, type Page } from "@playwright/test";
import { openPage } from "./gate";

async function fillForm(page: Page) {
  await page.getByLabel("Name").fill("Ann Tan");
  await page.getByLabel(/^Email/).fill("ann@example.com");
  await page.getByLabel("Issue type").selectOption("partnership");
  await page.getByLabel(/^Message/).fill("We run a venue and want to list our events.");
}

async function expectFormKept(page: Page) {
  await expect(page.getByLabel("Name")).toHaveValue("Ann Tan");
  await expect(page.getByLabel(/^Email/)).toHaveValue("ann@example.com");
  await expect(page.getByLabel("Issue type")).toHaveValue("partnership");
  await expect(page.getByLabel(/^Message/)).toHaveValue(
    "We run a venue and want to list our events.",
  );
  await expect(page.getByRole("button", { name: "Send message" })).toBeEnabled();
}

test.describe("contact form failures", () => {
  test("500 then 429: error shown, values kept, button usable again", async ({ page }) => {
    const statuses = [500, 429];
    const sent: unknown[] = [];
    await page.route("**/api/contact", (route) => {
      sent.push(route.request().postDataJSON());
      const status = statuses[sent.length - 1] ?? 500;
      return route.fulfill({ status, json: { error: status === 429 ? "Too many" : "boom" } });
    });

    await openPage(page, "/contact");
    await fillForm(page);
    const form = page.locator("form");
    const errorLine = form.locator("p");

    for (const status of statuses) {
      await test.step(`a ${status} reply`, async () => {
        await page.getByRole("button", { name: "Send message" }).click();
        await expect(errorLine).toBeVisible();
        await expect(errorLine).not.toHaveText("");
        await expectFormKept(page);
        await expect(page.getByRole("heading", { name: "Thanks — we got it." })).toHaveCount(0);
      });
    }

    expect(sent).toHaveLength(2);
    expect(sent[0]).toEqual({
      name: "Ann Tan",
      email: "ann@example.com",
      category: "partnership",
      message: "We run a venue and want to list our events.",
    });
  });

  // contact-form.tsx:58 reads t("errorBody") from `contact.form`, and neither
  // messages/en.json nor messages/zh.json has that key. next-intl returns the
  // key path, so the `??` fallback never runs and the visitor reads
  // "contact.form.errorBody". Remove the annotation when the message exists.
  test("the error line is a sentence, not a message key", async ({ page }) => {
    test.fail(true, "contact.form.errorBody is missing from messages/*.json");
    await page.route("**/api/contact", (route) =>
      route.fulfill({ status: 500, json: { error: "boom" } }),
    );
    await openPage(page, "/contact");
    await fillForm(page);
    await page.getByRole("button", { name: "Send message" }).click();
    // Assert the defect, not the fallback's wording: whatever sentence the
    // fixed key holds, the visitor no longer reads a key path.
    const errorLine = page.locator("form").locator("p");
    await expect(errorLine).toBeVisible();
    await expect(errorLine).not.toContainText("contact.form.");
  });
});
