/**
 * Mobile i18n — switcher reachability and locale routing (mobile).
 *
 * Covers viewport-specific concerns:
 *   - The compact "中" / "EN" button is reachable in mobile nav.
 *   - Clicking switches locale from /exhibitions → /zh/exhibitions.
 *   - /zh/exhibitions has the "Switch to English" button visible.
 *
 * Routed to Playwright mobile project via filename matching /test\d+-mobile/.
 *
 * Sister: test10-i18n.spec.ts (desktop locale routing / switcher).
 */

import { test, expect } from "@playwright/test";

// ─────────────────────────────────────────────────────────────────────────────
// Group 1: mobile nav switcher reachability.
// - On /exhibitions, the "中" button is visible in the mobile nav.
// - Clicking it routes to /zh/exhibitions and sets the cookie.
// ─────────────────────────────────────────────────────────────────────────────
test.describe("mobile nav switcher reachability", () => {
  test("中 switcher visible on /exhibitions; click → /zh/exhibitions; cookie set", async ({
    page,
  }) => {
    await page.goto("/exhibitions");
    await page.waitForLoadState("networkidle");

    // locale-switcher.tsx: when locale="en", aria-label = "Switch to Chinese".
    const switcher = page.locator('[aria-label="Switch to Chinese"]').first();
    await expect(switcher).toBeVisible();
    await expect(switcher).toContainText("中");

    await switcher.click();
    await expect(page).toHaveURL(/\/zh\/exhibitions\/?$/);

    // Cookie set.
    const cookies = await page.context().cookies();
    const localeCookie = cookies.find((c) => c.name === "sg-locale");
    expect(localeCookie?.value).toBe("zh");
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// Group 2: EN switcher reachable on /zh page.
// - On /zh/exhibitions, the "EN" button is visible in the mobile nav.
// ─────────────────────────────────────────────────────────────────────────────
test.describe("mobile EN switcher on /zh page", () => {
  test("EN switcher visible on /zh/exhibitions mobile nav", async ({ page }) => {
    await page.goto("/zh/exhibitions");
    await page.waitForLoadState("networkidle");

    // locale-switcher.tsx: when locale="zh", aria-label = "Switch to English".
    const switcher = page.locator('[aria-label="Switch to English"]').first();
    await expect(switcher).toBeVisible();
    await expect(switcher).toContainText("EN");
  });
});
