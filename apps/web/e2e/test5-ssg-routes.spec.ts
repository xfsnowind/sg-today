import { test, expect } from "@playwright/test";

const ROUTES = [
  { path: "/events/today/music", dateText: "today", category: "Music" },
  { path: "/events/tomorrow/arts", dateText: "tomorrow", category: "Arts" },
  { path: "/events/weekend/food", dateText: "this weekend", category: "Food" },
  { path: "/events/week/sports", dateText: "this week", category: "Sports" },
  { path: "/events/next-week/family", dateText: "next week", category: "Family" },
  { path: "/events/today/free", dateText: "today", category: "Free" },
  { path: "/events/today/workshops", dateText: "today", category: "Workshops" },
  { path: "/events/today/others", dateText: "today", category: "Others" },
];

test.describe("Test 5: SSG routes load correctly", () => {
  for (const route of ROUTES) {
    test(`${route.path} loads with correct filters`, async ({ page }) => {
      const response = await page.goto(route.path);

      // HTTP 200
      expect(response?.status()).toBe(200);

      // h1 contains the date text
      const h1 = page.locator("h1");
      await expect(h1).toContainText(route.dateText, { ignoreCase: true });

      // Nav bar present
      await expect(page.locator("nav")).toBeVisible();

      // Footer present
      await expect(page.locator("footer")).toBeVisible();

      // Active category tab matches route
      const activeTab = page.locator('[role="tab"][aria-selected="true"]');
      await expect(activeTab).toContainText(route.category, { ignoreCase: true });
    });
  }
});
