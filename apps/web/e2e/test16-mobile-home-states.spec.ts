import { test, expect, type Page } from "@playwright/test";
import {
  DAY,
  HEADLINE,
  MOCK,
  ROWS,
  SAT,
  mockEvents,
  railCards,
  readSettled,
  timelineCards,
} from "./fixtures/events";

/**
 * Home result states on mobile, where the date and category filters are two
 * `<select>` pills: the empty state and its recovery chips, the fetch error and
 * Retry, and the headline count. E2E-02, -03 and -11 of
 * docs/test-plans/e2e-completion-plan.md.
 *
 * Every `events` read is answered from fixtures/events.ts. `?mockDate=` pins
 * the client clock to Friday 24 Apr 2026, 14:00 SGT.
 *
 * Sister: test16-home-states.spec.ts.
 */

const dateSelect = (page: Page) => page.getByRole("combobox", { name: "Date filter" });
const categorySelect = (page: Page) => page.getByRole("combobox", { name: "Category filter" });
// The visible pill label sits next to its transparent <select>.
const datePill = (page: Page) => dateSelect(page).locator("..");

// ─────────────────────────────────────────────────────────────────────────────
// E2E-02: browse empty state and its recovery chips.
// ─────────────────────────────────────────────────────────────────────────────
test.describe("E2E-02 browse empty state (mobile)", () => {
  const CHIPS = [
    { chip: "This weekend", query: "date=weekend", date: "weekend", shown: "Tomorrow" },
    { chip: "Today, all categories", query: "", date: "today", shown: "After Dark" },
    { chip: "This week", query: "date=week", date: "week", shown: "Today" },
  ];

  for (const { chip, query, date, shown } of CHIPS) {
    test(`"${chip}" chip commits its view`, async ({ page }) => {
      const mock = await mockEvents(page);
      await page.goto(`/?date=tomorrow&category=music&mockDate=${MOCK}`);
      await expect(page.getByText("Nothing here yet")).toBeVisible();
      await readSettled(page, mock);

      mock.rows = ROWS;
      await page.getByRole("button", { name: chip, exact: true }).click();

      const expectView = async () => {
        await expect(page).toHaveURL(
          (url) =>
            url.search === `?${query ? `${query}&` : ""}mockDate=${encodeURIComponent(MOCK)}`,
        );
        await expect(dateSelect(page)).toHaveValue(date);
        await expect(categorySelect(page)).toHaveValue("all");
        await expect(datePill(page)).toContainText(/ · \d+/);
        await expect(page.getByRole("region", { name: shown, exact: true })).toBeVisible();
        await expect(page.getByText("Nothing here yet")).toHaveCount(0);
      };
      await test.step("URL, selects and sections agree", expectView);
      await test.step("a reload shows the same view", async () => {
        await page.reload();
        await expectView();
      });
    });
  }

  test(`"This week" from a date range drops from/to`, async ({ page }) => {
    const mock = await mockEvents(page);
    await page.goto(`/?from=2026-04-27&to=2026-04-28&category=music&mockDate=${MOCK}`);
    await expect(page.getByText("Nothing here yet")).toBeVisible();
    await readSettled(page, mock);

    mock.rows = ROWS;
    await page.getByRole("button", { name: "This week", exact: true }).click();
    await expect(page).toHaveURL(
      (url) => url.search === `?date=week&mockDate=${encodeURIComponent(MOCK)}`,
    );
    await expect(dateSelect(page)).toHaveValue("week");
    await expect(page.getByRole("button", { name: "Filter by dates" })).not.toContainText("→");
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// E2E-03: a failed read shows the error line, and Retry recovers.
// ─────────────────────────────────────────────────────────────────────────────
test("E2E-03 a failed read shows the error with Retry, which recovers (mobile)", async ({
  page,
}) => {
  const mock = await mockEvents(page);
  await page.goto(`/?mockDate=${MOCK}`);
  await expect(page.getByText("Nothing here yet")).toBeVisible();
  await readSettled(page, mock);

  mock.offline = true;
  await dateSelect(page).selectOption("tomorrow");
  const retry = page.getByRole("button", { name: "Retry" });
  await expect(page.getByText(/Couldn’t load events/)).toBeVisible();
  await expect(page.getByRole("link", { name: "Tell us" })).toHaveAttribute("href", "/contact");

  mock.offline = false;
  mock.rows = ROWS;
  await retry.click();
  await expect(page.getByRole("heading", { level: 3, name: "E2E Saturday walk" })).toBeVisible();
  await expect(page.getByText(/Couldn’t load events/)).toHaveCount(0);
});

// ─────────────────────────────────────────────────────────────────────────────
// E2E-11: the headline number is the number of cards on screen.
// ─────────────────────────────────────────────────────────────────────────────
test.describe("E2E-11 headline count (mobile)", () => {
  test("hero, date pill and cards agree on today", async ({ page }) => {
    await mockEvents(page, HEADLINE);
    await page.goto(`/?mockDate=${MOCK}`);
    await expect(railCards(page)).toHaveCount(2);
    await expect(timelineCards(page)).toHaveCount(3);
    await expect(page.getByRole("heading", { level: 1 })).toContainText(/\D5 events$/);
    await expect(datePill(page)).toContainText("Today · 5");
  });

  // On mobile the count rides on the date pill, which reads "Custom dates".
  test("hero, date pill and cards agree on a range", async ({ page }) => {
    await mockEvents(page, HEADLINE);
    await page.goto(`/?from=${DAY}&to=${SAT}&mockDate=${MOCK}`);
    await expect(railCards(page)).toHaveCount(2);
    await expect(timelineCards(page)).toHaveCount(3);
    await expect(page.getByRole("heading", { level: 1 })).toContainText(/\D5 events$/);
    await expect(datePill(page)).toContainText("Custom dates · 5");
  });
});
