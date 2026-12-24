import { useSyncExternalStore } from "react";

/**
 * A `next/navigation` module for `vi.mock` whose `useSearchParams` follows the
 * address bar, as Next's does for native `history.replaceState` calls. Filters
 * written that way, and the nav search, reach a page the way they do in the
 * browser.
 *
 *   vi.mock("next/navigation", () => import("./helpers/next-navigation"));
 */
const listeners = new Set<() => void>();
const original = window.history.replaceState.bind(window.history);
window.history.replaceState = (...args: Parameters<History["replaceState"]>) => {
  original(...args);
  for (const notify of listeners) notify();
};

const subscribe = (notify: () => void) => {
  listeners.add(notify);
  return () => listeners.delete(notify);
};

let held = false;
let cached = { search: "", params: new URLSearchParams() };
const params = () => {
  const { search } = window.location;
  if (!held && search !== cached.search) cached = { search, params: new URLSearchParams(search) };
  return cached.params;
};

/**
 * Next takes a history call in inside a transition, so a render right after the
 * call still gets the old query. This keeps that moment until `release()`.
 */
export function holdSearchParams(): { release: () => void } {
  params();
  held = true;
  return {
    release: () => {
      held = false;
      for (const notify of listeners) notify();
    },
  };
}

export const useSearchParams = () => useSyncExternalStore(subscribe, params, params);
export const usePathname = () => "/";
export const useRouter = () => ({ replace: () => {}, push: () => {} });
