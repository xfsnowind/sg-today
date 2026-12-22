/**
 * Clock edges on the home page (desktop): the date pills and the exhibition
 * status pill switch at the right instant under `?mockDate=`. Tier-3 case
 * E2E-48, the part a browser fixture can reach.
 *
 * - Pills: Friday 23:59 still offers "This Week"; Saturday 00:01 swaps it for
 *   "Next Week".
 * - Status: the Asian Civilisations Museum keeps 10:00-19:00, to 21:00 on
 *   Fridays (lib/museum-hours.ts). One fixture exhibition is read at each
 *   boundary: opening soon before 10:00, open at 10:00, closed at 20:00 on a
 *   Thursday, closing soon at 20:00 on a Friday, closed at 21:00.
 *
 * Not covered: which events a 23:59 or 00:01 view lists. The day window is a
 * PostgREST predicate, and a page.route fixture answers every read with the
 * same rows, so it cannot show the window moving. That needs the query layer
 * against a seeded database.
 */
import { test, expect, type Page } from "@playwright/test";
import { fixtureEvent, mockEvents } from "./tier2-fixtures";

const EXHIBITION = fixtureEvent({
  title: "E2E Silk Road Treasures",
  source: "natgallery",
  start_time: "2026-04-01T00:00:00+08:00",
  end_time: "2026-06-30T00:00:00+08:00",
  venue: {
    id: "e2e-acm",
    name: "Asian Civilisations Museum",
    address: null,
    area: null,
    location: null,
    website: null,
  },
});

// "This Weekend" must not match, so the label ends or the count suffix follows.
const weekPills = (page: Page) =>
  page.getByRole("button", { name: /^(This Week|Next Week)( ·|$)/ });

test.describe("clock edges", () => {
  test("Friday 23:59 offers This Week, Saturday 00:01 offers Next Week", async ({ page }) => {
    await page.goto("/?mockDate=2026-04-24T23:59:00");
    await expect(weekPills(page)).toHaveText([/^This Week/]);

    await page.goto("/?mockDate=2026-04-25T00:01:00");
    await expect(weekPills(page)).toHaveText([/^Next Week/]);
  });

  test("the museum status pill switches at opening and at the Friday close", async ({ page }) => {
    await mockEvents(page, [EXHIBITION]);
    const card = page
      .getByRole("region", { name: "Exhibitions and Attractions" })
      .getByRole("listitem")
      .filter({ hasText: EXHIBITION.title });

    for (const [mockDate, status] of [
      ["2026-04-23T09:59:00", "Opening soon"],
      ["2026-04-23T10:00:00", "Open now"],
      ["2026-04-23T20:00:00", "Closed"],
      ["2026-04-24T20:00:00", "Closing soon"],
      ["2026-04-24T21:00:00", "Closed"],
    ]) {
      await test.step(`${mockDate}: ${status}`, async () => {
        await page.goto(`/?mockDate=${mockDate}`);
        await expect(card.getByText(/^(Open now|Opening soon|Closing soon|Closed)$/)).toHaveText(
          status,
        );
      });
    }
  });
});
