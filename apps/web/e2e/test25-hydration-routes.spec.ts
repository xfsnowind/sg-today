import { test, expect, type Page } from "@playwright/test";
import {
  SHIFT_MS,
  expectCleanHydration,
  installHydrationProbe,
  serveBuildHtml,
} from "./fixtures/hydration";

/**
 * test14's two hydration checks on the routes it does not visit (desktop).
 * E2E-26 of docs/test-plans/e2e-completion-plan.md.
 *
 * - Group 1: the page hydrates with the browser clock two days and five hours
 *   past the server's, the gap a visitor sees on a prerendered page.
 * - Group 2: the page hydrates from its query-less HTML under a filtered URL,
 *   then applies the URL. The nav SearchBar reads `?search=` on every page, so
 *   `/about` is in the list.
 *
 * Sister: test25-mobile-hydration-routes.spec.ts (same routes, mobile).
 */

const ROUTES = [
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
    route: "/zh?date=weekend&category=tech",
    applied: (page) =>
      expect(page.getByRole("group").getByRole("button", { name: /科技/ })).toHaveAttribute(
        "aria-pressed",
        "true",
      ),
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
    applied: (page) =>
      expect(page.getByRole("searchbox", { name: "Search events" })).toHaveValue("jazz"),
  },
];

test.describe("E2E-26 more routes survive a build-to-visit clock gap", () => {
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

test.describe("E2E-26 more routes hydrate when opened with a query string", () => {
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
