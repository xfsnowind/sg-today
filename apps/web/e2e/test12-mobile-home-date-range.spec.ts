import { test, expect, type Page } from "@playwright/test";

/**
 * Mobile (375×812) — home-page date-range picker (issue #45).
 *
 * On <640px the shared <DateRangePicker> renders as a fixed bottom sheet
 * (same portal + sheet mechanics as /exhibitions, covered in depth by
 * test4-mobile-exhibitions). This spec asserts the HOME-specific mobile
 * integration:
 * - the trigger joins the two <select> pills in the filter row;
 * - Apply commits ?from=&to=;
 * - the date <select> flips to a "Custom dates" sentinel while a range is
 *   active (a native select can't render "no selection"), and choosing a
 *   real preset from it clears the range again.
 *
 * Sister: test12-home-date-range.spec.ts (desktop).
 */

const MOCK_DATE = "2026-07-08T14:00:00"; // Wednesday 14:00 SGT
const SAT = "2026-07-11";
const SUN = "2026-07-12";

async function gotoHome(page: Page, query = "") {
  await page.goto(`/?mockDate=${MOCK_DATE}${query}`);
  await page.waitForLoadState("networkidle");
}

async function openSheet(page: Page) {
  await page.getByRole("button", { name: "Filter by dates" }).click();
  const dialog = page.locator("[data-date-range-popover]");
  await expect(dialog).toBeVisible();
  return dialog;
}

/** React-aware setter for controlled <input type="date"> — see test9. */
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

test.describe("Test 12 mobile — home date-range bottom sheet", () => {
  test("filter-row trigger, sheet Apply commits, select sentinel round-trip", async ({ page }) => {
    await gotoHome(page);
    const trigger = page.getByRole("button", { name: "Filter by dates" });
    await expect(trigger).toBeVisible();

    // The trigger joins the date + category select pills and meets the 32px
    // touch-target floor.
    await test.step("trigger sits in the filter row (≥32px touch target)", async () => {
      const strip = page.locator(".sticky.top-14");
      await expect(strip.getByLabel("Date filter")).toHaveCount(1);
      await expect(strip.getByLabel("Category filter")).toHaveCount(1);
      const box = await trigger.boundingBox();
      expect(box).not.toBeNull();
      expect(box!.width).toBeGreaterThanOrEqual(32);
      expect(box!.height).toBeGreaterThanOrEqual(32);
    });

    // Bottom-sheet shape: bottom-anchored, full-bleed. (Handle/backdrop/z-index
    // internals are asserted in test4-mobile-exhibitions on the same component.)
    await test.step("opens as a bottom sheet", async () => {
      const dialog = await openSheet(page);
      const m = await dialog.evaluate((el) => {
        const r = el.getBoundingClientRect();
        return { bottom: r.bottom, width: r.width, vw: window.innerWidth, vh: window.innerHeight };
      });
      expect(Math.abs(m.bottom - m.vh)).toBeLessThanOrEqual(2);
      expect(Math.abs(m.width - m.vw)).toBeLessThanOrEqual(2);
    });

    // Typed range (home popover has no preset shortcuts — the date <select>
    // is the fast path) → Apply commits the range to the URL.
    // force: true — Apply sits at the bottom of a fixed sheet; on mobile
    // Chromium window.innerHeight exceeds the configured viewport height so
    // the button renders just below Playwright's actionability boundary even
    // though it is visually reachable on a real device.
    await test.step("typed weekend range + Apply → ?from=&to=", async () => {
      const dialog = page.locator("[data-date-range-popover]");
      await expect(dialog.getByRole("button", { name: "This weekend", exact: true })).toHaveCount(
        0,
      );
      await setDateInput(page, dialog.locator('input[type="date"]').first(), SAT);
      await setDateInput(page, dialog.locator('input[type="date"]').nth(1), SUN);
      await dialog.getByRole("button", { name: "Apply", exact: true }).click({ force: true });
      await expect(page).toHaveURL(new RegExp(`from=${SAT}`));
      await expect(page).toHaveURL(new RegExp(`to=${SUN}`));
      await expect(dialog).toHaveCount(0);
    });

    // While the range is active, the native date <select> shows the sentinel.
    await test.step("date select flips to the Custom dates sentinel", async () => {
      const dateSelect = page.getByLabel("Date filter");
      await expect(dateSelect).toHaveValue("custom-range");
      await expect(dateSelect.locator('option[value="custom-range"]')).toHaveText("Custom dates");
    });

    // Choosing a real preset from the sentinel state clears the range.
    await test.step("selecting a preset clears the range", async () => {
      await page.getByLabel("Date filter").selectOption("tomorrow");
      await page.waitForURL(/date=tomorrow/, { timeout: 3000 });
      expect(page.url()).not.toMatch(/[?&](from|to)=/);
      // Sentinel option disappears once no range is active.
      await expect(
        page.getByLabel("Date filter").locator('option[value="custom-range"]'),
      ).toHaveCount(0);
    });
  });

  // URL preload on mobile: the sentinel + active trigger restore from ?from=&to=.
  test("range restored from URL shows sentinel and active trigger", async ({ page }) => {
    await gotoHome(page, `&from=${SAT}&to=${SUN}`);

    await expect(page.getByLabel("Date filter")).toHaveValue("custom-range");
    const label = (
      (await page.getByRole("button", { name: "Filter by dates" }).textContent()) ?? ""
    ).replace(/\s+/g, " ");
    expect(label).toMatch(/11 Jul/);
    expect(label).toMatch(/12 Jul/);
  });
});
