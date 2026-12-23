import {
  useCallback,
  useState,
  useSyncExternalStore,
  type Dispatch,
  type SetStateAction,
} from "react";
import { useSearchParams } from "next/navigation";
import { parseRangeParams, type DateRange } from "./date-range";

const BUILD_QUERY = new URLSearchParams();
const noSubscription = () => () => {};

/**
 * False for the render that hydrates server HTML, true from the next one. A
 * client-side navigation hydrates nothing, so it is true from its first render.
 * Work that must see the URL, like a fetch keyed on filter state, waits for it.
 */
export function useHydrated(): boolean {
  return useSyncExternalStore(
    noSubscription,
    () => true,
    () => false,
  );
}

/**
 * The query string as a prerendered page may RENDER it.
 *
 * The build renders each filter page once, with no query (under force-static
 * Next 15.5 skips its useSearchParams client-rendering bailout), and that HTML
 * is served for every query. The browser's first render already sees the
 * visitor's `?date=` / `?filter=` / `?search=`, so rendering from them
 * mismatched the HTML and React rebuilt the page body (#241). The hydrating
 * render gets the build's empty query instead; the next render gets the URL.
 */
export function useRenderSearchParams(): URLSearchParams {
  const params = useSearchParams();
  return useHydrated() ? params : BUILD_QUERY;
}

/**
 * `useState` seeded from the query: `read` sees the build's empty query while
 * hydrating and the URL's on the render after, once. A write that lands before
 * that render (a click React replays as it hydrates) wins over the URL. From
 * then on the state is the component's own, as it was when `useState` read the
 * URL directly.
 */
export function useUrlState<T>(
  read: (params: URLSearchParams) => T,
): [T, Dispatch<SetStateAction<T>>] {
  const live = useHydrated();
  const params = useRenderSearchParams();
  const [state, setState] = useState(() => ({ value: read(params), seeded: live }));
  if (live && !state.seeded) setState({ value: read(params), seeded: true });
  const setValue = useCallback<Dispatch<SetStateAction<T>>>(
    (action) =>
      setState((prev) => {
        const value =
          typeof action === "function" ? (action as (prev: T) => T)(prev.value) : action;
        return Object.is(value, prev.value) ? prev : { value, seeded: true };
      }),
    [],
  );
  return [state.value, setValue];
}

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

/** One param as filter state: seeded by `useUrlState`, and written to the address with every change. */
export function useUrlParam<T extends string>(
  key: string,
  parse: (raw: string | null) => T | null,
): [T | null, (next: T | null) => void] {
  const [value, setValue] = useUrlState((params) => parse(params.get(key)));
  const change = (next: T | null) => {
    setValue(next);
    replaceSearchParams({ [key]: next });
  };
  return [value, change];
}

/** The same for `?from=` and `?to=`, as one range. */
export function useUrlRange(): [DateRange, (next: DateRange) => void] {
  const [range, setRange] = useUrlState((params) =>
    parseRangeParams(params.get("from"), params.get("to")),
  );
  const change = (next: DateRange) => {
    setRange(next);
    replaceSearchParams({ from: next.from, to: next.to });
  };
  return [range, change];
}
