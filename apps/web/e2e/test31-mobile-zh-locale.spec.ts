/**
 * Chinese locale (mobile): switching language with home filters applied keeps
 * them, through the mobile `<select>` filters. Tier-2 case E2E-30.
 *
 * No particular data is needed: the selects carry the filter values, and
 * their option labels carry the language.
 *
 * Sister: test31-zh-locale.spec.ts (desktop pills and tabs).
 */
import { test, expect } from "@playwright/test";

test.describe("home filters across the language switch (mobile)", () => {
  test("switch to 中 keeps date + category, then a select change stays on /zh", async ({
    page,
  }) => {
    await page.goto("/?date=weekend&category=music");
    await expect(page.getByRole("combobox", { name: "Date filter" })).toHaveValue("weekend");

    await page
      .getByRole("navigation", { name: "Main navigation" })
      .getByRole("button", { name: "Switch to Chinese" })
      .click();
    await expect(page).toHaveURL(/\/zh\?date=weekend&category=music$/);

    const date = page.getByRole("combobox", { name: "日期筛选" });
    const category = page.getByRole("combobox", { name: "分类筛选" });

    await test.step("same filters selected, in Chinese", async () => {
      await expect(date).toHaveValue("weekend");
      await expect(category).toHaveValue("music");
      await expect(date.locator("option:checked")).toHaveText("本周末");
      await expect(category.locator("option:checked")).toContainText("音乐与夜生活");
    });

    await test.step("a select change stays on /zh", async () => {
      await date.selectOption("tomorrow");
      await expect(page).toHaveURL(/\/zh\?date=tomorrow&category=music$/);
      await expect(date).toHaveValue("tomorrow");
    });
  });
});
