import { test, expect, type Page } from "@playwright/test";

/**
 * Production-build smoke (desktop): filter clicks commit their query to the
 * address bar, and `?mockDate=` does nothing. E2E-25 of
 * docs/test-plans/e2e-completion-plan.md.
 *
 * Only the production build shows either. On 2026-12-02 the chips and
 * visit-date Apply left the address bar unchanged there (router.replace on a
 * prerendered page), while the dev server, which renders per request, never
 * did. And the dev server honours `?mockDate=` by design.
 *
 * Runs only in the `prod` project, against `build:cf` served by wrangler. Not
 * in CI: run it by hand from apps/web, the second command in its own terminal:
 *   pnpm build:cf
 *   pnpm exec wrangler pages dev .vercel/output/static --port 8799 \
 *     --compatibility-flag nodejs_compat --compatibility-date 2024-09-23
 *   E2E_PROD=1 PLAYWRIGHT_BASE_URL=http://localhost:8799 pnpm test:e2e --project=prod
 *
 * Live data: the chips it clicks are whichever the page offers today.
 */

const param = (page: Page, name: string) => new URL(page.url()).searchParams.get(name);

const homeFilterBar = (page: Page) =>
  page.locator("div", { has: page.getByRole("tablist", { name: "Event categories" }) }).last();

// Clicks the first filter chip that is off and not "All", and expects it on.
async function clickAChip(page: Page) {
  const chip = page
    .getByRole("button", { pressed: false, name: /· \d+$/ })
    .filter({ hasNotText: /^(All|全部) · / })
    .first();
  // By label alone: the count after "·" can move once the client data lands.
  const label = ((await chip.textContent()) ?? "").split(" · ")[0].trim();
  await chip.click();
  await expect(page.getByRole("button", { name: new RegExp(`^${label} · \\d+$`) })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
}

async function pickFirstAndLastDay(page: Page, dialogName: string) {
  const dialog = page.getByRole("dialog", { name: dialogName });
  await expect(dialog).toBeVisible();
  const days = dialog.locator("[data-day-cell]:not([disabled])");
  await days.first().click();
  await days.last().click();
  await dialog.getByRole("button", { name: "Apply" }).click();
  await expect(dialog).toHaveCount(0);
}

test("E2E-25 home: a pill and a range commit to the address bar", async ({ page }) => {
  await page.goto("/");
  await homeFilterBar(page)
    .getByRole("button", { name: /^Tomorrow/ })
    .click();
  await expect(page).toHaveURL((url) => url.searchParams.get("date") === "tomorrow");

  await page.getByRole("button", { name: "Filter by dates" }).click();
  await pickFirstAndLastDay(page, "Choose dates");
  await expect.poll(() => [!!param(page, "from"), !!param(page, "to")]).toEqual([true, true]);
  await expect(page).toHaveURL((url) => !url.searchParams.has("date"));
});

test("E2E-25 /exhibitions: a chip and a visit date commit", async ({ page }) => {
  await page.goto("/exhibitions");
  await clickAChip(page);
  await expect(page).toHaveURL((url) => url.searchParams.has("filter"));

  await page.getByRole("button", { name: "Filter by visit dates" }).click();
  const dialog = page.getByRole("dialog", { name: "Choose visit dates" });
  await dialog.getByRole("button", { name: "Next 7 days" }).click();
  await dialog.getByRole("button", { name: "Apply" }).click();
  await expect.poll(() => [!!param(page, "from"), !!param(page, "to")]).toEqual([true, true]);
  await expect(page).toHaveURL((url) => url.searchParams.has("filter"));
});

test("E2E-25 /concerts and /zh/concerts: a chip commits, /zh stays under /zh", async ({ page }) => {
  for (const path of ["/concerts", "/zh/concerts"]) {
    await test.step(path, async () => {
      await page.goto(path);
      await clickAChip(page);
      await expect(page).toHaveURL(
        (url) => url.pathname === path && url.searchParams.has("filter"),
      );
    });
  }
});

// A mock day of the other kind than today (weekday or weekend) would change
// the fourth pill and the picker's month if it were honoured.
test("E2E-25 ?mockDate= changes nothing in the production build", async ({ page }) => {
  const now = new Date();
  const sgtWeekday = new Date(now.toLocaleString("en-US", { timeZone: "Asia/Singapore" })).getDay();
  const weekend = sgtWeekday === 0 || sgtWeekday === 6;
  const mock = weekend ? "2026-04-22T20:00:00" : "2026-04-25T20:00:00";
  await page.goto(`/?mockDate=${mock}`);

  const bar = homeFilterBar(page);
  await expect(bar.getByRole("button", { name: /^Today/ })).toBeVisible();
  await expect(bar.getByRole("button", { name: /^Next Week( · \d+)?$/ })).toHaveCount(
    weekend ? 1 : 0,
  );
  await expect(bar.getByRole("button", { name: /^This Week( · \d+)?$/ })).toHaveCount(
    weekend ? 0 : 1,
  );

  await page.getByRole("button", { name: "Filter by dates" }).click();
  const month = new Intl.DateTimeFormat("en-SG", {
    timeZone: "Asia/Singapore",
    month: "long",
    year: "numeric",
  }).format(now);
  await expect(page.getByRole("dialog", { name: "Choose dates" })).toContainText(month);
});
