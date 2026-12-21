/**
 * Compile every route the suite visits, BEFORE any test's clock starts.
 *
 * Turbopack compiles a route on first request. In dev that first compile can
 * take tens of seconds, and it lands inside whichever test happens to navigate
 * first — which then blows its 30s budget while sitting in a
 * `waitForLoadState("networkidle")`. The signature is unmistakable and was
 * measured on 2026-09-05: two consecutive cold-cache runs each lost exactly
 * one test at exactly 30.1s on the suite's FIRST navigation, and it was a
 * DIFFERENT test each time (test8's exhibitions rail, then test1's morning
 * audit). Two warm re-runs immediately after: 54 passed, 0 failed.
 *
 * A per-test prewarm (`test6`'s `goto("/contact")`) fixes one route for one
 * file. This fixes the class: it runs as a `dependencies` project, so the
 * compile is paid once, outside every test's timeout, and the first real
 * navigation is always warm.
 *
 * CI feels this MORE than local, not less — its cache starts empty on every
 * run, where a laptop usually has a warm `.next`. With `retries: 1` the race
 * showed up there as a flaky-then-green retry rather than a failure, which is
 * why it went unnoticed.
 *
 * Uses a real browser navigation rather than an API GET: a GET compiles the
 * server component, but the client chunks compile when the browser asks for
 * them, and the tests need both.
 */
import { test } from "@playwright/test";

/**
 * Every route a spec navigates to first. Cheap to keep complete — a missing
 * entry costs one flake on a cold cache, not a wrong result. Ordered heaviest
 * first so the longest compile starts immediately.
 */
const ROUTES = [
  "/",
  "/exhibitions",
  "/events/today/music",
  "/zh",
  "/zh/exhibitions",
  "/concerts",
  "/events/today",
  "/about",
  "/contact",
  "/faq",
  "/privacy",
  "/admin/login",
  "/admin/review",
  "/admin/rules",
];

// Generous timeout: this test IS the cold compile, so it must be allowed to
// take what the compile takes. Project-level, so no other test inherits it.
test("prewarm routes", async ({ page }) => {
  for (const route of ROUTES) {
    // `domcontentloaded`, not networkidle: the goal is to make the server
    // compile the route, not to wait for its data or its images.
    await page.goto(route, { waitUntil: "domcontentloaded" }).catch(() => {
      // A route that fails to prewarm must not fail the suite — the specs that
      // own it will report it properly. This is an optimisation, not a gate.
    });
  }
});
