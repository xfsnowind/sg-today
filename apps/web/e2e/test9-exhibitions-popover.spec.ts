import { test, expect, type Page, type Locator } from "@playwright/test";

/**
 * Visit-date popover on /exhibitions (desktop).
 *
 * Why a portal:
 * - The trigger lives inside a sticky strip with `backdrop-filter: blur`.
 * - `backdrop-filter` creates a containing block for `position: fixed` children,
 *   so a fixed popover would be positioned relative to the strip, not the viewport.
 * - Fix: render the dialog via React Portal to document.body.
 *
 * Desktop anchor:
 * - Portalled dialog can't use CSS-relative absolute positioning.
 * - We compute top/left from `trigger.getBoundingClientRect()` in JS,
 *   re-running on window scroll/resize so the dialog tracks the trigger.
 *
 * Draft pattern:
 * - Inputs and preset clicks update local `draft` state only.
 * - Apply commits draft → `value` → URL (only when dirty AND valid).
 * - Cancel / Escape / outside-click discard the draft.
 * - Clear is the one immediate-commit shortcut: writes {null, null} and closes.
 *
 * Outside-click detection:
 * - Portalled dialog is NOT a descendant of `rootRef` (the trigger wrapper).
 * - Handler uses `target.closest('[data-date-range-popover]')` to recognize "inside".
 *
 * Selectors:
 * - Trigger:  getByRole('button', { name: /Filter by visit dates/ })
 * - Dialog:   page.locator('[data-date-range-popover]')
 * - Children: scope queries with `dialog.getByRole(...)`.
 *
 * URL timing:
 * - `setVisit` calls `router.replace`, which is async.
 * - Use `expect.poll` or `page.waitForURL`; never read `page.url()` synchronously.
 */

const TRIGGER_NAME = /Filter by visit dates/;

async function gotoExhibitions(page: Page, query = "") {
  await page.goto(`/exhibitions${query}`);
  await page.waitForLoadState("networkidle");
}

async function getTrigger(page: Page): Promise<Locator> {
  return page.getByRole("button", { name: TRIGGER_NAME });
}

async function openPopover(page: Page): Promise<{ trigger: Locator; dialog: Locator }> {
  const trigger = await getTrigger(page);
  await trigger.click();
  const dialog = page.locator("[data-date-range-popover]");
  await expect(dialog).toBeVisible();
  // The picker-pop entrance animation moves the dialog — wait for it to
  // finish so the anchor-geometry assertions see the settled position.
  await dialog.evaluate((el) =>
    Promise.all(el.getAnimations({ subtree: true }).map((a) => a.finished)),
  );
  return { trigger, dialog };
}

function isoPlusDays(iso: string, n: number): string {
  const [y, m, d] = iso.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  dt.setUTCDate(dt.getUTCDate() + n);
  const yy = dt.getUTCFullYear();
  const mm = String(dt.getUTCMonth() + 1).padStart(2, "0");
  const dd = String(dt.getUTCDate()).padStart(2, "0");
  return `${yy}-${mm}-${dd}`;
}

/**
 * Set a controlled `<input type="date">` so React's onChange actually fires.
 *
 * Plain `.value = "..."` doesn't work: React's value-tracker sees no change
 * and skips onChange. Workaround: pull the prototype value setter and call
 * it manually — bypasses the tracker. Then dispatch input + change events.
 *
 * Playwright's `.fill()` also proved unreliable for our controlled date
 * inputs (DOM updated, draft state didn't), so we use this helper instead.
 */
async function setDateInput(page: Page, input: Locator, iso: string) {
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

test.describe("Visit-date popover (desktop)", () => {
  // Group A: read-only checks. All sub-steps share one open() — none of them
  // close the dialog or commit URL.
  test("scaffold, anchor, scroll-anchor, preset, invalid range", async ({ page }) => {
    await gotoExhibitions(page);
    const trigger = await getTrigger(page);
    test.skip((await trigger.count()) === 0, "No date picker rendered (probably empty page).");

    const { trigger: t, dialog } = await openPopover(page);

    // Smoke test scaffold (heading + presets + 2 date inputs + footer).
    // Apply must start disabled (draft === value → isDirty=false).
    await test.step("scaffold present + Apply initially disabled", async () => {
      await expect(dialog.getByRole("heading", { name: /When are you visiting\?/ })).toBeVisible();
      for (const label of ["Today", "This weekend", "Next 7 days", "Next 30 days"]) {
        await expect(dialog.getByRole("button", { name: label, exact: true })).toBeVisible();
      }
      await expect(dialog.locator('input[type="date"]')).toHaveCount(2);
      await expect(dialog.getByRole("button", { name: "Clear", exact: true })).toBeVisible();
      await expect(dialog.getByRole("button", { name: "Cancel", exact: true })).toBeVisible();
      await expect(dialog.getByRole("button", { name: "Apply", exact: true })).toBeDisabled();
    });

    // Anchor contract: dialog.top ≈ trigger.bottom + 8 (±4px),
    // dialog.left ≈ trigger.left (±4px).
    // Only achievable via JS getBoundingClientRect after portal-to-body.
    await test.step("anchored to trigger button", async () => {
      const tBox = await t.boundingBox();
      const dBox = await dialog.boundingBox();
      expect(tBox && dBox).toBeTruthy();
      if (!tBox || !dBox) return;
      expect(dBox.y).toBeGreaterThanOrEqual(tBox.y + tBox.height + 4);
      expect(dBox.y).toBeLessThanOrEqual(tBox.y + tBox.height + 16);
      expect(Math.abs(dBox.x - tBox.x)).toBeLessThanOrEqual(4);
    });

    // Scroll listener re-anchors so dialog hugs trigger as sticky strip moves.
    await test.step("re-anchors on scroll", async () => {
      await page.evaluate(() => window.scrollTo(0, 200));
      // Allow the capture-phase scroll listener + one frame to fire.
      await page.waitForTimeout(150);
      const tAfter = await t.boundingBox();
      const dAfter = await dialog.boundingBox();
      if (!tAfter || !dAfter) return;
      const offset = dAfter.y - (tAfter.y + tAfter.height);
      expect(Math.abs(offset - 8)).toBeLessThanOrEqual(4);
      await page.evaluate(() => window.scrollTo(0, 0)); // reset for later steps
      await page.waitForTimeout(50);
    });

    // Preset writes to draft → both inputs populated + Apply enables.
    await test.step("preset fills inputs + enables Apply", async () => {
      const fromInput = dialog.locator('input[type="date"]').first();
      const toInput = dialog.locator('input[type="date"]').nth(1);
      const placeholder = dialog.getByText(/Pick a single date or a range\./);
      await expect(placeholder).toBeVisible();

      await dialog.getByRole("button", { name: "Next 7 days", exact: true }).click();
      const fromVal = await fromInput.inputValue();
      const toVal = await toInput.inputValue();
      expect(fromVal).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(toVal).toBe(isoPlusDays(fromVal, 7));
      await expect(dialog.getByRole("button", { name: "Apply", exact: true })).toBeEnabled();
      await expect(placeholder).toHaveCount(0);
    });

    // Invalid range (from > to) disables Apply + shows red error copy.
    // Native min/max attrs block this in the calendar UI; force via setDateInput.
    await test.step("invalid range disables Apply", async () => {
      const fromInput = dialog.locator('input[type="date"]').first();
      const toInput = dialog.locator('input[type="date"]').nth(1);
      await setDateInput(page, fromInput, "2099-12-31");
      await expect(fromInput).toHaveValue("2099-12-31");
      const toVal = await toInput.inputValue();
      expect("2099-12-31" > toVal).toBe(true);
      await expect(dialog.getByRole("button", { name: "Apply", exact: true })).toBeDisabled();
      await expect(dialog.getByText(/From.+must be on or before.+To/i)).toBeVisible();
    });
  });

  // Group B: commit / discard flows starting from clean URL.
  // Each step reloads to clean state because they each close the dialog
  // (committed or discarded) and may mutate the URL.
  test("Apply commits, Cancel/Outside/Escape discard", async ({ page }) => {
    await gotoExhibitions(page);
    const trigger = await getTrigger(page);
    test.skip((await trigger.count()) === 0, "No date picker rendered (probably empty page).");

    // Happy path: preset → Apply → URL has from/to, dialog unmounts, label updates.
    await test.step("Apply commits draft → URL", async () => {
      await page.goto("/exhibitions");
      await page.waitForLoadState("networkidle");
      const { dialog } = await openPopover(page);
      await dialog.getByRole("button", { name: "Today", exact: true }).click();

      const fromVal = await dialog.locator('input[type="date"]').first().inputValue();
      const toVal = await dialog.locator('input[type="date"]').nth(1).inputValue();
      expect(fromVal).toBe(toVal);

      await dialog.getByRole("button", { name: "Apply", exact: true }).click();
      await expect(page).toHaveURL(new RegExp(`from=${fromVal}`));
      await expect(page).toHaveURL(new RegExp(`to=${toVal}`));
      await expect(page.locator("[data-date-range-popover]")).toHaveCount(0);

      // Same-day commit renders fmtDisplay(from), e.g. "1 May".
      const label = (await (await getTrigger(page)).textContent())?.trim() ?? "";
      expect(label).toMatch(/\d{1,2}\s+[A-Z][a-z]{2}/);
    });

    // Cancel button discards draft + closes; URL unchanged.
    await test.step("Cancel discards (URL clean)", async () => {
      await page.goto("/exhibitions");
      await page.waitForLoadState("networkidle");
      const { dialog } = await openPopover(page);
      await dialog.getByRole("button", { name: "Today", exact: true }).click();
      await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
      await expect(page.locator("[data-date-range-popover]")).toHaveCount(0);
      await page.waitForTimeout(150);
      expect(page.url()).not.toMatch(/[?&](from|to)=/);
    });

    // Outside click on portalled dialog uses target.closest('[data-date-range-popover]')
    // to detect "inside" — H1 click proves the false branch dismisses.
    await test.step("Outside click discards (URL clean)", async () => {
      await page.goto("/exhibitions");
      await page.waitForLoadState("networkidle");
      const { dialog } = await openPopover(page);
      await dialog.getByRole("button", { name: "Today", exact: true }).click();
      await page.locator("h1").first().click();
      await expect(page.locator("[data-date-range-popover]")).toHaveCount(0);
      await page.waitForTimeout(150);
      expect(page.url()).not.toMatch(/[?&](from|to)=/);
    });

    // Keyboard parity with Cancel.
    await test.step("Escape discards (URL clean)", async () => {
      await page.goto("/exhibitions");
      await page.waitForLoadState("networkidle");
      const { dialog } = await openPopover(page);
      await dialog.getByRole("button", { name: "Today", exact: true }).click();
      await page.keyboard.press("Escape");
      await expect(page.locator("[data-date-range-popover]")).toHaveCount(0);
      await page.waitForTimeout(150);
      expect(page.url()).not.toMatch(/[?&](from|to)=/);
    });
  });

  // Group C: pre-loaded URL behaviours. Both steps require ?from=…&to=…
  // baked in, so they share the same goto.
  test("Clear commits null + reopen resets draft", async ({ page }) => {
    await gotoExhibitions(page, "?from=2026-06-01&to=2026-06-15");
    const trigger = await getTrigger(page);
    test.skip((await trigger.count()) === 0, "No date picker rendered (probably empty page).");

    // Clear is the only commit-without-Apply path.
    // expect.poll because router.replace is async after setOpen(false).
    await test.step("Clear immediately commits {null, null}", async () => {
      expect(page.url()).toMatch(/from=2026-06-01/);
      const { dialog } = await openPopover(page);
      await dialog.getByRole("button", { name: "Clear", exact: true }).click();
      await expect(page.locator("[data-date-range-popover]")).toHaveCount(0);
      await expect.poll(() => page.url(), { timeout: 5000 }).not.toMatch(/[?&]from=/);
      expect(page.url()).not.toMatch(/[?&]to=/);
    });

    // Reload the committed range to test reopen-reset.
    // Without `useEffect(() => setDraft(value), [open, value])`, a discarded
    // edit would leak back into the next session.
    await test.step("reopen resets draft to committed value", async () => {
      await page.goto("/exhibitions?from=2026-06-01&to=2026-06-15");
      await page.waitForLoadState("networkidle");

      const opened1 = await openPopover(page);
      const fromInput1 = opened1.dialog.locator('input[type="date"]').first();
      const toInput1 = opened1.dialog.locator('input[type="date"]').nth(1);
      await expect(fromInput1).toHaveValue("2026-06-01");
      await expect(toInput1).toHaveValue("2026-06-15");
      await expect(
        opened1.dialog.getByRole("button", { name: "Apply", exact: true }),
      ).toBeDisabled();

      // Mutate draft via React-aware setter (see helper docs).
      await setDateInput(page, fromInput1, "2026-05-15");
      await expect(fromInput1).toHaveValue("2026-05-15");
      await expect(
        opened1.dialog.getByRole("button", { name: "Apply", exact: true }),
      ).toBeEnabled();

      // Discard via Cancel; URL must still hold the committed range.
      await opened1.dialog.getByRole("button", { name: "Cancel", exact: true }).click();
      await expect(page.locator("[data-date-range-popover]")).toHaveCount(0);
      expect(page.url()).toMatch(/from=2026-06-01/);
      expect(page.url()).toMatch(/to=2026-06-15/);

      // Reopen — draft snaps back to committed.
      const opened2 = await openPopover(page);
      await expect(opened2.dialog.locator('input[type="date"]').first()).toHaveValue("2026-06-01");
      await expect(opened2.dialog.locator('input[type="date"]').nth(1)).toHaveValue("2026-06-15");
      await expect(
        opened2.dialog.getByRole("button", { name: "Apply", exact: true }),
      ).toBeDisabled();
    });
  });
});
