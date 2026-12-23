import { useMemo } from "react";
import type { Event } from "@sg-today/types";
import { selectConcertRail } from "@/lib/concert-rail-rank";
import { useRenderClock } from "@/lib/render-clock";

/**
 * The concerts the rail shows, and the clock they were picked by. The page holds
 * them, not the rail: the exhibition rail leaves out what is shown here, and
 * picked by another clock the two can both show a concert (#525).
 *
 * 🚨 The render that hydrates has NO clock here. A clock decides which concerts
 * are in the list, and the build's own time and the visitor's can lie on the two
 * sides of a start. Without one the list is what the read returned, in the HTML
 * and in the first render of the browser alike.
 */
export function useConcertRail(concerts: Event[], mockNow: Date | undefined) {
  const { now, live } = useRenderClock();
  const clock = mockNow ?? (live ? now : null);

  const shown = useMemo(() => selectConcertRail(concerts, clock), [concerts, clock]);
  return { shown, clock };
}
