import { useEffect, useState, type RefObject } from "react";

/** Between the anchor and the popover, and between the popover and the window's edge. */
const GAP = 8;

/**
 * Where a popover `width` pixels wide hangs under its anchor, for `position:
 * fixed`. It follows the anchor while the page scrolls or resizes. Null while
 * not `enabled`.
 */
export function useAnchoredPosition(
  anchorRef: RefObject<HTMLElement | null>,
  enabled: boolean,
  width: number,
): { top: number; left: number } | null {
  const [position, setPosition] = useState<{ top: number; left: number } | null>(null);

  useEffect(() => {
    if (!enabled) return;
    const update = () => {
      if (!anchorRef.current) return;
      const anchor = anchorRef.current.getBoundingClientRect();
      // Kept inside the window (review F7): the home trigger is the last item
      // of a row that does not wrap, and nothing scrolls to a fixed popover
      // that hangs over the right edge.
      const left = Math.max(GAP, Math.min(anchor.left, window.innerWidth - width - GAP));
      setPosition({ top: anchor.bottom + GAP, left });
    };
    update();
    window.addEventListener("resize", update);
    // Capture: a scroll inside any element moves the anchor and does not bubble.
    window.addEventListener("scroll", update, true);
    return () => {
      window.removeEventListener("resize", update);
      window.removeEventListener("scroll", update, true);
    };
  }, [anchorRef, enabled, width]);

  return enabled ? position : null;
}
