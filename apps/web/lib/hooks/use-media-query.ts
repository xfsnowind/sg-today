import { useCallback, useSyncExternalStore } from "react";

/** jsdom has no `matchMedia`: nothing matches there. */
const queryList = (query: string) => window.matchMedia?.(query);

/**
 * Whether the window matches `query`. False in the server's HTML and in the
 * render that hydrates it.
 */
export function useMediaQuery(query: string): boolean {
  const subscribe = useCallback(
    (onChange: () => void) => {
      const list = queryList(query);
      list?.addEventListener("change", onChange);
      return () => list?.removeEventListener("change", onChange);
    },
    [query],
  );
  return useSyncExternalStore(
    subscribe,
    () => queryList(query)?.matches ?? false,
    () => false,
  );
}
