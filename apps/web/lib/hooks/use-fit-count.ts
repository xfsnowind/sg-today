import { useEffect, useState, type RefObject } from "react";

/** The row's `gap-2`. */
const GAP = 8;

const rowWidth = (widths: number[]) =>
  widths.reduce((sum, width) => sum + width, 0) + GAP * Math.max(0, widths.length - 1);

/** How many of `widths` fit in `available`, with a More button behind them unless all do. */
function fitCount(widths: number[], moreWidth: number, available: number): number {
  if (rowWidth(widths) <= available) return widths.length;
  let count = 0;
  while (rowWidth([...widths.slice(0, count + 1), moreWidth]) <= available) count++;
  return count;
}

/**
 * How many of a row's `itemCount` pills fit on one line. `measureRef` is a
 * hidden copy of the row: every pill at its full width, then the More button.
 * `trailingRef` is a slot behind the pills that keeps its room.
 *
 * Measures when the row or the slot changes size, and when an entry of
 * `remeasureOn` does: whatever else changes a pill's width or mounts the slot.
 */
export function useFitCount(
  containerRef: RefObject<HTMLElement | null>,
  measureRef: RefObject<HTMLElement | null>,
  itemCount: number,
  trailingRef?: RefObject<HTMLElement | null>,
  remeasureOn: readonly unknown[] = [],
): number {
  const [fit, setFit] = useState(itemCount);

  useEffect(() => {
    const container = containerRef.current;
    const measure = measureRef.current;
    if (!container || !measure) return;
    const trailing = trailingRef?.current;
    const update = () => {
      // Not laid out (jsdom, display:none): every pill would go behind More.
      if (container.clientWidth === 0) return;
      const widths = Array.from(measure.children, (el) => (el as HTMLElement).offsetWidth);
      const moreWidth = widths.pop() ?? 0;
      const reserved = trailing ? trailing.offsetWidth + GAP : 0;
      setFit(fitCount(widths, moreWidth, container.clientWidth - reserved));
    };
    update();
    const observer = new ResizeObserver(update);
    observer.observe(container);
    if (trailing) observer.observe(trailing);
    return () => observer.disconnect();
  }, [containerRef, measureRef, itemCount, trailingRef, ...remeasureOn]);

  return fit;
}

/**
 * The first `visibleCount` items, and the rest for the More list. An active
 * item that would go to the list takes the last place in the row, so a visitor
 * always sees the current choice.
 */
export function splitForOverflow<T>(
  items: readonly T[],
  activeIndex: number,
  visibleCount: number,
): { visible: T[]; overflow: T[] } {
  const row = [...items];
  if (visibleCount > 0 && activeIndex >= visibleCount) {
    const last = visibleCount - 1;
    [row[last], row[activeIndex]] = [row[activeIndex], row[last]];
  }
  return { visible: row.slice(0, visibleCount), overflow: row.slice(visibleCount) };
}
