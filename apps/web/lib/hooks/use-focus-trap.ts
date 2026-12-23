import { useEffect, type RefObject } from "react";
import { useLatest } from "./use-latest";

const FOCUSABLE =
  'a[href], button:not([disabled]), textarea:not([disabled]), input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])';

/**
 * Where Tab must put focus to keep it in `panel`, or null when the browser's
 * own move stays inside. Focus starts on the panel itself in some dialogs
 * (tabIndex -1), so Tab from there goes round too: without that the first Tab
 * left the report modal (round-3 M2).
 */
function trapTarget(
  panel: HTMLElement,
  backwards: boolean,
  recapture: boolean,
): HTMLElement | null {
  const controls = panel.querySelectorAll<HTMLElement>(FOCUSABLE);
  if (controls.length === 0) return null;
  const active = document.activeElement;
  const edge = backwards ? controls[0] : controls[controls.length - 1];
  const opposite = backwards ? controls[controls.length - 1] : controls[0];
  if (active === edge || active === panel) return opposite;
  return recapture && !panel.contains(active) ? opposite : null;
}

/**
 * While `active`, Tab goes round inside the panel and Escape calls `onEscape`.
 *
 * Focus falls out of an open dialog when the focused control is disabled or
 * unmounted (round-4 M6). The next Tab brings it back, unless `recapture` is
 * false: then Tab goes on from where the browser is.
 *
 * The caller moves focus in on open and back on close: each dialog starts on
 * another control.
 */
export function useFocusTrap(
  panelRef: RefObject<HTMLElement | null>,
  active: boolean,
  onEscape: (e: KeyboardEvent) => void,
  { recapture = true }: { recapture?: boolean } = {},
): void {
  const latestOnEscape = useLatest(onEscape);
  useEffect(() => {
    if (!active) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        latestOnEscape.current(e);
        return;
      }
      if (e.key !== "Tab" || !panelRef.current) return;
      const target = trapTarget(panelRef.current, e.shiftKey, recapture);
      if (!target) return;
      e.preventDefault();
      target.focus();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [panelRef, active, recapture, latestOnEscape]);
}
