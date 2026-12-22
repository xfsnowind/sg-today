/**
 * The hydration probe of test14-prerender-hydration, for specs that check more
 * routes the same way (E2E-26). test14 keeps its own copy until X-27 settles
 * how long its poll waits.
 *
 * - `installHydrationProbe` counts React commits through a minimal DevTools
 *   hook and records React 19's two hydration reports (the thrown text
 *   mismatch, minified #418 in production, and the logged attribute mismatch).
 * - `expectCleanHydration` waits until commits stop, then expects no report.
 *   Its poll takes the test's own budget, so a slow route under load gets
 *   what `test.slow()` gives it instead of a fixed 25 s.
 * - `serveBuildHtml` answers a query URL's document with the bare path's
 *   HTML, as the CDN serves a prerendered page.
 */
import { test, expect, type Page } from "@playwright/test";

/** Two days and five hours: the evening after a 03:00 build, plus a missed rebuild. */
export const SHIFT_MS = (2 * 24 + 5) * 60 * 60 * 1000;

interface HydrationProbe {
  commits: number;
  errors: string[];
}

export async function installHydrationProbe(page: Page) {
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
      // Count only the page's own React root. Next's dev overlay is a separate
      // root on a <nextjs-portal> element that re-renders on every HMR
      // building/built frame, so under parallel workers the poll never
      // settled (#313 fixed the same probe in test14). Production has no overlay.
      onCommitFiberRoot: (_rendererId: number, root: { containerInfo?: Node }) => {
        if (root.containerInfo?.nodeName === "NEXTJS-PORTAL") return;
        probe.commits++;
      },
      onCommitFiberUnmount: () => {},
      onPostCommitFiberRoot: () => {},
    };
  });
}

export async function expectCleanHydration(page: Page) {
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
      { intervals: [1_000], timeout: test.info().timeout - 10_000 },
    )
    .toBe(true);

  const { errors } = await read();
  expect(errors, errors.join("\n---\n")).toEqual([]);
}

export async function serveBuildHtml(page: Page, route: string) {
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
