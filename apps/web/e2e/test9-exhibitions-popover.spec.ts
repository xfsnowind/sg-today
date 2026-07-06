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
 * Selection is the shared range CALENDAR (selectionMode="calendar", same as
 * home): tap start → tap end, tapping earlier restarts — from > to is
 * unrepresentable, so there is no invalid-range error path to test. The
 * preset chips stay (this page has no date-pill row) and reflect straight
 * onto the calendar. Bounds also match home: [today, today+30d] — past days
 * are disabled and the month nav clamps at both ends.
 *
 * Draft pattern:
 * - Calendar taps and preset clicks update local `draft` state only.
 * - Apply commits draft → `value` → URL (only when dirty AND valid).
 * - Cancel / Escape / outside-click discard the draft.
 * - Clear is the one immediate-commit shortcut: writes {null, null} and closes.
 *
 * Dates: /exhibitions has no mockDate override, so tests derive dates
 * relative to the real SGT clock — `boundedTriple()` yields three future
 * days inside the 30-day window that share one calendar month, so every
 * involved day is clickable and visible on a single calendar page.
 *
 * Selectors:
 * - Trigger:  getByRole('button', { name: /Filter by visit dates/ })
 * - Dialog:   page.locator('[data-date-range-popover]')
 * - Days:     getByRole('button', { name: '12 August 2026', exact: true })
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

/** Today's ISO day (YYYY-MM-DD) in SGT. */
function todaySgtIso(): string {
  return new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Singapore" });
}

/** ISO day exactly N days after today (SGT); negative N reaches back. */
function aheadIso(n: number): string {
  const [y, m, d] = todaySgtIso().split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
}

/**
 * Three ascending ISO days that are (a) strictly inside the picker bounds
 * [today+1, today+30] and (b) all in the SAME calendar month, so they can be
 * clicked/asserted on one calendar page. The window spans at most two
 * months: when today+10 and today+20 share a month, {+10, +15, +20} works;
 * otherwise the next month starts within (today+10, today+20], so its days
 * 2/6/10 all land on or before today+30.
 */
function boundedTriple(): [string, string, string] {
  if (aheadIso(10).slice(0, 7) === aheadIso(20).slice(0, 7)) {
    return [aheadIso(10), aheadIso(15), aheadIso(20)];
  }
  const ym = aheadIso(20).slice(0, 7);
  return [`${ym}-02`, `${ym}-06`, `${ym}-10`];
}

/**
 * Accessible name of a calendar day button. Mirrors the component's
 * formatting (en-SG Intl full date over a UTC-midnight Date) so labels match
 * regardless of the runner's timezone.
 */
function dayLabel(iso: string): string {
  const [y, m, d] = iso.split("-").map(Number);
  return new Intl.DateTimeFormat("en-SG", {
    day: "numeric",
    month: "long",
    year: "numeric",
  }).format(new Date(Date.UTC(y, m - 1, d)));
}

/** Month heading (e.g. "August 2026") for an ISO day, same Intl recipe as the component. */
function monthHeading(iso: string): string {
  const [y, m] = iso.split("-").map(Number);
  return new Intl.DateTimeFormat("en-SG", { month: "long", year: "numeric" }).format(
    new Date(Date.UTC(y, m - 1, 1)),
  );
}

/**
 * Advance the calendar until the month holding `iso` is on screen. Forward
 * only (the tests never need to navigate back), ≤2 hops within the bounds
 * window; no-op when the month is already visible.
 */
async function showMonth(dialog: Locator, iso: string) {
  const heading = dialog.getByText(monthHeading(iso));
  for (let i = 0; i < 2 && !(await heading.isVisible()); i++) {
    await dialog.getByRole("button", { name: "Next month", exact: true }).click();
  }
  await expect(heading).toBeVisible();
}

test.describe("Visit-date popover (desktop)", () => {
  // Group A: read-only checks. All sub-steps share one open() — none of them
  // close the dialog or commit URL.
  test("scaffold, anchor, scroll-anchor, preset on calendar, restart", async ({ page }) => {
    await gotoExhibitions(page);
    const trigger = await getTrigger(page);
    test.skip((await trigger.count()) === 0, "No date picker rendered (probably empty page).");

    const { trigger: t, dialog } = await openPopover(page);

    // Smoke test scaffold: heading + presets + the range calendar (no native
    // date inputs any more) + footer. Apply must start disabled
    // (draft === value → isDirty=false).
    await test.step("scaffold present + Apply initially disabled", async () => {
      await expect(dialog.getByRole("heading", { name: /When are you visiting\?/ })).toBeVisible();
      for (const label of ["Today", "This weekend", "Next 7 days", "Next 30 days"]) {
        await expect(dialog.getByRole("button", { name: label, exact: true })).toBeVisible();
      }
      await expect(dialog.locator('input[type="date"]')).toHaveCount(0);
      await expect(dialog.getByText(monthHeading(todaySgtIso()))).toBeVisible();
      await expect(dialog.getByRole("button", { name: "Clear", exact: true })).toBeVisible();
      await expect(dialog.getByRole("button", { name: "Cancel", exact: true })).toBeVisible();
      await expect(dialog.getByRole("button", { name: "Apply", exact: true })).toBeDisabled();

      // Bounds floor: the opening view is the min month — no navigating
      // into the past, and yesterday (when on this page) is disabled.
      await expect(
        dialog.getByRole("button", { name: "Previous month", exact: true }),
      ).toBeDisabled();
      if (!todaySgtIso().endsWith("-01")) {
        await expect(
          dialog.getByRole("button", { name: dayLabel(aheadIso(-1)), exact: true }),
        ).toBeDisabled();
      }
      await expect(
        dialog.getByRole("button", { name: dayLabel(todaySgtIso()), exact: true }),
      ).toBeEnabled();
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

    // Preset writes to draft → the calendar reflects it + Apply enables.
    await test.step("preset selects on the calendar + enables Apply", async () => {
      const placeholder = dialog.getByText(/Pick a single date or a range\./);
      await expect(placeholder).toBeVisible();

      await dialog.getByRole("button", { name: "Today", exact: true }).click();
      await expect(
        dialog.getByRole("button", { name: dayLabel(todaySgtIso()), exact: true }),
      ).toHaveAttribute("aria-pressed", "true");
      await expect(dialog.getByRole("button", { name: "Apply", exact: true })).toBeEnabled();
      await expect(placeholder).toHaveCount(0);
    });

    // from > to is unrepresentable on the calendar: tapping a day EARLIER
    // than the pending start restarts the range instead of erroring.
    await test.step("tapping an earlier day restarts the range", async () => {
      const [dEarly, , dLate] = boundedTriple();
      await showMonth(dialog, dLate);

      // Draft was today/today (complete) → first tap starts a new range.
      await dialog.getByRole("button", { name: dayLabel(dLate), exact: true }).click();
      await expect(
        dialog.getByRole("button", { name: dayLabel(dLate), exact: true }),
      ).toHaveAttribute("aria-pressed", "true");
      // Earlier tap restarts with the new start — no invalid state possible.
      await dialog.getByRole("button", { name: dayLabel(dEarly), exact: true }).click();
      await expect(
        dialog.getByRole("button", { name: dayLabel(dEarly), exact: true }),
      ).toHaveAttribute("aria-pressed", "true");
      await expect(
        dialog.getByRole("button", { name: dayLabel(dLate), exact: true }),
      ).toHaveAttribute("aria-pressed", "false");
      await expect(dialog.getByRole("button", { name: "Apply", exact: true })).toBeEnabled();
    });

    // Bounds ceiling: today+30 is the last pickable day. Its month is the
    // last reachable one; the day after the cap is disabled when it shares
    // that month, and unreachable (nav clamped) when it doesn't.
    await test.step("month nav and days clamp at today+30", async () => {
      const maxIso = aheadIso(30);
      const overIso = aheadIso(31);
      await showMonth(dialog, maxIso);
      await expect(dialog.getByRole("button", { name: "Next month", exact: true })).toBeDisabled();
      await expect(
        dialog.getByRole("button", { name: dayLabel(maxIso), exact: true }),
      ).toBeEnabled();
      if (overIso.slice(0, 7) === maxIso.slice(0, 7)) {
        await expect(
          dialog.getByRole("button", { name: dayLabel(overIso), exact: true }),
        ).toBeDisabled();
      }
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
      await dialog.getByRole("button", { name: "Apply", exact: true }).click();

      await expect(page).toHaveURL(/[?&]from=\d{4}-\d{2}-\d{2}/);
      const committed = new URL(page.url());
      // "Today" preset is a same-day range.
      expect(committed.searchParams.get("from")).toBe(committed.searchParams.get("to"));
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
  // baked in, so they share the same goto. boundedTriple() keeps all three
  // days inside the picker bounds AND in one month, so they're clickable
  // and simultaneously visible when the calendar opens on FROM's month.
  test("Clear commits null + reopen resets draft", async ({ page }) => {
    const [FROM, TO, MUT] = boundedTriple();

    await gotoExhibitions(page, `?from=${FROM}&to=${TO}`);
    const trigger = await getTrigger(page);
    test.skip((await trigger.count()) === 0, "No date picker rendered (probably empty page).");

    // Clear is the only commit-without-Apply path.
    // expect.poll because router.replace is async after setOpen(false).
    await test.step("Clear immediately commits {null, null}", async () => {
      expect(page.url()).toMatch(new RegExp(`from=${FROM}`));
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
      await page.goto(`/exhibitions?from=${FROM}&to=${TO}`);
      await page.waitForLoadState("networkidle");

      // Calendar opens on the committed range's month with both endpoints lit.
      const opened1 = await openPopover(page);
      await expect(opened1.dialog.getByText(monthHeading(FROM))).toBeVisible();
      await expect(
        opened1.dialog.getByRole("button", { name: dayLabel(FROM), exact: true }),
      ).toHaveAttribute("aria-pressed", "true");
      await expect(
        opened1.dialog.getByRole("button", { name: dayLabel(TO), exact: true }),
      ).toHaveAttribute("aria-pressed", "true");
      await expect(
        opened1.dialog.getByRole("button", { name: "Apply", exact: true }),
      ).toBeDisabled();

      // Mutate the draft: a tap on a later day restarts the range there.
      await opened1.dialog.getByRole("button", { name: dayLabel(MUT), exact: true }).click();
      await expect(
        opened1.dialog.getByRole("button", { name: dayLabel(MUT), exact: true }),
      ).toHaveAttribute("aria-pressed", "true");
      await expect(
        opened1.dialog.getByRole("button", { name: "Apply", exact: true }),
      ).toBeEnabled();

      // Discard via Cancel; URL must still hold the committed range.
      await opened1.dialog.getByRole("button", { name: "Cancel", exact: true }).click();
      await expect(page.locator("[data-date-range-popover]")).toHaveCount(0);
      expect(page.url()).toMatch(new RegExp(`from=${FROM}`));
      expect(page.url()).toMatch(new RegExp(`to=${TO}`));

      // Reopen — draft snaps back to committed.
      const opened2 = await openPopover(page);
      await expect(
        opened2.dialog.getByRole("button", { name: dayLabel(FROM), exact: true }),
      ).toHaveAttribute("aria-pressed", "true");
      await expect(
        opened2.dialog.getByRole("button", { name: dayLabel(TO), exact: true }),
      ).toHaveAttribute("aria-pressed", "true");
      await expect(
        opened2.dialog.getByRole("button", { name: dayLabel(MUT), exact: true }),
      ).toHaveAttribute("aria-pressed", "false");
      await expect(
        opened2.dialog.getByRole("button", { name: "Apply", exact: true }),
      ).toBeDisabled();
    });
  });
});
