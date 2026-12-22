import { test, expect, type Page } from "@playwright/test";
import {
  SHIFT_MS,
  expectCleanHydration,
  installHydrationProbe,
  serveBuildHtml,
} from "./fixtures/hydration";

/**
 * test14's two hydration checks on mobile, which renders a different filter
 * bar (the `<select>` pills) and the search overlay. E2E-26 of
 * docs/test-plans/e2e-completion-plan.md, test14's own routes included.
 *
 * Sister: test25-hydration-routes.spec.ts (desktop).
 */

const ROUTES = [
  "/",
  "/events/today",
  "/exhibitions",
  "/concerts",
  "/zh",
  "/events/today/music",
  "/events/weekend",
  "/zh/exhibitions",
  "/zh/concerts",
  "/about",
  "/faq",
  "/contact",
  "/feedback",
  "/privacy",
];

const QUERY_ROUTES: Array<{ route: string; applied: (page: Page) => Promise<void> }> = [
  {
    // `weekend`, not `week`: on an SGT weekend the select offers `next-week`
    // in place of `week`, so `week` would read back as the first option.
    route: "/zh?date=weekend&category=tech",
    applied: async (page) => {
      await expect(page.getByRole("combobox", { name: "日期筛选" })).toHaveValue("weekend");
      await expect(page.getByRole("combobox", { name: "分类筛选" })).toHaveValue("tech");
    },
  },
  {
    route: "/zh/concerts?filter=has-tickets",
    applied: (page) => expect(page.getByText(/符合的演唱会/)).toBeVisible(),
  },
  {
    route: "/zh/exhibitions?filter=free",
    applied: (page) => expect(page.getByText(/^\d+ 个结果$/)).toBeVisible(),
  },
  {
    route: "/about?search=jazz",
    applied: async (page) => {
      await page.getByRole("button", { name: "Open search" }).tap();
      await expect(page.getByRole("searchbox", { name: "Search events" })).toHaveValue("jazz");
    },
  },
];

test.describe("E2E-26 routes survive a build-to-visit clock gap (mobile)", () => {
  for (const route of ROUTES) {
    test(`${route} hydrates without a mismatch two days after render`, async ({ page }) => {
      test.slow();
      await installHydrationProbe(page);
      await page.clock.setFixedTime(Date.now() + SHIFT_MS);
      const response = await page.goto(route);
      expect(response?.status()).toBe(200);
      await expectCleanHydration(page);
    });
  }
});

test.describe("E2E-26 routes hydrate when opened with a query string (mobile)", () => {
  for (const { route, applied } of QUERY_ROUTES) {
    test(`${route} hydrates without a mismatch, then applies the URL`, async ({ page }) => {
      test.slow();
      await installHydrationProbe(page);
      await serveBuildHtml(page, route);
      const response = await page.goto(route);
      expect(response?.status()).toBe(200);
      await expectCleanHydration(page);
      await applied(page);
    });
  }
});
