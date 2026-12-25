import type { Event } from "@sg-today/types";
import { dedupExhibitionEvents, isAllDayEvent } from "@/lib/events/classify";
import { getTimeDisplay, type TimeKind } from "@/lib/exhibition-time";

const KIND_BUCKET: Record<TimeKind, number> = {
  future: 0,
  urgent: 1,
  new: 2,
  limited: 3,
  daily: 4,
};

const BUCKET_BASE = 100_000;
const DAY_MS = 86_400_000;

function rankForRail(e: Event, now: Date): number {
  const display = getTimeDisplay(e, now);
  const bucket = KIND_BUCKET[display.kind] * BUCKET_BASE;
  const start = new Date(e.start_time).getTime();
  const end = e.end_time ? new Date(e.end_time).getTime() : null;

  // Within each bucket, prefer the most time-relevant event:
  //   future  → soonest opening first  (smallest start − now)
  //   urgent  → soonest closing first  (smallest end − now)
  //   new     → most recently opened   (smallest now − start)
  //   limited → soonest closing first  (smallest end − now)
  //   daily   → tie-break by free
  let secondary = 0;
  if (display.kind === "future") {
    secondary = Math.max(0, Math.round((start - now.getTime()) / DAY_MS));
  } else if (display.kind === "urgent" || display.kind === "limited") {
    secondary = end ? Math.max(0, Math.round((end - now.getTime()) / DAY_MS)) : 9_999;
  } else if (display.kind === "new") {
    secondary = Math.max(0, Math.round((now.getTime() - start) / DAY_MS));
  }

  return bucket + secondary - (e.is_free ? 0.1 : 0);
}

/**
 * The exhibitions of a list in the order of the rail.
 *
 * Dedup occurrence-expanded rows so a Daily Mandai event or a year-long
 * NatGallery tour doesn't burn 8 rail slots with the same id; ranking
 * then operates on parent series windows for accurate lifecycle bucketing.
 */
export function rankExhibitions(events: Event[], now: Date): Event[] {
  return dedupExhibitionEvents(events)
    .filter((e) => isAllDayEvent(e))
    .sort((a, b) => rankForRail(a, now) - rankForRail(b, now));
}
