import { test, expect } from "@playwright/test";
import { openPage } from "./gate";

/**
 * The nav search box on a page that does not filter by itself (desktop).
 * E2E-06 of docs/test-plans/e2e-completion-plan.md.
 *
 * `/exhibitions` and `/concerts` filter in place and keep their path (test8,
 * test13). Every other page sends the search to the home page of its own
 * locale, so a search typed on `/zh/about` stays in Chinese.
 *
 * Sister: test19-mobile-search.spec.ts (the mobile overlay).
 */

test("E2E-06 a search from /about and /zh/about lands on that locale's home page", async ({
  page,
}) => {
  const CASES = [
    { from: "/about", home: "/", box: "Search events" },
    { from: "/zh/about", home: "/zh", box: "搜索活动" },
  ];
  for (const { from, home, box } of CASES) {
    await test.step(`${from} → ${home}?search=`, async () => {
      await openPage(page, from);
      await page.getByRole("searchbox", { name: box }).fill("jazz");
      await expect(page).toHaveURL(
        (url) => url.pathname === home && url.searchParams.get("search") === "jazz",
      );
      await expect(page.getByRole("searchbox", { name: box })).toHaveValue("jazz");
    });
  }
});
