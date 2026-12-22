import { test, expect } from "@playwright/test";

/**
 * The mobile search overlay on the home page. E2E-07 of
 * docs/test-plans/e2e-completion-plan.md.
 *
 * Sister: test19-search.spec.ts (desktop, search from other pages).
 */

test("E2E-07 overlay opens focused, writes ?search=, Escape closes and keeps it", async ({
  page,
}) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Open search" }).tap();
  const box = page.getByRole("searchbox", { name: "Search events" });
  await expect(box).toBeVisible();
  await expect(box).toBeFocused();

  await page.keyboard.type("jazz");
  await expect(page).toHaveURL((url) => url.searchParams.get("search") === "jazz");

  await page.keyboard.press("Escape");
  await expect(box).toHaveCount(0);
  await expect(page).toHaveURL((url) => url.searchParams.get("search") === "jazz");
});
