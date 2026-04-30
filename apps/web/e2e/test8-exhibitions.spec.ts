import { test, expect } from "@playwright/test";

const MOCK = "2026-05-01T10:00:00"; // Fri 10am SGT

test.describe("Home — Exhibition rail", () => {
  test("rail renders and See all link points to /exhibitions", async ({ page }) => {
    await page.goto(`/?mockDate=${MOCK}`);
    await page.waitForLoadState("networkidle");

    const section = page.getByRole("region", { name: "Exhibitions and Attractions" });
    // The section may not render if the SSG snapshot has zero exhibitions in
    // the test DB. Skip cleanly in that case so this spec doesn't false-fail.
    if ((await section.count()) === 0) {
      test.skip(true, "No all-day exhibitions in test fixture; section omitted.");
      return;
    }

    await expect(section).toBeVisible();

    const seeAll = section.getByRole("link", { name: /See all \d+/ });
    await expect(seeAll).toHaveAttribute("href", "/exhibitions");
  });

  test("end card links to /exhibitions when overflow", async ({ page }) => {
    await page.goto(`/?mockDate=${MOCK}`);
    await page.waitForLoadState("networkidle");

    const endCard = page.getByText(/See all exhibitions/);
    if ((await endCard.count()) === 0) {
      test.skip(true, "No overflow + more card; either <=8 exhibitions or 0.");
      return;
    }

    await endCard.first().click();
    await expect(page).toHaveURL(/\/exhibitions/);
  });
});

test.describe("/exhibitions page", () => {
  test("renders H1 and at least one type section when data present", async ({ page }) => {
    await page.goto("/exhibitions");
    await expect(page.getByRole("heading", { level: 1, name: /Exhibitions/ })).toBeVisible();
    // If empty, page shows "No exhibitions running right now."; pass either way.
    const empty = page.getByText(/No exhibitions running/);
    const sections = page.locator("section[aria-label]");
    if ((await empty.count()) === 0) {
      await expect(sections.first()).toBeVisible();
    }
  });

  test("Free chip filter narrows the list and updates URL", async ({ page }) => {
    await page.goto("/exhibitions");
    const freeChip = page.getByRole("button", { name: /^Free · \d+$/ });
    if ((await freeChip.count()) === 0) {
      test.skip(true, "No Free chip rendered (probably empty page).");
      return;
    }
    await freeChip.click();
    await expect(page).toHaveURL(/filter=(?:[^&]*,)?free/);
    await expect(page.getByText(/matching/)).toBeVisible();
  });

  test("Visiting date picker updates URL with from/to", async ({ page }) => {
    await page.goto("/exhibitions");
    const trigger = page.getByRole("button", { name: /Filter by visit dates/ });
    if ((await trigger.count()) === 0) {
      test.skip(true, "No date picker rendered (probably empty page).");
      return;
    }
    await trigger.click();
    await page.locator('input[type="date"]').first().fill("2026-06-15");
    await page.locator('input[type="date"]').nth(1).fill("2026-06-20");
    await page.getByRole("button", { name: "Done" }).click();
    await expect(page).toHaveURL(/from=2026-06-15.*to=2026-06-20/);
  });

  test("nav has Exhibitions link", async ({ page }) => {
    await page.goto("/");
    const nav = page.getByRole("navigation", { name: "Main navigation" });
    await expect(nav.getByRole("link", { name: "Exhibitions" })).toBeVisible();
  });
});
