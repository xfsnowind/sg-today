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
 * - Handler uses `target.closest('[data-visit-popover]')` to recognize "inside".
 *
 * Selectors:
 * - Trigger:  getByRole('button', { name: /Filter by visit dates/ })
 * - Dialog:   page.locator('[data-visit-popover]')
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
  const dialog = page.locator("[data-visit-popover]");
  await expect(dialog).toBeVisible();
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
  // Smoke test for the dialog scaffold (header + presets + inputs + footer).
  // Apply must start disabled (draft === value → isDirty=false).
  test("opening the popover renders the dialog with header + preset chips", async ({ page }) => {
    await gotoExhibitions(page);
    const trigger = await getTrigger(page);
    test.skip((await trigger.count()) === 0, "No date picker rendered (probably empty page).");

    const { dialog } = await openPopover(page);

    await expect(dialog.getByRole("heading", { name: /When are you visiting\?/ })).toBeVisible();

    for (const label of ["Today", "This weekend", "Next 7 days", "Next 30 days"]) {
      await expect(dialog.getByRole("button", { name: label, exact: true })).toBeVisible();
    }

    await expect(dialog.locator('input[type="date"]')).toHaveCount(2);

    await expect(dialog.getByRole("button", { name: "Clear", exact: true })).toBeVisible();
    await expect(dialog.getByRole("button", { name: "Cancel", exact: true })).toBeVisible();
    const apply = dialog.getByRole("button", { name: "Apply", exact: true });
    await expect(apply).toBeVisible();
    await expect(apply).toBeDisabled();
  });

  // Anchor contract: dialog.top ≈ trigger.bottom + 8, dialog.left ≈ trigger.left.
  // Only achievable via JS getBoundingClientRect after portal-to-body.
  test("dialog is anchored to the trigger button (desktop)", async ({ page }) => {
    await gotoExhibitions(page);
    const trigger = await getTrigger(page);
    test.skip((await trigger.count()) === 0, "No date picker rendered (probably empty page).");

    const { trigger: t, dialog } = await openPopover(page);

    const tBox = await t.boundingBox();
    const dBox = await dialog.boundingBox();
    expect(tBox).not.toBeNull();
    expect(dBox).not.toBeNull();
    if (!tBox || !dBox) return;

    // Component anchors top to trigger.bottom + 8; allow ±4px slack.
    expect(dBox.y).toBeGreaterThanOrEqual(tBox.y + tBox.height + 4);
    expect(dBox.y).toBeLessThanOrEqual(tBox.y + tBox.height + 16);

    // Left within ±4px of trigger.left.
    expect(Math.abs(dBox.x - tBox.x)).toBeLessThanOrEqual(4);
  });

  // Anchor follows scroll: dialog re-positions via the window scroll listener
  // so it always hugs the trigger even as the sticky strip moves.
  test("dialog reanchors on scroll", async ({ page }) => {
    await gotoExhibitions(page);
    const trigger = await getTrigger(page);
    test.skip((await trigger.count()) === 0, "No date picker rendered (probably empty page).");

    const { trigger: t, dialog } = await openPopover(page);

    // Capture trigger + dialog viewport-relative tops before scroll.
    const tBefore = await t.boundingBox();
    const dBefore = await dialog.boundingBox();
    expect(tBefore).not.toBeNull();
    expect(dBefore).not.toBeNull();
    if (!tBefore || !dBefore) return;

    const beforeOffset = dBefore.y - (tBefore.y + tBefore.height);
    expect(Math.abs(beforeOffset - 8)).toBeLessThanOrEqual(4);

    await page.evaluate(() => window.scrollTo(0, 200));
    // Allow the scroll listener (capture-phase) and a frame to fire.
    await page.waitForTimeout(150);

    const tAfter = await t.boundingBox();
    const dAfter = await dialog.boundingBox();
    expect(tAfter).not.toBeNull();
    expect(dAfter).not.toBeNull();
    if (!tAfter || !dAfter) return;

    const afterOffset = dAfter.y - (tAfter.y + tAfter.height);
    // Dialog still hovers ~8px below the trigger after scroll.
    expect(Math.abs(afterOffset - 8)).toBeLessThanOrEqual(4);
  });

  // Preset chip writes to draft → both inputs populated, Apply enables.
  test("clicking a preset fills inputs and enables Apply", async ({ page }) => {
    await gotoExhibitions(page);
    const trigger = await getTrigger(page);
    test.skip((await trigger.count()) === 0, "No date picker rendered (probably empty page).");

    const { dialog } = await openPopover(page);

    const fromInput = dialog.locator('input[type="date"]').first();
    const toInput = dialog.locator('input[type="date"]').nth(1);
    const apply = dialog.getByRole("button", { name: "Apply", exact: true });

    // Empty placeholder copy before any preset choice.
    const placeholder = dialog.getByText(/Pick a single date or a range\./);
    await expect(placeholder).toBeVisible();

    await dialog.getByRole("button", { name: "Next 7 days", exact: true }).click();

    const fromVal = await fromInput.inputValue();
    const toVal = await toInput.inputValue();
    expect(fromVal).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(toVal).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(toVal).toBe(isoPlusDays(fromVal, 7));

    await expect(apply).toBeEnabled();

    // Placeholder is gone — preview now describes the range.
    await expect(placeholder).toHaveCount(0);
  });

  // Happy path: preset → Apply → URL gains ?from=&to=, dialog unmounts,
  // trigger label switches from placeholder to the active date range.
  test("Apply commits draft to URL and closes the dialog", async ({ page }) => {
    await gotoExhibitions(page);
    const trigger = await getTrigger(page);
    test.skip((await trigger.count()) === 0, "No date picker rendered (probably empty page).");

    const { dialog } = await openPopover(page);

    await dialog.getByRole("button", { name: "Today", exact: true }).click();

    const fromVal = await dialog.locator('input[type="date"]').first().inputValue();
    const toVal = await dialog.locator('input[type="date"]').nth(1).inputValue();
    expect(fromVal).toBe(toVal);
    expect(fromVal).toMatch(/^\d{4}-\d{2}-\d{2}$/);

    await dialog.getByRole("button", { name: "Apply", exact: true }).click();

    await expect(page).toHaveURL(new RegExp(`from=${fromVal}`));
    await expect(page).toHaveURL(new RegExp(`to=${toVal}`));

    await expect(page.locator("[data-visit-popover]")).toHaveCount(0);

    // Trigger label should now reflect the active range — for a same-day
    // selection, the component renders `fmtDisplay(from)` (e.g., "1 May").
    const triggerAfter = await getTrigger(page);
    const label = (await triggerAfter.textContent())?.trim() ?? "";
    expect(label).toMatch(/\d{1,2}\s+[A-Z][a-z]{2}/);
  });

  // Cancel discards draft. URL must NOT change.
  test("Cancel closes the dialog WITHOUT updating URL", async ({ page }) => {
    await gotoExhibitions(page);
    const trigger = await getTrigger(page);
    test.skip((await trigger.count()) === 0, "No date picker rendered (probably empty page).");

    const { dialog } = await openPopover(page);

    await dialog.getByRole("button", { name: "Today", exact: true }).click();
    await dialog.getByRole("button", { name: "Cancel", exact: true }).click();

    await expect(page.locator("[data-visit-popover]")).toHaveCount(0);

    // Give any pending router updates a tick — there should be none.
    await page.waitForTimeout(150);
    const url = page.url();
    expect(url).not.toMatch(/[?&]from=/);
    expect(url).not.toMatch(/[?&]to=/);
  });

  // Outside click on a portalled dialog requires the data-attr-based check
  // (target.closest('[data-visit-popover]')) to detect "inside" — H1 click
  // proves the false branch dismisses correctly.
  test("Outside click discards the draft (no URL update) and closes", async ({ page }) => {
    await gotoExhibitions(page);
    const trigger = await getTrigger(page);
    test.skip((await trigger.count()) === 0, "No date picker rendered (probably empty page).");

    const { dialog } = await openPopover(page);

    await dialog.getByRole("button", { name: "Today", exact: true }).click();

    // H1 is unambiguously outside the dialog AND outside the trigger wrapper.
    await page.locator("h1").first().click();

    await expect(page.locator("[data-visit-popover]")).toHaveCount(0);

    await page.waitForTimeout(150);
    const url = page.url();
    expect(url).not.toMatch(/[?&]from=/);
    expect(url).not.toMatch(/[?&]to=/);
  });

  // Keyboard escape — accessibility parity with Cancel button.
  test("Escape key discards the draft and closes", async ({ page }) => {
    await gotoExhibitions(page);
    const trigger = await getTrigger(page);
    test.skip((await trigger.count()) === 0, "No date picker rendered (probably empty page).");

    const { dialog } = await openPopover(page);

    await dialog.getByRole("button", { name: "Today", exact: true }).click();
    await page.keyboard.press("Escape");

    await expect(page.locator("[data-visit-popover]")).toHaveCount(0);

    await page.waitForTimeout(150);
    const url = page.url();
    expect(url).not.toMatch(/[?&]from=/);
    expect(url).not.toMatch(/[?&]to=/);
  });

  // Clear is the only commit-without-Apply path. Both inputs cleared from URL.
  // expect.poll because router.replace is async after setOpen(false).
  test("Clear immediately commits {from:null, to:null} and closes", async ({ page }) => {
    await gotoExhibitions(page, "?from=2026-06-01&to=2026-06-15");
    const trigger = await getTrigger(page);
    test.skip((await trigger.count()) === 0, "No date picker rendered (probably empty page).");

    // Confirm precondition — URL has the committed range.
    expect(page.url()).toMatch(/from=2026-06-01/);
    expect(page.url()).toMatch(/to=2026-06-15/);

    const { dialog } = await openPopover(page);
    await dialog.getByRole("button", { name: "Clear", exact: true }).click();

    await expect(page.locator("[data-visit-popover]")).toHaveCount(0);

    // router.replace is dispatched right after setOpen(false); poll until the
    // URL reflects the cleared state.
    await expect.poll(() => page.url(), { timeout: 5000 }).not.toMatch(/[?&]from=/);
    expect(page.url()).not.toMatch(/[?&]to=/);
  });

  // After Cancel discards a draft, reopening must show the committed value.
  // Without the `useEffect(() => setDraft(value), [open, value])`, the
  // discarded edit would leak back into the next session.
  test("reopening the popover resets draft to committed value", async ({ page }) => {
    await gotoExhibitions(page, "?from=2026-06-01&to=2026-06-15");
    const trigger = await getTrigger(page);
    test.skip((await trigger.count()) === 0, "No date picker rendered (probably empty page).");

    // First open — draft mirrors committed value, Apply disabled.
    let result = await openPopover(page);
    let dialog = result.dialog;
    let fromInput = dialog.locator('input[type="date"]').first();
    let toInput = dialog.locator('input[type="date"]').nth(1);

    await expect(fromInput).toHaveValue("2026-06-01");
    await expect(toInput).toHaveValue("2026-06-15");
    await expect(dialog.getByRole("button", { name: "Apply", exact: true })).toBeDisabled();

    // setDateInput bypasses React's value-tracker (see helper docs).
    await setDateInput(page, fromInput, "2026-05-15");
    await expect(fromInput).toHaveValue("2026-05-15");
    await expect(dialog.getByRole("button", { name: "Apply", exact: true })).toBeEnabled();

    // Discard via Cancel.
    await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
    await expect(page.locator("[data-visit-popover]")).toHaveCount(0);

    // URL still has the original committed range.
    expect(page.url()).toMatch(/from=2026-06-01/);
    expect(page.url()).toMatch(/to=2026-06-15/);

    // Reopen — draft resets back to committed value.
    result = await openPopover(page);
    dialog = result.dialog;
    fromInput = dialog.locator('input[type="date"]').first();
    toInput = dialog.locator('input[type="date"]').nth(1);

    await expect(fromInput).toHaveValue("2026-06-01");
    await expect(toInput).toHaveValue("2026-06-15");
    await expect(dialog.getByRole("button", { name: "Apply", exact: true })).toBeDisabled();
  });

  // Invalid range (from > to) disables Apply and shows red error copy.
  // Native min/max attrs would normally block this in the calendar UI,
  // so we force the invalid state via setDateInput.
  test("invalid range disables Apply with red error message", async ({ page }) => {
    await gotoExhibitions(page);
    const trigger = await getTrigger(page);
    test.skip((await trigger.count()) === 0, "No date picker rendered (probably empty page).");

    const { dialog } = await openPopover(page);

    // Seed a same-day range via Today.
    await dialog.getByRole("button", { name: "Today", exact: true }).click();

    const fromInput = dialog.locator('input[type="date"]').first();
    const toInput = dialog.locator('input[type="date"]').nth(1);

    await setDateInput(page, fromInput, "2099-12-31");

    await expect(fromInput).toHaveValue("2099-12-31");
    // From=2099-12-31 > To=today → invalid.
    const toVal = await toInput.inputValue();
    expect(toVal).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect("2099-12-31" > toVal).toBe(true);

    await expect(dialog.getByRole("button", { name: "Apply", exact: true })).toBeDisabled();
    await expect(dialog.getByText(/From.+must be on or before.+To/i)).toBeVisible();

    // Clean up.
    await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
    await expect(page.locator("[data-visit-popover]")).toHaveCount(0);
  });
});
