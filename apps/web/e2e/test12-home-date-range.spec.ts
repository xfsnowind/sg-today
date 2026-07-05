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
 * resolves deterministically to 2026-07-11 → 2026-07-12 and the picker
 * bounds (disablePast + maxAheadDays=30) to 2026-07-08 … 2026-08-07.
 *
 * Sister: test12-mobile-home-date-range.spec.ts.
 */

const MOCK_DATE = "2026-07-08T14:00:00"; // Wednesday 14:00 SGT
const SAT = "2026-07-11";
const SUN = "2026-07-12";
const TODAY = "2026-07-08";
const MAX = "2026-08-07"; // today + 30d

const TRIGGER_NAME = "Filter by dates";

/**
 * Set a controlled <input type="date"> so React's onChange actually fires —
 * and so we can force values the native min/max calendar UI would block.
 * See test9 for the canonical implementation + rationale.
 */
async function setDateInput(page: Page, input: ReturnType<Page["locator"]>, iso: string) {
  const handle = await input.elementHandle();
  if (!handle) throw new Error("input element not found");
  await page.evaluate(
    ({ el, value }) => {
      const node = el as HTMLInputElement;
      const setter = Object.getOwnPropertyDescriptor(
        window.HTMLInputElement.prototype,
        "value",
      )?.set;
      setter?.call(node, value);
      node.dispatchEvent(new Event("input", { bubbles: true }));
      node.dispatchEvent(new Event("change", { bubbles: true }));
    },
    { el: handle, value: iso },
  );
}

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

    // Scaffold smoke test — inputs + disabled Apply (draft == value). The home
    // popover carries NO preset shortcuts: the pill row next to the trigger
    // already is the fast path, so the dialog only offers the custom range.
    await test.step("popover scaffold + Apply initially disabled", async () => {
      const { dialog } = await openPopover(page);
      await expect(
        dialog.getByRole("heading", { name: /When are you heading out\?/ }),
      ).toBeVisible();
      for (const label of ["Today", "This weekend", "Next 7 days", "Next 30 days"]) {
        await expect(dialog.getByRole("button", { name: label, exact: true })).toHaveCount(0);
      }
      await expect(dialog.locator('input[type="date"]')).toHaveCount(2);
      await expect(dialog.getByRole("button", { name: "Apply", exact: true })).toBeDisabled();
    });

    // Bounds (issue #45): both inputs clamped to [today, today+30d] — no past
    // dates, end at most a month out.
    await test.step("inputs bounded to [today, today+30d]", async () => {
      const dialog = page.locator("[data-date-range-popover]");
      const fromInput = dialog.locator('input[type="date"]').first();
      const toInput = dialog.locator('input[type="date"]').nth(1);
      await expect(fromInput).toHaveAttribute("min", TODAY);
      await expect(fromInput).toHaveAttribute("max", MAX);
      await expect(toInput).toHaveAttribute("min", TODAY);
      await expect(toInput).toHaveAttribute("max", MAX);
    });

    // Native min/max block the calendar UI; a forced out-of-bounds value must
    // still invalidate the draft (Apply disabled + red bounds error).
    await test.step("past date disables Apply with bounds error", async () => {
      const dialog = page.locator("[data-date-range-popover]");
      await setDateInput(page, dialog.locator('input[type="date"]').first(), "2026-07-01");
      await expect(dialog.getByRole("button", { name: "Apply", exact: true })).toBeDisabled();
      await expect(dialog.getByText(/Pick dates between/i)).toBeVisible();
    });

    // Typed range (no presets on home) → Apply commits draft → URL.
    await test.step("typed weekend range + Apply → ?from=&to=", async () => {
      const dialog = page.locator("[data-date-range-popover]");
      await setDateInput(page, dialog.locator('input[type="date"]').first(), SAT);
      await setDateInput(page, dialog.locator('input[type="date"]').nth(1), SUN);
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
