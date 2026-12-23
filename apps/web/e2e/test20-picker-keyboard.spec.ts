import { test, expect, type Locator, type Page } from "@playwright/test";

/**
 * The date-range picker by keyboard, and its draft after the value changed
 * while it was closed (desktop). E2E-18 and E2E-19 of
 * docs/test-plans/e2e-completion-plan.md.
 *
 * The home picker runs under `?mockDate=` (Wednesday 8 Jul 2026), so its days
 * are fixed. `/exhibitions` reads the real clock, so its test picks the first
 * and last selectable day of the month on screen.
 *
 * test12 and test9 cover the pointer flows of the same two pickers.
 */

const MOCK = "2026-07-08T14:00:00";

// Every Tab, one more round than the dialog has controls, keeps focus inside.
async function expectTabTrapped(page: Page, dialog: Locator) {
  const controls = await dialog.locator("button:not([disabled]), [tabindex='0']").count();
  for (let i = 0; i < controls + 2; i++) {
    await page.keyboard.press("Tab");
    expect(await dialog.evaluate((el) => el.contains(document.activeElement))).toBe(true);
  }
}

const range = (page: Page) => {
  const url = new URL(page.url());
  return [url.searchParams.get("from"), url.searchParams.get("to")];
};

// ─────────────────────────────────────────────────────────────────────────────
// E2E-18: Tab stays in the dialog, Enter on a picked day commits, Escape
// closes without a change, and focus goes back to the trigger each time.
// ─────────────────────────────────────────────────────────────────────────────
test.describe("E2E-18 picker keyboard and focus", () => {
  test("home", async ({ page }) => {
    await page.goto(`/?mockDate=${MOCK}`);
    const trigger = page.getByRole("button", { name: "Filter by dates" });
    const dialog = page.getByRole("dialog", { name: "Choose dates" });
    await trigger.click();
    await expect(dialog).toBeVisible();

    await test.step("Tab stays inside the dialog", () => expectTabTrapped(page, dialog));

    await test.step("Enter on the picked end day commits from/to", async () => {
      await dialog.getByRole("button", { name: "11 July 2026" }).click();
      await dialog.getByRole("button", { name: "12 July 2026" }).click();
      await page.keyboard.press("Enter");
      await expect(dialog).toHaveCount(0);
      await expect.poll(() => range(page)).toEqual(["2026-07-11", "2026-07-12"]);
      await expect(trigger).toBeFocused();
    });

    await test.step("Escape closes without changing the URL", async () => {
      await trigger.click();
      await dialog.getByRole("button", { name: "15 July 2026" }).click();
      await page.keyboard.press("Escape");
      await expect(dialog).toHaveCount(0);
      expect(range(page)).toEqual(["2026-07-11", "2026-07-12"]);
      await expect(trigger).toBeFocused();
    });
  });

  test("/exhibitions", async ({ page }) => {
    await page.goto("/exhibitions");
    const trigger = page.getByRole("button", { name: "Filter by visit dates" });
    const dialog = page.getByRole("dialog", { name: "Choose visit dates" });
    await trigger.click();
    await expect(dialog).toBeVisible();
    const days = dialog.locator("[data-day-cell]:not([disabled])");

    await test.step("Tab stays inside the dialog", () => expectTabTrapped(page, dialog));

    await test.step("Enter on the picked end day commits from/to", async () => {
      await days.first().click();
      await days.last().click();
      await page.keyboard.press("Enter");
      await expect(dialog).toHaveCount(0);
      await expect
        .poll(() => range(page).every((d) => /^\d{4}-\d{2}-\d{2}$/.test(d ?? "")))
        .toBe(true);
      await expect(trigger).toBeFocused();
    });

    await test.step("Escape closes without changing the URL", async () => {
      const committed = range(page);
      await trigger.click();
      await days.first().click();
      await page.keyboard.press("Escape");
      await expect(dialog).toHaveCount(0);
      expect(range(page)).toEqual(committed);
      await expect(trigger).toBeFocused();
    });
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// The last month's "Next month" button disables itself under the focus, and
// focus falls out of the dialog to the page body. The keys still work there.
// ─────────────────────────────────────────────────────────────────────────────
test("keys reach the picker after a month button disabled itself under the focus", async ({
  page,
}) => {
  await page.goto(`/?mockDate=${MOCK}`);
  const trigger = page.getByRole("button", { name: "Filter by dates" });
  const dialog = page.getByRole("dialog", { name: "Choose dates" });
  const nextMonth = dialog.getByRole("button", { name: "Next month" });
  // 30 days ahead of 8 July end in August, so one click reaches the last month.
  const pageToLastMonth = async () => {
    await nextMonth.click();
    await expect(nextMonth).toBeDisabled();
    await expect.poll(() => page.evaluate(() => document.activeElement?.tagName)).toBe("BODY");
  };

  await test.step("Enter commits the draft", async () => {
    await trigger.click();
    await dialog.getByRole("button", { name: "11 July 2026" }).click();
    await pageToLastMonth();
    await page.keyboard.press("Enter");
    await expect(dialog).toHaveCount(0);
    await expect.poll(() => range(page)).toEqual(["2026-07-11", null]);
    await expect(trigger).toBeFocused();
  });

  await test.step("Tab goes back into the dialog", async () => {
    await trigger.click();
    await pageToLastMonth();
    await page.keyboard.press("Tab");
    await expect(dialog.getByRole("button", { name: "Previous month" })).toBeFocused();
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// E2E-19: a pill clears the range while the picker is closed. On the next
// open the draft is that empty value, not the range it last showed.
// ─────────────────────────────────────────────────────────────────────────────
test("E2E-19 the draft follows a value cleared while the picker was closed", async ({ page }) => {
  await page.goto(`/?from=2026-07-11&to=2026-07-12&mockDate=${MOCK}`);
  const trigger = page.getByRole("button", { name: "Filter by dates" });
  const dialog = page.getByRole("dialog", { name: "Choose dates" });
  const pressedDays = dialog.getByRole("button", { pressed: true });

  await test.step("open on the range: its two days are pressed", async () => {
    await trigger.click();
    await expect(pressedDays).toHaveCount(2);
    await page.keyboard.press("Escape");
  });

  await page
    .locator("div", { has: page.getByRole("group", { name: "Event categories" }) })
    .last()
    .getByRole("button", { name: /^Tomorrow/ })
    .click();
  await expect.poll(() => range(page)).toEqual([null, null]);

  await trigger.click();
  await expect(dialog).toBeVisible();
  await expect(pressedDays).toHaveCount(0);
  await expect(dialog.getByRole("button", { name: "Apply" })).toBeDisabled();
});
