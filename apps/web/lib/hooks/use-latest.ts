import { useLayoutEffect, useRef, type RefObject } from "react";

/**
 * The newest `value`, for a listener that subscribes once and must not see an
 * old one. React's `useEffectEvent` is missing from the React that Next 15.5
 * bundles for the browser: a call passes the unit tests and throws on the site.
 *
 * A layout effect, because a plain one can run after the screen has changed. An
 * Escape in between closed a sent report as "not submitted".
 */
export function useLatest<T>(value: T): RefObject<T> {
  const latest = useRef(value);
  useLayoutEffect(() => {
    latest.current = value;
  });
  return latest;
}
