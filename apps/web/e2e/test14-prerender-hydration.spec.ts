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
 * The same HTML is also served for every query string, so Group 2 hydrates
 * the build's query-less HTML under a filtered URL.
 *
 * Desktop only — the clock gap and the query are the external conditions, not
 * the viewport.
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
//   attributes ... didn't match" (console.error). A production build throws
//   the first as "Minified React error #418" and never logs the second.
async function installHydrationProbe(page: Page) {
  await page.addInitScript(() => {
    const probe: HydrationProbe = { commits: 0, errors: [] };
    (window as unknown as { __hydration: HydrationProbe }).__hydration = probe;
    const record = (text: string) => {
      if (/hydrat|didn't match the client|server rendered|React error #418/i.test(text)) {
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

// Hydration is not one commit: the shell commits first and each <Suspense>
// boundary (the page body sits under one, for useSearchParams) hydrates in a
// later pass — and that is where a mismatch surfaces. So wait until commits
// stop, not for the first one.
async function expectCleanHydration(page: Page) {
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

      await expectCleanHydration(page);
    });
  }
});

// ─────────────────────────────────────────────────────────────────────────────
// Group 2: prerendered pages opened with a query string (#241).
// - The build renders each page once, with no query, and the CDN serves that
//   HTML for every query. The browser's first render already reads the
//   visitor's ?date= / ?filter= / ?search=, so anything rendered from them
//   mismatched and React rebuilt the page body.
// - The dev server renders per request WITH the query, so the document request
//   is answered with the bare path's HTML — what the CDN sends. Against the
//   production build (PLAYWRIGHT_BASE_URL) that is the same HTML anyway.
// - Each URL stacks every param one page reads, so a reader the fix misses
//   still fails its route.
// ─────────────────────────────────────────────────────────────────────────────
const sgtDay = (daysAhead: number) =>
  new Date(Date.now() + (8 + daysAhead * 24) * 60 * 60 * 1000).toISOString().slice(0, 10);

const QUERY_ROUTES: Array<{ route: string; applied?: (page: Page) => Promise<void> }> = [
  {
    route: "/?date=week&category=tech",
    applied: (page) =>
      expect(page.getByRole("tab", { name: /Tech/ })).toHaveAttribute("aria-selected", "true"),
  },
  { route: `/?from=${sgtDay(2)}&to=${sgtDay(4)}` },
  {
    route: "/?search=jazz",
    applied: (page) =>
      expect(page.getByRole("searchbox", { name: /search events/i }).first()).toHaveValue("jazz"),
  },
  { route: `/concerts?filter=has-tickets&from=${sgtDay(40)}&search=a` },
  { route: `/exhibitions?filter=free&from=${sgtDay(1)}&to=${sgtDay(3)}&search=a` },
];

async function serveBuildHtml(page: Page, route: string) {
  const target = new URL(route, "http://localhost");
  await page.route(
    (url) => url.pathname === target.pathname && url.search === target.search,
    async (r) => {
      if (!r.request().isNavigationRequest()) return r.fallback();
      const bare = new URL(target.pathname, r.request().url());
      await r.fulfill({ response: await r.fetch({ url: bare.href }) });
    },
  );
}

test.describe("Test 14: prerendered pages hydrate when opened with a query string", () => {
  for (const { route, applied } of QUERY_ROUTES) {
    test(`${route} hydrates without a mismatch, then applies the URL`, async ({ page }) => {
      await installHydrationProbe(page);
      await serveBuildHtml(page, route);

      const response = await page.goto(route);
      expect(response?.status()).toBe(200);

      await expectCleanHydration(page);
      await applied?.(page);
    });
  }
});
