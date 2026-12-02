/**
 * Write querystring-only filter state to the URL of the page we are on, with
 * the native History API instead of `router.replace()`.
 *
 * The filter pages are prerendered (docs/deployment-and-ops.md → "Prerendered
 * pages"): the server sends the same payload whatever the query, and every
 * filter is applied in the client. A `router.replace()` still fetched that
 * static RSC payload (~400 KB on /exhibitions) on every click, and Next 15.5's
 * router intermittently never committed the URL afterwards — chips and date
 * pickers left the address bar unchanged in the production build (2026-12-02).
 * Next ≥14.1 routes native `pushState`/`replaceState` calls through its router,
 * so `useSearchParams` still updates; the home page and the nav SearchBar
 * already write their params this way.
 *
 * Builds from the LIVE URL rather than a `useSearchParams` snapshot so a param
 * another writer just set (the SearchBar's `?search=`) survives, and keeps the
 * current path, so a /zh page stays on /zh. Falsy values delete their key.
 */
export function replaceSearchParams(next: Record<string, string | null | undefined>): void {
  const params = new URLSearchParams(window.location.search);
  for (const [key, value] of Object.entries(next)) {
    if (value) params.set(key, value);
    else params.delete(key);
  }
  const qs = params.toString();
  const { pathname, hash } = window.location;
  window.history.replaceState(null, "", `${pathname}${qs ? `?${qs}` : ""}${hash}`);
}
