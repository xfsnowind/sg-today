import { test, expect, type Page } from "@playwright/test";

/**
 * Prerendered pages hydrate against the clock they were BUILT with.
 *
 * Cloudflare Pages has no ISR: a prerendered page's HTML is rendered once at
 * build time and served for up to a day. Any component that reads the clock
 * while rendering (`new Date()`, `Date.now()`) produces different text in the
 * browser than in that HTML — "Last 4 days" vs "Last 3 days", "Closed" vs
 * "Open now" — and React 19 answers a text mismatch by throwing the server
 * HTML away and re-rendering the whole tree on the client. Production
 * /events/today threw exactly that (minified error #418) on 2026-12-02, while
 * the then-SSR pages did not.
 *
 * The dev server renders per request, so the gap is reproduced by moving the
 * BROWSER's clock instead: the server renders "now", the browser hydrates two
 * days and five hours later — about what a visitor sees the evening after a
 * 03:00 build, plus a missed rebuild. Two days moves every countdown, the
 * date pills and "opened today"; five hours moves opening hours.
 *
 * Desktop only — the clock gap is the external condition, not the viewport.
 */

const SHIFT_MS = (2 * 24 + 5) * 60 * 60 * 1000;

const ROUTES = ["/", "/events/today", "/exhibitions", "/concerts", "/zh"];

interface HydrationProbe {
  commits: number;
  errors: string[];
}

// Runs before any page script. Two things, both IN the page so nothing races
// CDP event delivery:
// - a minimal React DevTools hook, whose onCommitFiberRoot fires on the first
//   commit — i.e. once hydration (or its client re-render) has finished.
//   Waiting for the footer is NOT enough: it is in the server HTML, so it is
//   visible before React has even started.
// - a recorder for React 19's two hydration reports: the thrown "Hydration
//   failed because the server rendered text didn't match the client"
//   (reportError → window "error") and the logged "A tree hydrated but some
//   attributes ... didn't match" (console.error).
async function installHydrationProbe(page: Page) {
  await page.addInitScript(() => {
    const probe: HydrationProbe = { commits: 0, errors: [] };
    (window as unknown as { __hydration: HydrationProbe }).__hydration = probe;
    const record = (text: string) => {
      if (/hydrat|didn't match the client|server rendered/i.test(text)) {
        probe.errors.push(text.slice(0, 4000));
      }
    };
    const originalError = console.error;
    console.error = (...args: unknown[]) => {
      record(args.map(String).join(" "));
      originalError.apply(console, args);
    };
    window.addEventListener("error", (e) => record(String(e.error?.message ?? e.message)));
    (window as unknown as Record<string, unknown>).__REACT_DEVTOOLS_GLOBAL_HOOK__ = {
      supportsFiber: true,
      renderers: new Map(),
      inject: () => 1,
      checkDCE: () => {},
      onCommitFiberRoot: () => {
        probe.commits++;
      },
      onCommitFiberUnmount: () => {},
      onPostCommitFiberRoot: () => {},
    };
  });
}

test.describe("Test 14: prerendered pages survive a build-to-visit clock gap", () => {
  for (const route of ROUTES) {
    test(`${route} hydrates without a mismatch two days after render`, async ({ page }) => {
      await installHydrationProbe(page);
      // `setFixedTime`, not `install`: only Date moves, timers stay real.
      // `install` fakes timers too, and Next dev removes its hide-until-styled
      // `body{display:none}` on a timer — the page then never shows at all.
      await page.clock.setFixedTime(Date.now() + SHIFT_MS);

      const response = await page.goto(route);
      expect(response?.status()).toBe(200);

      // Hydration is not one commit: the shell commits first and each
      // <Suspense> boundary (the page body sits under one, for
      // useSearchParams) hydrates in a later pass — and that is where a
      // mismatch surfaces. So wait until commits stop, not for the first one.
      const read = () =>
        page.evaluate(() => (window as unknown as { __hydration: HydrationProbe }).__hydration);
      let previous = -1;
      await expect
        .poll(
          async () => {
            const { commits } = await read();
            const settled = commits > 0 && commits === previous;
            previous = commits;
            return settled;
          },
          { intervals: [1_000], timeout: 25_000 },
        )
        .toBe(true);

      const { errors } = await read();
      expect(errors, errors.join("\n---\n")).toEqual([]);
    });
  }
});
