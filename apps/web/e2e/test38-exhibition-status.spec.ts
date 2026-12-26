/**
 * Exhibition status (desktop): the "Recently ended" archive on /exhibitions,
 * and the Open now / Closed pill on the home exhibition rail. Tier-2 cases
 * E2E-43 and E2E-44.
 *
 * The archive reads live data: /exhibitions renders on the server and does not
 * refetch, so page.route cannot reach it. The test fails rather than skips
 * when the archive is missing, on the plan's assumption that ended rows always
 * exist once the no-data gate passes.
 *
 * The status pill uses fixed data (tier2-fixtures.ts): one long-running
 * National Gallery exhibition, opened under `?mockDate=` on a Wednesday. The
 * gallery keeps 10:00-19:00 (lib/museum-hours.ts).
 */
import { test, expect, type Page } from "@playwright/test";
import { fixtureEvent, mockEvents } from "./tier2-fixtures";

// ─────────────────────────────────────────────────────────────────────────────
// Group 1: Recently ended archive (E2E-43).
// - "Recently ended (N)" with N > 0, closed by default.
// - Expanding it lists N cards, at most 12.
// ─────────────────────────────────────────────────────────────────────────────
test.describe("/exhibitions recently ended archive", () => {
  test("summary names N, expanding lists the cards", async ({ page }) => {
    await page.goto("/exhibitions");
    const summary = page.getByText(/^Recently ended \(\d+\)$/);
    await expect(summary).toBeVisible();
    const n = Number(/\((\d+)\)/.exec((await summary.textContent()) ?? "")?.[1]);
    expect(n).toBeGreaterThan(0);

    const archive = page.locator("details", { has: summary });
    const cards = archive.getByRole("heading", { level: 3 });
    await expect(cards.first()).toBeHidden();

    await summary.click();
    await expect(cards).toHaveCount(Math.min(n, 12));
    for (const card of await cards.all()) await expect(card).toBeVisible();
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// Group 2: home rail status pill (E2E-44).
// - The same card says Open now at 10:00 and Closed at 20:00.
// - On a multi-day view the pill is not shown.
// ─────────────────────────────────────────────────────────────────────────────
const DAY = "2026-04-22";
const EXHIBITION = fixtureEvent({
  title: "E2E Light and Shadow",
  source: "natgallery",
  start_time: "2026-04-01T00:00:00+08:00",
  end_time: "2026-06-30T00:00:00+08:00",
  venue: {
    id: "e2e-natgallery",
    name: "National Gallery Singapore",
    address: null,
    area: null,
    location: null,
    website: null,
  },
});

function railCard(page: Page) {
  return page
    .getByRole("region", { name: "Exhibitions and Attractions" })
    .getByRole("listitem")
    .filter({ hasText: EXHIBITION.title });
}

test.describe("home exhibition rail status pill", () => {
  test("Open now at 10:00, Closed at 20:00, no pill on the weekend view", async ({ page }) => {
    await mockEvents(page, [EXHIBITION]);

    await test.step("10:00: Open now", async () => {
      await page.goto(`/?mockDate=${DAY}T10:00:00`);
      await expect(railCard(page)).toContainText("Open now");
      await expect(railCard(page)).not.toContainText("Closed");
    });

    await test.step("20:00: Closed", async () => {
      await page.goto(`/?mockDate=${DAY}T20:00:00`);
      await expect(railCard(page)).toContainText("Closed");
      await expect(railCard(page)).not.toContainText("Open now");
    });

    await test.step("This Weekend: no status pill", async () => {
      await page.goto(`/?date=weekend&mockDate=${DAY}T10:00:00`);
      await expect(railCard(page)).toBeVisible();
      await expect(railCard(page)).not.toContainText(/Open now|Closed|Opening soon|Closing soon/);
    });
  });
});
