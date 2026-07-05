import { test, expect, type Page } from "@playwright/test";

/**
 * Home-page date-range picker (desktop) — issue #45.
 *
 * The home sticky filter bar gains a shared <DateRangePicker> trigger next to
 * the date pills. Component-level popover mechanics (anchoring, draft pattern,
 * outside-click, invalid ranges) are covered by test9 on /exhibitions — this
 * spec asserts the HOME-specific integration:
 * - ?from=&to= URL sync (apply / clear / load-from-URL);
 * - mutual exclusion with the discrete date pills;
 * - day-grouped event sections while a range is active.
 *
 * mockDate pins "now" to Wed 2026-07-08 SGT so the "This weekend" preset
 * resolves deterministically to 2026-07-11 → 2026-07-12.
 *
 * Sister: test12-mobile-home-date-range.spec.ts.
 */

const MOCK_DATE = "2026-07-08T14:00:00"; // Wednesday 14:00 SGT
const SAT = "2026-07-11";
const SUN = "2026-07-12";

const TRIGGER_NAME = "Filter by dates";

async function gotoHome(page: Page, query = "") {
  await page.goto(`/?mockDate=${MOCK_DATE}${query}`);
  await page.waitForLoadState("networkidle");
}

async function openPopover(page: Page) {
  const trigger = page.getByRole("button", { name: TRIGGER_NAME });
  await trigger.click();
  const dialog = page.locator("[data-date-range-popover]");
  await expect(dialog).toBeVisible();
  return { trigger, dialog };
}

test.describe("Home date-range picker (desktop)", () => {
  // Group A: clean-URL flows — scaffold, apply, pill mutual exclusion.
  test("scaffold, preset Apply commits URL, pill click clears range", async ({ page }) => {
    await gotoHome(page);
    const trigger = page.getByRole("button", { name: TRIGGER_NAME });
    await expect(trigger).toBeVisible();

    // Trigger sits inside the sticky strip, on the same row as the pills.
    await test.step("trigger lives in the sticky filter strip", async () => {
      const strip = page.locator(".sticky.top-14");
      await expect(strip.getByRole("button", { name: TRIGGER_NAME })).toBeVisible();
      await expect(strip.getByRole("button", { name: "Today" })).toBeVisible();
    });

    // Scaffold smoke test — presets + inputs + disabled Apply (draft == value).
    await test.step("popover scaffold + Apply initially disabled", async () => {
      const { dialog } = await openPopover(page);
      await expect(
        dialog.getByRole("heading", { name: /When are you heading out\?/ }),
      ).toBeVisible();
      for (const label of ["Today", "This weekend", "Next 7 days", "Next 30 days"]) {
        await expect(dialog.getByRole("button", { name: label, exact: true })).toBeVisible();
      }
      await expect(dialog.locator('input[type="date"]')).toHaveCount(2);
      await expect(dialog.getByRole("button", { name: "Apply", exact: true })).toBeDisabled();
    });

    // Preset dates come from mockDate (validMockNow → picker mockNow), so the
    // weekend preset is deterministic. Apply commits draft → URL.
    await test.step("This weekend + Apply → ?from=&to=", async () => {
      const dialog = page.locator("[data-date-range-popover]");
      await dialog.getByRole("button", { name: "This weekend", exact: true }).click();
      await expect(dialog.locator('input[type="date"]').first()).toHaveValue(SAT);
      await expect(dialog.locator('input[type="date"]').nth(1)).toHaveValue(SUN);
      await dialog.getByRole("button", { name: "Apply", exact: true }).click();
      await expect(page).toHaveURL(new RegExp(`from=${SAT}`));
      await expect(page).toHaveURL(new RegExp(`to=${SUN}`));
      await expect(dialog).toHaveCount(0);
    });

    // Range active → every discrete pill deselects; trigger shows the range.
    await test.step("pills deselect while range is active", async () => {
      for (const name of ["Today", "Tomorrow", "This Weekend"]) {
        await expect(page.getByRole("button", { name, exact: true })).not.toHaveClass(
          /bg-gradient/,
        );
      }
      const label = ((await trigger.textContent()) ?? "").replace(/\s+/g, " ");
      expect(label).toMatch(/11 Jul/);
      expect(label).toMatch(/12 Jul/);
    });

    // Range-mode grid renders day-grouped sections (multi-day layout), not
    // the Early Birds / Afternoon Plans time buckets. Fixture-dependent —
    // early-return when the window has no timed events.
    await test.step("event grid groups by day under a range", async () => {
      const dayHeading = page.getByRole("heading", { name: /Saturday, 11 Jul|Sunday, 12 Jul/ });
      if ((await dayHeading.count()) === 0) return;
      await expect(dayHeading.first()).toBeVisible();
      await expect(page.getByRole("heading", { name: /Afternoon Plans/ })).toHaveCount(0);
    });

    // Mutual exclusion: a discrete pill click drops from/to and re-activates.
    // Active pills grow a "· {count}" suffix (audit #121), so name matching
    // uses a prefix regex instead of exact.
    await test.step("pill click clears the range from the URL", async () => {
      await page.getByRole("button", { name: "Tomorrow", exact: true }).click();
      await page.waitForURL(/date=tomorrow/, { timeout: 3000 });
      expect(page.url()).not.toMatch(/[?&](from|to)=/);
      await expect(page.getByRole("button", { name: /^Tomorrow\b/ })).toHaveClass(/bg-gradient/);
      // Trigger reverts to its placeholder label.
      const label = ((await trigger.textContent()) ?? "").replace(/\s+/g, " ");
      expect(label).toMatch(/Pick dates/);
    });
  });

  // Group B: pre-loaded ?from=&to= URL — shareable/bookmarkable ranges.
  test("URL preload applies the range, Clear commits null", async ({ page }) => {
    await gotoHome(page, `&from=${SAT}&to=${SUN}`);
    const trigger = page.getByRole("button", { name: TRIGGER_NAME });

    // Load reflects the range: active trigger, deselected pills, inputs primed.
    await test.step("range restored from URL on load", async () => {
      const label = ((await trigger.textContent()) ?? "").replace(/\s+/g, " ");
      expect(label).toMatch(/11 Jul/);
      await expect(page.getByRole("button", { name: "Today", exact: true })).not.toHaveClass(
        /bg-gradient/,
      );

      const { dialog } = await openPopover(page);
      await expect(dialog.locator('input[type="date"]').first()).toHaveValue(SAT);
      await expect(dialog.locator('input[type="date"]').nth(1)).toHaveValue(SUN);
      await expect(dialog.getByRole("button", { name: "Apply", exact: true })).toBeDisabled();
    });

    // Clear is the immediate-commit shortcut → URL loses both params and the
    // default Today view returns.
    await test.step("Clear removes from/to and restores Today", async () => {
      const dialog = page.locator("[data-date-range-popover]");
      await dialog.getByRole("button", { name: "Clear", exact: true }).click();
      await expect(dialog).toHaveCount(0);
      await expect.poll(() => page.url(), { timeout: 5000 }).not.toMatch(/[?&]from=/);
      expect(page.url()).not.toMatch(/[?&]to=/);
      // Active pill carries the "· {count}" suffix (audit #121) → prefix regex.
      await expect(page.getByRole("button", { name: /^Today\b/ })).toHaveClass(/bg-gradient/);
    });
  });
});
