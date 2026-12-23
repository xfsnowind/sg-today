import { test, expect } from "@playwright/test";

/**
 * Statically-generated route parity (`/events/[date]/[category]`).
 *
 * Each route is a separate test() — same shape of assertions but distinct URL,
 * so the README rule "consolidate when external conditions match" doesn't
 * apply (each path is a different external condition). Parametric `for…of`
 * keeps the surface symmetric.
 */

const ROUTES = [
  { path: "/events/today/music", dateText: "today", category: "Music" },
  { path: "/events/tomorrow/arts", dateText: "tomorrow", category: "Arts" },
  { path: "/events/weekend/food", dateText: "this weekend", category: "Food" },
  { path: "/events/week/sports", dateText: "this week", category: "Sports" },
  { path: "/events/next-week/family", dateText: "next week", category: "Family" },
  { path: "/events/today/workshops", dateText: "today", category: "Workshops" },
  { path: "/events/today/others", dateText: "today", category: "Others" },
];

test.describe("Test 5: SSG routes load correctly", () => {
  for (const route of ROUTES) {
    test(`${route.path} loads with correct filters`, async ({ page }) => {
      const response = await page.goto(route.path);
      await page.waitForLoadState("networkidle");

      // HTTP 200
      expect(response?.status()).toBe(200);

      // h1 contains the date text
      const h1 = page.locator("h1");
      await expect(h1).toContainText(route.dateText, { ignoreCase: true });

      // Top nav bar present (the one with logo + search, not RelatedLinks nav)
      const topNav = page.locator("nav").filter({ has: page.locator('a[href="/"]') });
      await expect(topNav).toBeVisible();

      // Footer present
      await expect(page.locator("footer")).toBeVisible({ timeout: 5000 });

      // The pressed category filter matches the route
      const activeCategory = page.locator('[role="group"] button[aria-pressed="true"]');
      await expect(activeCategory).toContainText(route.category, { ignoreCase: true });
    });
  }
});
