import { test, expect, type Page } from "@playwright/test";
import { DAY, dayRows, mockEvents } from "./fixtures/events";

/**
 * Home time-of-day sections and cards under a fixed clock, on mobile. E2E-08
 * of docs/test-plans/e2e-completion-plan.md, with the rows of `dayRows`.
 *
 * Sister: test17-home-sections.spec.ts (desktop, also E2E-09 and E2E-10).
 */

const SECTION_NAMES = /^(Early Birds|Afternoon Plans|After Dark)$/;

const sectionOrder = (page: Page) =>
  page
    .getByRole("region", { name: SECTION_NAMES })
    .evaluateAll((els) => els.map((el) => el.ariaLabel));
const section = (page: Page, name: string) => page.getByRole("region", { name, exact: true });
const cardsIn = (page: Page, name: string) =>
  section(page, name).getByRole("heading", { level: 3 });

test.describe("E2E-08 time sections and cards (mobile)", () => {
  test("08:00: sections in time order, card anatomy, collapse", async ({ page }) => {
    await mockEvents(page, { rows: dayRows(DAY) });
    await page.goto(`/?mockDate=${DAY}T08:00:00`);
    // A fixture title, not a count: the server HTML is rendered from live
    // rows, and they can hold one Early Birds card too.
    await expect(cardsIn(page, "Early Birds")).toHaveText([`E2E yoga ${DAY}`]);

    expect(await sectionOrder(page)).toEqual(["Early Birds", "Afternoon Plans", "After Dark"]);
    await expect(page.getByText("Ended", { exact: true })).toHaveCount(0);

    await test.step("card anatomy: time, venue, price", async () => {
      const paid = page.getByRole("link", { name: new RegExp(`E2E pottery class ${DAY}`) });
      await expect(paid).toContainText("2:00 pm – 3:00 pm");
      await expect(paid).toContainText(`📍 Hall e2e-class-${DAY}`);
      await expect(paid).toContainText("$25–$40");
      await expect(
        page.getByRole("link", { name: new RegExp(`E2E yoga ${DAY}`) }),
      ).not.toContainText("$");
      await expect(
        page.getByRole("link", { name: new RegExp(`E2E night ${DAY} 0`) }),
      ).toContainText("Free – $19");
    });

    await test.step("View all expands to 12, the bottom Collapse returns to 10", async () => {
      await expect(cardsIn(page, "After Dark")).toHaveCount(10);
      await section(page, "After Dark").getByRole("button", { name: "View all 12 →" }).click();
      await expect(cardsIn(page, "After Dark")).toHaveCount(12);
      await section(page, "After Dark")
        .getByRole("button", { name: "Collapse After Dark" })
        .click();
      await expect(cardsIn(page, "After Dark")).toHaveCount(10);
    });
  });

  test("20:00: After Dark first, ended sections after it, sold out last", async ({ page }) => {
    await mockEvents(page, { rows: dayRows(DAY) });
    await page.goto(`/?mockDate=${DAY}T20:00:00`);
    await expect(cardsIn(page, "Early Birds")).toHaveText([`E2E yoga ${DAY}`]);

    expect(await sectionOrder(page)).toEqual(["After Dark", "Early Birds", "Afternoon Plans"]);
    for (const name of ["Early Birds", "Afternoon Plans"]) {
      await expect(section(page, name).getByRole("heading", { level: 2 })).toHaveText(/Ended$/);
    }
    await expect(cardsIn(page, "Afternoon Plans")).toHaveText([
      `E2E pottery class ${DAY}`,
      `E2E sold-out matinee ${DAY}`,
    ]);
  });
});
