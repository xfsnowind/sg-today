/**
 * Home event grid on mobile: one card per row, each close to the screen width.
 * Tier-2 case E2E-38.
 *
 * Fixed data (tier2-fixtures.ts): six timed rows on one day, opened under
 * `?mockDate=` at 08:00 so every row is upcoming and in a time section. The
 * rows are not music and not from an all-day source, so neither the concert
 * rail nor the exhibition rail takes them.
 */
import { test, expect } from "@playwright/test";
import { fixtureEvent, mockEvents } from "./tier2-fixtures";

const DAY = "2026-04-22";
const ROWS = ["09:00", "11:00", "14:00", "16:00", "20:00", "21:30"].map((time) =>
  fixtureEvent({ title: `E2E grid card ${time}`, start_time: `${DAY}T${time}:00+08:00` }),
);

test.describe("mobile event grid", () => {
  test("cards stack in one column, each close to the viewport width", async ({ page }) => {
    await mockEvents(page, ROWS);
    await page.goto(`/?mockDate=${DAY}T08:00:00`);

    const cards = ROWS.map((row) =>
      page
        .getByRole("link")
        .filter({ has: page.getByRole("heading", { level: 3, name: row.title }) }),
    );
    for (const card of cards) await expect(card).toBeVisible();

    const viewport = page.viewportSize()!.width;
    const boxes = [];
    for (const card of cards) boxes.push((await card.boundingBox())!);

    for (const [i, box] of boxes.entries()) {
      expect(box.width, ROWS[i].title).toBeGreaterThan(viewport * 0.85);
      expect(box.x + box.width, ROWS[i].title).toBeLessThanOrEqual(viewport);
    }
    const byTop = [...boxes].sort((a, b) => a.y - b.y);
    for (let i = 1; i < byTop.length; i++) {
      expect(byTop[i].y, "each card starts below the one before it").toBeGreaterThanOrEqual(
        byTop[i - 1].y + byTop[i - 1].height - 1,
      );
    }
  });
});
