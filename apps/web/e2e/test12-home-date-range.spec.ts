import { test, expect, type Page, type Locator } from "@playwright/test";
import { refetched } from "./gate";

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
 * Selection is an inline range calendar: tap
 * start, tap end — no native date inputs, no preset chips (the pill row is
 * the fast path), out-of-bounds days disabled up front.
 *
 * mockDate pins "now" to Wed 2026-07-08 SGT so the calendar month and the
 * picker bounds (disablePast + maxAheadDays=30 → 2026-07-08 … 2026-08-07)
 * are deterministic.
 *
 * Only the active date pill carries the "· {count}" suffix ("Today · 39"), so
 * a pill whose accessible name is its bare label is not selected.
 *
 * Sister: test12-mobile-home-date-range.spec.ts.
 */

const MOCK_DATE = "2026-07-08T14:00:00"; // Wednesday 14:00 SGT
const SAT = "2026-07-11";
const SUN = "2026-07-12";

const TRIGGER_NAME = "Filter by dates";

async function gotoHome(page: Page, query = "") {
  await refetched(page, () => page.goto(`/?mockDate=${MOCK_DATE}${query}`));
}

/** Vertical centre of an element, to tell whether two controls share a row. */
async function centreY(locator: Locator): Promise<number> {
  const box = await locator.boundingBox();
  expect(box).not.toBeNull();
  return box!.y + box!.height / 2;
}

async function openPopover(page: Page) {
  const trigger = page.getByRole("button", { name: TRIGGER_NAME });
  await trigger.click();
  const dialog = page.locator("[data-date-range-popover]");
  await expect(dialog).toBeVisible();
  // The picker-pop entrance animation moves the dialog — wait for it to
  // finish so geometry assertions and clicks see the settled position.
  await dialog.evaluate((el) =>
    Promise.all(el.getAnimations({ subtree: true }).map((a) => a.finished)),
  );
  return { trigger, dialog };
}

test.describe("Home date-range picker (desktop)", () => {
  // Group A: clean-URL flows — scaffold, apply, pill mutual exclusion.
  test("scaffold, preset Apply commits URL, pill click clears range", async ({ page }) => {
    await gotoHome(page);
    const trigger = page.getByRole("button", { name: TRIGGER_NAME });
    await expect(trigger).toBeVisible();

    // Trigger sits in the sticky strip, on the same row as the pills.
    await test.step("trigger lives in the sticky filter strip", async () => {
      const today = page.getByRole("button", { name: /^Today · [\d,]+$/ });
      await expect(today).toBeVisible();
      expect(Math.abs((await centreY(trigger)) - (await centreY(today)))).toBeLessThanOrEqual(4);
    });

    // Scaffold smoke test — range calendar + disabled Apply (draft == value).
    // The home popover carries NO preset shortcuts (the pill row is the fast
    // path) and NO native date inputs (the inline calendar replaces them).
    await test.step("popover scaffold: calendar, no presets, Apply disabled", async () => {
      const { dialog } = await openPopover(page);
      await expect(
        dialog.getByRole("heading", { name: /When are you heading out\?/ }),
      ).toBeVisible();
      for (const label of ["Today", "This weekend", "Next 7 days", "Next 30 days"]) {
        await expect(dialog.getByRole("button", { name: label, exact: true })).toHaveCount(0);
      }
      await expect(dialog.locator('input[type="date"]')).toHaveCount(0);
      await expect(dialog.getByText("July 2026")).toBeVisible();
      await expect(dialog.getByRole("button", { name: "Apply", exact: true })).toBeDisabled();
    });

    // Bounds (issue #45): out-of-window days are disabled up front and the
    // month navigation clamps to [today's month, max month].
    await test.step("past days disabled + month nav clamps to the window", async () => {
      const dialog = page.locator("[data-date-range-popover]");
      await expect(dialog.getByRole("button", { name: "7 July 2026", exact: true })).toBeDisabled();
      await expect(dialog.getByRole("button", { name: "8 July 2026", exact: true })).toBeEnabled();
      await expect(dialog.getByRole("button", { name: "Previous month" })).toBeDisabled();

      await dialog.getByRole("button", { name: "Next month" }).click();
      await expect(dialog.getByText("August 2026")).toBeVisible();
      // Window max is 2026-08-07 (today + 30d).
      await expect(
        dialog.getByRole("button", { name: "7 August 2026", exact: true }),
      ).toBeEnabled();
      await expect(
        dialog.getByRole("button", { name: "8 August 2026", exact: true }),
      ).toBeDisabled();
      await expect(dialog.getByRole("button", { name: "Next month" })).toBeDisabled();
      await dialog.getByRole("button", { name: "Previous month" }).click();
      await expect(dialog.getByText("July 2026")).toBeVisible();
    });

    // Tap-tap range on the calendar → Apply commits draft → URL.
    await test.step("tap start + tap end + Apply → ?from=&to=", async () => {
      const dialog = page.locator("[data-date-range-popover]");
      await dialog.getByRole("button", { name: "11 July 2026", exact: true }).click();
      await dialog.getByRole("button", { name: "12 July 2026", exact: true }).click();
      await expect(
        dialog.getByRole("button", { name: "11 July 2026", exact: true }),
      ).toHaveAttribute("aria-pressed", "true");
      await refetched(page, () =>
        dialog.getByRole("button", { name: "Apply", exact: true }).click(),
      );
      await expect(page).toHaveURL(new RegExp(`from=${SAT}`));
      await expect(page).toHaveURL(new RegExp(`to=${SUN}`));
      await expect(dialog).toHaveCount(0);
    });

    // Range active → every discrete pill deselects (bare label, no count);
    // trigger shows the range.
    await test.step("pills deselect while range is active", async () => {
      for (const name of ["Today", "Tomorrow", "This Weekend"]) {
        await expect(page.getByRole("button", { name, exact: true })).toBeVisible();
      }
      const label = ((await trigger.textContent()) ?? "").replace(/\s+/g, " ");
      expect(label).toMatch(/11 Jul/);
      expect(label).toMatch(/12 Jul/);
    });

    // Range-mode grid renders day-grouped sections (multi-day layout), not
    // the Early Birds / Afternoon Plans time buckets. That weekend lists
    // hundreds of events, so a missing day heading is a failure.
    await test.step("event grid groups by day under a range", async () => {
      const dayHeading = page.getByRole("heading", { name: /Saturday, 11 Jul|Sunday, 12 Jul/ });
      await expect(dayHeading.first()).toBeVisible();
      await expect(page.getByRole("heading", { name: /Afternoon Plans/ })).toHaveCount(0);
    });

    // Mutual exclusion: a discrete pill click drops from/to and re-activates.
    // Active pills grow a "· {count}" suffix (audit #121), so name matching
    // uses a prefix regex instead of exact.
    await test.step("pill click clears the range from the URL", async () => {
      await refetched(page, () =>
        page.getByRole("button", { name: "Tomorrow", exact: true }).click(),
      );
      await page.waitForURL(/date=tomorrow/, { timeout: 3000 });
      expect(page.url()).not.toMatch(/[?&](from|to)=/);
      await expect(page.getByRole("button", { name: /^Tomorrow · [\d,]+$/ })).toBeVisible();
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
      await expect(page.getByRole("button", { name: "Today", exact: true })).toBeVisible();

      // Reopening shows the committed range selected on the calendar
      // (viewMonth follows `from`), with Apply disabled (draft == value).
      const { dialog } = await openPopover(page);
      await expect(dialog.getByText("July 2026")).toBeVisible();
      await expect(
        dialog.getByRole("button", { name: "11 July 2026", exact: true }),
      ).toHaveAttribute("aria-pressed", "true");
      await expect(
        dialog.getByRole("button", { name: "12 July 2026", exact: true }),
      ).toHaveAttribute("aria-pressed", "true");
      await expect(dialog.getByRole("button", { name: "Apply", exact: true })).toBeDisabled();
    });

    // Clear is the immediate-commit shortcut → URL loses both params and the
    // default Today view returns.
    await test.step("Clear removes from/to and restores Today", async () => {
      const dialog = page.locator("[data-date-range-popover]");
      await refetched(page, () =>
        dialog.getByRole("button", { name: "Clear", exact: true }).click(),
      );
      await expect(dialog).toHaveCount(0);
      await expect.poll(() => page.url(), { timeout: 5000 }).not.toMatch(/[?&]from=/);
      expect(page.url()).not.toMatch(/[?&]to=/);
      await expect(page.getByRole("button", { name: /^Today · [\d,]+$/ })).toBeVisible();
    });
  });
});
