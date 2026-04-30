const PERMANENT_THRESHOLD_DAYS = 365 * 5;
const URGENT_THRESHOLD_DAYS = 7;
const NEW_THRESHOLD_DAYS = 14;
const SGT_OFFSET_MS = 8 * 60 * 60 * 1000;

export type TimeKind = "urgent" | "new" | "limited" | "daily" | "future";

export interface TimeDisplay {
  kind: TimeKind;
  text: string;
  badge?: { emoji: string; tone: "red" | "orange" | "green" };
}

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

function fmtShort(d: Date): string {
  return d.toLocaleString("en-GB", { day: "numeric", month: "short", timeZone: "Asia/Singapore" });
}

function fmtWeekday(d: Date): string {
  return d.toLocaleString("en-US", { weekday: "short", timeZone: "Asia/Singapore" });
}

export function getTimeDisplay(e: TimeInput, now: Date = new Date()): TimeDisplay {
  const start = new Date(e.start_time);
  const end = e.end_time ? new Date(e.end_time) : null;

  const daysToStart = daysBetween(now, start);
  const daysToEnd = end ? daysBetween(now, end) : Infinity;
  const daysSinceStart = -daysToStart;

  // P5: future
  if (daysToStart > 0) {
    return {
      kind: "future",
      text: `Opens ${fmtShort(start)}`,
      badge: { emoji: "🔜", tone: "green" },
    };
  }

  // P1: urgent (closing within 7 days, including ending today)
  if (end && daysToEnd >= 0 && daysToEnd <= URGENT_THRESHOLD_DAYS) {
    const dayWord = daysToEnd === 1 ? "1 day" : `${daysToEnd} days`;
    return {
      kind: "urgent",
      text: `Last ${dayWord} · ends ${fmtWeekday(end)}`,
      badge: { emoji: "🔥", tone: "red" },
    };
  }

  // P2: new (just opened)
  if (daysSinceStart >= 0 && daysSinceStart < NEW_THRESHOLD_DAYS) {
    const since =
      daysSinceStart === 0
        ? "opened today"
        : daysSinceStart === 1
          ? "opened yesterday"
          : `opened ${daysSinceStart}d ago`;
    return {
      kind: "new",
      text: `New · ${since}`,
      badge: { emoji: "✨", tone: "orange" },
    };
  }

  // P4: permanent
  const isPermanent = !end || daysToEnd > PERMANENT_THRESHOLD_DAYS;
  if (isPermanent) {
    return { kind: "daily", text: "Daily" };
  }

  // P3: limited
  return { kind: "limited", text: `Until ${fmtShort(end)} · ${daysToEnd}d left` };
}
