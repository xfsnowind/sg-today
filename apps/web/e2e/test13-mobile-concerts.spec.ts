/**
 * Mobile (375×812) — /concerts native-<select> filter pill + rail scroll.
 *
 * Why this is a separate file and not a viewport variant of the desktop spec:
 * `ConcertFiltersMobile` is a genuinely different component, not a CSS
 * variant of `ConcertFilters`. It renders a styled pill with a fully
 * transparent native `<select>` overlaid at `inset-0`, so a tap opens the OS
 * picker. Nothing about the chip strip's assertions transfers — there are no
 * buttons, no `aria-pressed`, and the element under the tap point is
 * `opacity-0`. Same pattern as `ExhibitionFiltersMobile` and the home
 * `MobileFilters`.
 *
 * Sister: test13-concerts.spec.ts (desktop chip strip).
 */

import { test, expect, type Page } from "@playwright/test";
import { CONCERT_FILTER_KEYS } from "../lib/concert-filters";

async function isEmptyState(page: Page): Promise<boolean> {
  return (await page.getByText(/No upcoming concerts right now/).count()) > 0;
}

test.describe("Test 13 mobile — /concerts filter pill", () => {
  // Group A: the pill itself — presence, exclusivity vs the chip strip,
  // touch target, and option contents. All share one /concerts load and none
  // of them mutate URL state.
  test("pill replaces the chip strip, meets touch floor, carries All + counts", async ({
    page,
  }) => {
    await page.goto("/concerts");
    await page.waitForLoadState("networkidle");

    if (await isEmptyState(page)) {
      test.skip(true, "No future concerts in fixture; Layer-1 empty state has no filter bar.");
      return;
    }

    const select = page.locator('select[aria-label="Filter concerts"]');

    // Below 640px the chip strip is `hidden` and the pill is the only control.
    // Both existing at once would give the page two competing filter states.
    await test.step("pill present, chip strip not rendered", async () => {
      await expect(select).toHaveCount(1);
      // The desktop strip's All chip is a <button>; on mobile it must be
      // display:none, so getByRole excludes it.
      await expect(page.getByRole("button", { name: /^All · \d+$/ })).toHaveCount(0);
    });

    // The <select> is opacity-0, so measure the visible parent pill — that is
    // what the user actually aims at. 32px is the project's touch floor
    // (same probe as test4-mobile-exhibitions).
    await test.step("visible pill ≥ 32×32", async () => {
      const box = await select
        .evaluateHandle((el) => el.parentElement as HTMLElement)
        .then((h) => h.evaluate((el) => el.getBoundingClientRect()));
      expect(box.width).toBeGreaterThanOrEqual(32);
      expect(box.height).toBeGreaterThanOrEqual(32);
    });

    // The overlay must cover the whole pill, otherwise part of the visible
    // control is dead to touch.
    await test.step("transparent overlay covers the pill", async () => {
      const m = await select.evaluate((el) => {
        const s = el.getBoundingClientRect();
        const p = (el.parentElement as HTMLElement).getBoundingClientRect();
        return { s: { w: s.width, h: s.height }, p: { w: p.width, h: p.height } };
      });
      expect(Math.abs(m.s.w - m.p.w)).toBeLessThanOrEqual(2);
      expect(Math.abs(m.s.h - m.p.h)).toBeLessThanOrEqual(2);
    });

    // Options: a leading "All · N" plus one per filter whose count > 0.
    // A zero-count filter is omitted rather than shown as a dead option.
    await test.step("options start with All · N, rest carry counts", async () => {
      const options = await select.locator("option").evaluateAll((els) =>
        els.map((el) => ({
          value: (el as HTMLOptionElement).value,
          label: (el.textContent ?? "").trim(),
        })),
      );
      expect(options.length).toBeGreaterThanOrEqual(1);
      expect(options[0].value).toBe("");
      expect(options[0].label).toMatch(/^All · \d+$/);
      for (const o of options.slice(1)) {
        // Derived from CONCERT_FILTER_KEYS, never hardcoded. This assertion
        // was written as a literal `["on-sale-recent", "has-tickets"]` when
        // those were the only two keys, and #61 added `opening-soon` four
        // commits later without updating it. The suite stayed green for both
        // — locally and on the PR — because a filter only renders once its
        // count exceeds 0, and `opening-soon` needs a concert whose release
        // is still in the future. The day production data first had one
        // (Bruno Mars, release 2026-09-11), `main` went red. Importing the
        // real list means adding a fourth key cannot reproduce that.
        expect(CONCERT_FILTER_KEYS as readonly string[]).toContain(o.value);
        expect(o.label).toMatch(/ · \d+$/);
        // A rendered option must never advertise zero matches.
        expect(Number(o.label.split("·").pop()!.trim())).toBeGreaterThan(0);
      }
    });

    // The pill label mirrors the current selection, so the collapsed control
    // still tells the user what is filtered.
    await test.step("pill label shows the unfiltered total by default", async () => {
      const label = await select.evaluate((el) =>
        ((el.parentElement as HTMLElement).querySelector("span")?.textContent ?? "").trim(),
      );
      expect(label).toMatch(/^All · \d+$/);
    });
  });

  // Group B: selection commits state (URL + label + grid), so it reloads
  // between sub-steps to start from a clean /concerts.
  test("selection commits ?filter=, updates label, clears back to All", async ({ page }) => {
    await page.goto("/concerts");
    await page.waitForLoadState("networkidle");

    if (await isEmptyState(page)) {
      test.skip(true, "No future concerts in fixture.");
      return;
    }

    const select = page.locator('select[aria-label="Filter concerts"]');
    const values = await select
      .locator("option")
      .evaluateAll((els) => els.map((el) => (el as HTMLOptionElement).value).filter(Boolean));
    if (values.length === 0) {
      test.skip(true, "Both concert filters are at count 0 in this fixture; pill is All-only.");
      return;
    }
    const target = values[0];

    // selectOption fires a real change event, which is what the component
    // listens for — no React value-tracker problem here, unlike date inputs.
    await test.step("select a filter → ?filter= + pill label + matching line", async () => {
      await select.selectOption(target);
      await expect(page).toHaveURL(new RegExp(`[?&]filter=${target}`));
      const label = await select.evaluate((el) =>
        ((el.parentElement as HTMLElement).querySelector("span")?.textContent ?? "").trim(),
      );
      expect(label).not.toMatch(/^All · /);
      expect(label).toMatch(/ · \d+$/);
      await expect(page.getByText(/\d+ concerts? matching|No concerts matching/)).toBeVisible();
    });

    // Selecting back to "" is the only way out of a filter on mobile — there
    // is no second tap-to-toggle affordance, so it has to work.
    await test.step("select All → param cleared", async () => {
      await select.selectOption("");
      await expect.poll(() => page.url(), { timeout: 3000 }).not.toMatch(/[?&]filter=/);
      const label = await select.evaluate((el) =>
        ((el.parentElement as HTMLElement).querySelector("span")?.textContent ?? "").trim(),
      );
      expect(label).toMatch(/^All · \d+$/);
    });

    // A deep link must produce the same collapsed label a tap would, otherwise
    // a shared URL shows the wrong control state.
    await test.step("deep link renders the filter as selected", async () => {
      await page.goto(`/concerts?filter=${target}`);
      await page.waitForLoadState("networkidle");
      await expect(select).toHaveValue(target);
    });
  });

  // Group C: sticky filter bar + home rail touch scroll. Separate test()
  // because it scrolls the page, which the geometry reads in Group A would
  // have to undo.
  test("filter bar stays sticky; home concert rail scrolls on touch", async ({ page }) => {
    await page.goto("/concerts");
    await page.waitForLoadState("networkidle");

    // The bar is `sticky top-0` (not `top-14` like /exhibitions — this page's
    // nav is not sticky), so it must clamp to the very top of the viewport.
    // The bar is found from the select it holds: the select's nearest
    // `position: sticky` ancestor, read from computed style, not class names.
    await test.step("filter bar clamps to viewport top after scroll", async () => {
      if (await isEmptyState(page)) return;
      const select = page.getByRole("combobox", { name: "Filter concerts" });
      await expect(select).toBeVisible();
      await page.evaluate(() => window.scrollTo({ top: 900, behavior: "instant" }));
      await page.waitForFunction(() => window.scrollY > 400, undefined, { timeout: 3000 });
      const barTop = await select.evaluate((el) => {
        let node: Element | null = el;
        while (node && getComputedStyle(node).position !== "sticky") node = node.parentElement;
        return node ? node.getBoundingClientRect().top : null;
      });
      expect(barTop, "the filter select has no sticky ancestor").not.toBeNull();
      expect(barTop!).toBeLessThanOrEqual(4);
      await expect(select).toBeVisible();
    });

    // The rail is an overflow-x-auto snap scroller; on a touch viewport it must
    // actually scroll rather than clipping its overflow.
    //
    // 🚨 The scroller carries `scroll-smooth`, so assigning `scrollLeft`
    // ANIMATES. Reading it back on the next line returns the pre-animation
    // value (0) and the assertion fails even though scrolling works. Poll
    // instead, as the /exhibitions Last chance rail step in
    // test4-mobile-exhibitions does.
    await test.step("home concert rail is horizontally scrollable", async () => {
      await page.goto("/");
      await page.waitForLoadState("networkidle");
      const rail = page.getByRole("region", { name: "Upcoming concerts" });
      if ((await rail.count()) === 0) return; // no concerts in fixture

      const scroller = rail.locator(".overflow-x-auto").first();
      await expect(scroller).toHaveCount(1);
      const overflows = await scroller.evaluate((el) => el.scrollWidth > el.clientWidth + 1);
      if (!overflows) return; // fixture content fits; nothing to scroll

      await scroller.evaluate((el) => {
        el.scrollLeft = 200;
      });
      await expect
        .poll(() => scroller.evaluate((el) => el.scrollLeft), { timeout: 3000 })
        .toBeGreaterThan(0);
    });
  });
});
