import { useEffect, useMemo, useState } from "react";
import type { Event } from "@sg-today/types";
import { selectConcertRail } from "@/lib/concert-rail-rank";

const TICK_MS = 600_000;

/**
 * The concerts the rail shows, and the clock they were picked by. The page holds
 * them, not the rail: the exhibition rail leaves out what is shown here, and
 * picked by another clock the two can both show a concert (#525).
 *
 * 🚨 The clock MUST start as null and be set in an effect.
 *
 * `useState<Date>(() => new Date())` is safe in exhibitions-client because
 * `now` there only feeds chip COUNTS. Here it decides list MEMBERSHIP: the
 * server renders with its own clock (which on Cloudflare is the last BUILD
 * time, there is no ISR), so a start_time between the two values puts a card
 * in one tree and not the other, and React discards the whole subtree on
 * hydrate. Null on first render keeps SSR and the first client render
 * byte-identical; the tick then tightens it.
 */
export function useConcertRail(concerts: Event[], mockNow: Date | undefined) {
  const [now, setNow] = useState<Date | null>(null);
  useEffect(() => {
    if (mockNow) return;
    setNow(new Date());
    const i = setInterval(() => setNow(new Date()), TICK_MS);
    return () => clearInterval(i);
  }, [mockNow]);
  const clock = mockNow ?? now;

  const shown = useMemo(() => selectConcertRail(concerts, clock), [concerts, clock]);
  return { shown, clock };
}
