import { test, expect } from "@playwright/test";
import { openPage } from "./gate";

/**
 * Mobile (375×812) — /exhibitions visit-date bottom sheet.
 *
 * On <640px the popover renders as a `fixed inset-x-0 bottom-0 max-h-[85vh]`
 * sheet portalled to body, over a backdrop that dismisses it on tap. The
 * filter strip stays sticky under the nav.
 */

// Returns false when trigger isn't rendered (empty fixture).
async function openVisitPopover(page: import("@playwright/test").Page): Promise<boolean> {
  const trigger = page.getByRole("button", { name: /Filter by visit dates/ });
  if ((await trigger.count()) === 0) return false;
  await trigger.click();
  const dialog = page.locator("[data-date-range-popover]");
  await dialog.waitFor({ state: "visible", timeout: 3000 });
  // The picker-rise entrance animation moves the sheet — wait for it to
  // finish so geometry assertions and taps see the settled position.
  await dialog.evaluate((el) =>
    Promise.all(el.getAnimations({ subtree: true }).map((a) => a.finished)),
  );
  return true;
}

test.describe("Test 4 mobile — /exhibitions bottom sheet", () => {
  // Group A: page-level checks (no popover).
  // Sticky strip / chip touch targets / Last chance rail scroll all share
  // the same /exhibitions baseline page.
  test("sticky strip + chip touch targets + Last chance scroll", async ({ page }) => {
    await openPage(page, "/exhibitions");

    const trigger = page.getByRole("button", { name: /Filter by visit dates/ });
    if ((await trigger.count()) === 0) {
      test.skip(true, "No visit-date trigger rendered (probably empty fixture).");
      return;
    }

    const filterSelect = page.getByLabel("Filter exhibitions");

    // Sticky strip clamps under the nav (h-14 = 56px) after scroll, so the
    // filter pill at its start stays just under the nav.
    await test.step("sticky strip clamps under nav after scroll", async () => {
      await page.evaluate(() => window.scrollTo({ top: 800, behavior: "instant" }));
      await page.waitForFunction(() => window.scrollY > 600, undefined, { timeout: 3000 });
      const pillBox = await filterSelect.boundingBox();
      expect(pillBox).not.toBeNull();
      expect(pillBox!.y).toBeGreaterThanOrEqual(56);
      expect(pillBox!.y).toBeLessThan(100);
      await expect(trigger).toBeVisible();
      // Reset for next steps.
      await page.evaluate(() => window.scrollTo(0, 0));
      await page.waitForTimeout(50);
    });

    // #128: on <640px the chip strip is replaced by a compact <select> pill +
    // VisitDatePicker trigger. Both must meet the 32px touch-target floor.
    // The <select> overlay is opacity-0 so we measure its visible parent.
    await test.step("mobile filter pill + visit-date trigger ≥ 32×32", async () => {
      await expect(filterSelect).toHaveCount(1);
      const pillBox = await filterSelect
        .evaluateHandle((el) => el.parentElement as HTMLElement)
        .then((h) => h.evaluate((el) => el.getBoundingClientRect()));
      expect(pillBox.width).toBeGreaterThanOrEqual(32);
      expect(pillBox.height).toBeGreaterThanOrEqual(32);
      const triggerBox = await trigger.boundingBox();
      expect(triggerBox).not.toBeNull();
      expect(triggerBox!.width).toBeGreaterThanOrEqual(32);
      expect(triggerBox!.height).toBeGreaterThanOrEqual(32);
    });

    // Last chance rail scrolls horizontally on touch devices.
    // No-op when no exhibition closes within 7 days, or the rail's cards fit.
    // The scroller snaps, so a `scrollLeft` read right after the assignment
    // can still see the old value: poll it, as test13-mobile does.
    // The scroller is the rail's first descendant whose computed overflow-x
    // scrolls, not a class name.
    await test.step("Last chance rail is horizontally scrollable", async () => {
      const rail = page.locator('section[aria-label*="Last chance"]');
      if ((await rail.count()) === 0) return;
      await expect(rail).toBeVisible();
      const scroller = (scrollTo?: number) =>
        rail.evaluate((section, left) => {
          const el = [...section.querySelectorAll("*")].find((n) =>
            ["auto", "scroll"].includes(getComputedStyle(n).overflowX),
          );
          if (!el) return null;
          if (left !== undefined) el.scrollLeft = left;
          return { overflows: el.scrollWidth > el.clientWidth + 1, left: el.scrollLeft };
        }, scrollTo);
      const before = await scroller();
      expect(before, "the Last chance rail has no horizontal scroller").not.toBeNull();
      if (!before!.overflows) return;
      await scroller(200);
      await expect.poll(async () => (await scroller())?.left, { timeout: 3000 }).toBeGreaterThan(0);
    });
  });

  // Group B: read-only popover layout / structure. Both sub-checks share one
  // open() — neither dismisses the dialog or mutates the URL.
  test("popover layout, z-index", async ({ page }) => {
    await openPage(page, "/exhibitions");

    if (!(await openVisitPopover(page))) {
      test.skip(true, "No visit-date trigger rendered.");
      return;
    }

    const dialog = page.locator("[data-date-range-popover]");

    // Popover layout shape on mobile: bottom-anchored, full-bleed, ≤ 85vh tall.
    await test.step("fixed-bottom sheet metrics", async () => {
      const m = await page.evaluate(() => {
        const el = document.querySelector("[data-date-range-popover]") as HTMLElement | null;
        if (!el) return null;
        const r = el.getBoundingClientRect();
        return {
          bottom: r.bottom,
          width: r.width,
          height: r.height,
          vw: window.innerWidth,
          vh: window.innerHeight,
        };
      });
      expect(m).not.toBeNull();
      expect(Math.abs(m!.bottom - m!.vh)).toBeLessThanOrEqual(2); // bottom: 0
      expect(Math.abs(m!.width - m!.vw)).toBeLessThanOrEqual(2); // inset-x-0
      expect(m!.height).toBeLessThanOrEqual(m!.vh * 0.85 + 2); // max-h-[85vh]
    });

    // Sheet sits ABOVE page content. Probe bottom-center pixel and walk up
    // parents — must hit the dialog before any page content.
    await test.step("z-index: dialog covers bottom of viewport", async () => {
      const onTop = await page.evaluate(() => {
        const x = Math.floor(window.innerWidth / 2);
        const y = window.innerHeight - 20;
        let node = document.elementFromPoint(x, y) as Element | null;
        while (node) {
          if (node instanceof HTMLElement && node.hasAttribute("data-date-range-popover"))
            return true;
          node = node.parentElement;
        }
        return false;
      });
      expect(onTop).toBe(true);
    });

    // Sanity check the dialog is still present after all reads.
    await expect(dialog).toBeVisible();
  });

  // Group C: state mutations (URL or dismissal). Each step reloads to clean
  // /exhibitions because they each commit or close the dialog.
  test("backdrop dismiss, preset Apply commits, draft stays local", async ({ page }) => {
    await openPage(page, "/exhibitions");

    const trigger = page.getByRole("button", { name: /Filter by visit dates/ });
    if ((await trigger.count()) === 0) {
      test.skip(true, "No visit-date trigger rendered.");
      return;
    }

    // Tapping backdrop dismisses without committing. URL unchanged.
    await test.step("backdrop tap dismisses (URL clean)", async () => {
      await openPage(page, "/exhibitions");
      await openVisitPopover(page);
      const dialog = page.locator("[data-date-range-popover]");
      const urlBefore = page.url();
      // (20, 20) is unambiguously inside the backdrop (sheet sits at the bottom).
      await page.mouse.click(20, 20);
      await expect(dialog).toHaveCount(0, { timeout: 3000 });
      expect(page.url()).toBe(urlBefore);
    });

    // Mobile happy path: Today preset → Apply → URL gains range, label updates.
    await test.step("Today + Apply commits to URL", async () => {
      await openPage(page, "/exhibitions");
      await openVisitPopover(page);
      const dialog = page.locator("[data-date-range-popover]");
      await dialog.getByRole("button", { name: "Today" }).click();
      // force: true — Apply sits at the bottom of a fixed sheet; on mobile
      // Chromium window.innerHeight exceeds the configured viewport height
      // (899 vs 812) so the button renders just below Playwright's actionability
      // boundary even though it is visually reachable on a real device.
      await dialog.getByRole("button", { name: "Apply" }).click({ force: true });
      await expect(page).toHaveURL(/from=\d{4}-\d{2}-\d{2}.*to=\d{4}-\d{2}-\d{2}/);
      await expect(dialog).toHaveCount(0);
      // Trigger label switches from placeholder "📅 Visiting on…" to a date.
      const label = (await trigger.textContent()) ?? "";
      expect(label.replace(/\s+/g, " ").trim()).not.toMatch(/^📅?\s*Visiting on/);
    });

    // Draft pattern: preset writes ONLY to local draft until Apply.
    // URL must stay clean before Apply.
    await test.step("preset draft does not leak to URL until Apply", async () => {
      await openPage(page, "/exhibitions");
      await openVisitPopover(page);
      const dialog = page.locator("[data-date-range-popover]");
      await dialog.getByRole("button", { name: "Next 7 days" }).click();
      // Pre-Apply: draft is local-only, URL stays clean.
      expect(page.url()).not.toMatch(/[?&](from|to)=/);
      // force: true — same reason as above (Apply below Playwright viewport).
      await dialog.getByRole("button", { name: "Apply" }).click({ force: true });
      await expect(page).toHaveURL(/from=\d{4}-\d{2}-\d{2}.*to=\d{4}-\d{2}-\d{2}/);
    });
  });
});
