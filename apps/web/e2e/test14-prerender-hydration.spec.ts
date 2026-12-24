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
      // Count the page's own root only. Next's dev overlay is a React root of
      // its own, mounted on a <nextjs-portal> element, and it re-renders on
      // every HMR "building"/"built" message. Under parallel workers the dev
      // server sends those for the whole poll, so its commits never stopped
      // and the page looked like it never settled (2026-12-22, a failing
      // /concerts run: the page 9 commits and done, the overlay past 100).
      // Production has no overlay.
      onCommitFiberRoot: (_rendererId: number, root: { containerInfo?: Node }) => {
        if (root.containerInfo?.nodeName === "NEXTJS-PORTAL") return;
        probe.commits++;
      },
      onCommitFiberUnmount: () => {},
      onPostCommitFiberRoot: () => {},
    };
  });
}

// Settling is slow under parallel load: with 10 workers, commits took up to
// 28.6 s to stop on `/?search=jazz` and 15.2 s on a filtered `/concerts`
// (measured 2026-12-22), past the 25 s poll that used to time out there. The
// tests that poll run under `test.slow()`, and the poll gets the test's whole
// budget minus this margin, kept for the `goto` and the final read.
const POLL_MARGIN_MS = 10_000;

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
      { intervals: [1_000], timeout: test.info().timeout - POLL_MARGIN_MS },
    )
    .toBe(true);

  const { errors } = await read();
  expect(errors, errors.join("\n---\n")).toEqual([]);
}

test.describe("Test 14: prerendered pages survive a build-to-visit clock gap", () => {
  for (const route of ROUTES) {
    test(`${route} hydrates without a mismatch two days after render`, async ({ page }) => {
      test.slow();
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
      expect(
        page.getByRole("group", { name: "Event categories" }).getByRole("button", { name: /Tech/ }),
      ).toHaveAttribute("aria-pressed", "true"),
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
      test.slow();
      await installHydrationProbe(page);
      await serveBuildHtml(page, route);

      const response = await page.goto(route);
      expect(response?.status()).toBe(200);

      await expectCleanHydration(page);
      await applied?.(page);
    });
  }
});

// ─────────────────────────────────────────────────────────────────────────────
// Group 3: a filtered full load fetches the events once (#241 review).
// - The home page refreshes its events on mount. Hydrating with the build's
//   empty query must not fire that refresh with the default filters, and the
//   URL's filters must all land in the same round, `search` included.
// - A round is one getEvents and two getConcerts calls, and getEvents pages, so
//   each round is counted by its concert-rail read: `order=on_sale_at`, no
//   `source=` filter.
// ─────────────────────────────────────────────────────────────────────────────
const isConcertRailRead = (url: URL) =>
  url.pathname.endsWith("/rest/v1/events") &&
  (url.searchParams.get("order") ?? "").startsWith("on_sale_at") &&
  !url.searchParams.has("source");

test.describe("Test 14: a filtered full load fetches the events once", () => {
  for (const route of ["/?category=tech", "/?search=jazz", "/?category=tech&search=jazz"]) {
    test(`${route} refreshes the events in one round, with the URL's filters`, async ({ page }) => {
      const rounds: URL[] = [];
      page.on("request", (req) => {
        const url = new URL(req.url());
        if (isConcertRailRead(url)) rounds.push(url);
      });
      await serveBuildHtml(page, route);

      await page.goto(route);
      // Stale rounds go out within milliseconds of the first, before any reply,
      // so once one round is out, network idle has seen them all.
      await expect.poll(() => rounds.length, { timeout: 25_000 }).toBeGreaterThan(0);
      await page.waitForLoadState("networkidle");

      const wanted = new URLSearchParams(route.slice(2));
      expect(rounds.map(String)).toHaveLength(1);
      const sent = decodeURIComponent(rounds[0].search);
      for (const value of wanted.values()) expect(sent).toContain(value);
    });
  }
});

// ─────────────────────────────────────────────────────────────────────────────
// Group 4: app/[locale]/error.tsx's script runs while React waits for it (#296).
// - Next passes that component to the page's router element by value, so the
//   element is a lazy node until the script has run. The [locale] layout renders
//   it inside its own <div>.
// - The React in Next 15.5 claims an element's server HTML twice when a lazy
//   DIRECT child resolves before React's next task (fixed by
//   facebook/react#35494), then reports #418 and rebuilds the page.
// - A normal load hits that moment 1 or 2 times in 100. So the script is held
//   until React has stopped at the layout's <div>, and React's next task is held
//   until the script has run.
// ─────────────────────────────────────────────────────────────────────────────
const ERROR_BOUNDARY_SCRIPT = /locale(?:%5D|\])[/_]error[-_]/;

async function runErrorBoundaryScriptWhileReactWaits(page: Page) {
  let release = () => {};
  const released = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.exposeFunction("__releaseScript", () => release());
  await page.route(ERROR_BOUNDARY_SCRIPT, async (route) => {
    await released;
    await route.continue();
  });
  await page.addInitScript((script) => {
    const w = window as unknown as { __releaseScript: () => void; __scriptRanInHold?: boolean };
    let held = false;
    // React stores its fiber on a DOM node once that element is done. The
    // layout's second JSON-LD script is the element right before the <div>.
    const reactIsPastJsonLd = () => {
      const jsonLd = document.querySelectorAll('body > script[type="application/ld+json"]')[1];
      return !!jsonLd && Object.keys(jsonLd).some((key) => key.startsWith("__reactFiber$"));
    };
    // React's scheduler posts a message to itself for each next task.
    const post = MessagePort.prototype.postMessage as (this: MessagePort, message: unknown) => void;
    MessagePort.prototype.postMessage = function (this: MessagePort, message: unknown) {
      if (held || !reactIsPastJsonLd()) return post.call(this, message);
      held = true;
      const onLoad = (e: globalThis.Event) => {
        if (!(e.target instanceof HTMLScriptElement) || !new RegExp(script).test(e.target.src)) {
          return;
        }
        document.removeEventListener("load", onLoad, true);
        w.__scriptRanInHold = true;
        setTimeout(() => post.call(this, message));
      };
      document.addEventListener("load", onLoad, true);
      w.__releaseScript();
    };
  }, ERROR_BOUNDARY_SCRIPT.source);
}

test.describe("Test 14: the layout hydrates when its error boundary arrives late", () => {
  test("/concerts hydrates without a mismatch when the script runs while React waits", async ({
    page,
  }) => {
    test.slow();
    await installHydrationProbe(page);
    await runErrorBoundaryScriptWhileReactWaits(page);

    // Not the load event: the page never gets there when a renamed script or a
    // changed React leaves the hold without an end.
    await page.goto("/concerts", { waitUntil: "commit" });
    await page.waitForFunction(
      () => (window as unknown as { __scriptRanInHold?: boolean }).__scriptRanInHold,
      null,
      { timeout: 20_000 },
    );
    await expectCleanHydration(page);
  });
});
