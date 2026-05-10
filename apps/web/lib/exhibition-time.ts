const PERMANENT_THRESHOLD_DAYS = 365 * 5;
const URGENT_THRESHOLD_DAYS = 7;
const NEW_THRESHOLD_DAYS = 14;
const SGT_OFFSET_MS = 8 * 60 * 60 * 1000;

export type TimeKind = "urgent" | "new" | "limited" | "daily" | "future";

export type TimeDisplay =
  | { kind: "urgent"; daysLeft: number; ends: Date }
  | { kind: "new"; daysSinceOpen: number }
  | { kind: "limited"; daysLeft: number; until: Date }
  | { kind: "daily" }
  | { kind: "future"; opens: Date };

interface TimeInput {
  start_time: string;
  end_time: string | null | undefined;
}

function sgtMidnight(d: Date): number {
  const sgt = new Date(d.getTime() + SGT_OFFSET_MS);
  sgt.setUTCHours(0, 0, 0, 0);
  return sgt.getTime() - SGT_OFFSET_MS;
}

function daysBetween(a: Date, b: Date): number {
  return Math.round((sgtMidnight(b) - sgtMidnight(a)) / 86_400_000);
}

export function getTimeDisplay(e: TimeInput, now: Date = new Date()): TimeDisplay {
  const start = new Date(e.start_time);
  const end = e.end_time ? new Date(e.end_time) : null;

  const daysToStart = daysBetween(now, start);
  const daysToEnd = end ? daysBetween(now, end) : Infinity;
  const daysSinceStart = -daysToStart;

  // P5: future
  if (daysToStart > 0) {
    return { kind: "future", opens: start };
  }

  // P1: urgent (closing within 7 days, including ending today)
  if (end && daysToEnd >= 0 && daysToEnd <= URGENT_THRESHOLD_DAYS) {
    return { kind: "urgent", daysLeft: daysToEnd, ends: end };
  }

  // P2: new (just opened)
  if (daysSinceStart >= 0 && daysSinceStart < NEW_THRESHOLD_DAYS) {
    return { kind: "new", daysSinceOpen: Math.abs(daysSinceStart) };
  }

  // P4: permanent
  const isPermanent = !end || daysToEnd > PERMANENT_THRESHOLD_DAYS;
  if (isPermanent) {
    return { kind: "daily" };
  }

  // P3: limited
  return { kind: "limited", daysLeft: daysToEnd, until: end };
}
