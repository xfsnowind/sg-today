/**
 * What the time that the operator confirms does to the rest of an event: its stored
 * sessions and its weekly pattern.
 *
 * The site lists a recurring event by its sessions (`event_occurrences`), and its card and
 * its JSON-LD go by `schedule_pattern` before its time. No later scrape replaces them
 * unless it reads the confirmed time (#401), so they have to agree with it from here on.
 */
import {
  isSGTMidnight,
  sgtDayOf,
  sgtParts,
  type SchedulePattern,
  type SchedulePatternByDay,
} from "@sg-today/types";

/** A row of `event_occurrences`: an SGT day, and `HH:MM:SS` where the source gives a clock. */
export interface Session {
  date: string;
  start_time: string | null;
  end_time: string | null;
}

export interface StoredTime {
  start_time: string;
  end_time: string | null;
  schedule_pattern: SchedulePattern | null;
}

const WEEKDAYS: SchedulePatternByDay[] = ["SU", "MO", "TU", "WE", "TH", "FR", "SA"];

/** The SGT day and `HH:MM` of a stored time. Midnight is no clock: the source gave a day. */
export function dayAndClock(iso: string | null): { day: string | null; clock: string | null } {
  if (!iso) return { day: null, clock: null };
  const { hour, minute } = sgtParts(new Date(iso).getTime());
  return {
    day: sgtDayOf(new Date(iso)),
    clock: isSGTMidnight(iso) ? null : toClock(hour * 60 + minute),
  };
}

/** The stored time as the first values of a form. An empty string is an empty field. */
export function timeFields({ start_time, end_time }: Omit<StoredTime, "schedule_pattern">) {
  const [start, end] = [dayAndClock(start_time), dayAndClock(end_time)];
  return {
    startDate: start.day ?? "",
    startTime: start.clock ?? "",
    endDate: end.day ?? "",
    endTime: end.clock ?? "",
  };
}

/**
 * The sessions and the pattern of an event once its time is `start` to `end`.
 *
 * Only what the operator changed counts, so an unchanged time changes no session, however
 * little the stored ones agree with it:
 * - another start day drops the sessions before it, or all of them when none is on it;
 * - another end day drops the sessions after it;
 * - another clock drops none. It moves the sessions that had the old clock.
 *
 * The pattern sums up the sessions and changes with them, or goes when only some of them
 * take a new clock. Without a stored session it has only the confirmed time to agree with,
 * changed or not.
 */
export function fitSeries(
  stored: StoredTime,
  sessions: readonly Session[],
  start: string,
  end: string | null,
): {
  sessions: Session[];
  removed: number;
  sessionsChanged: boolean;
  pattern: SchedulePattern | null;
  patternChanged: boolean;
} {
  const [from, to] = [dayAndClock(stored.start_time), dayAndClock(start)];
  const [until, last] = [dayAndClock(stored.end_time), dayAndClock(end)];
  const newDay = to.day !== from.day;
  const newLastDay = last.day !== null && last.day !== until.day;

  let kept = sessions.filter(
    ({ date }) => (!newDay || date >= to.day!) && (!newLastDay || date <= last.day!),
  );
  if (newDay && !kept.some(({ date }) => date === to.day)) kept = [];

  const startClock = newDay || to.clock !== from.clock ? to.clock : null;
  const endClock = last.clock !== until.clock ? last.clock : null;
  const firstClocks = clocks(
    kept.filter(({ date }) => date === to.day),
    "start_time",
  );
  const finalDay = kept.reduce((max, { date }) => (date > max ? date : max), "");
  const finalClocks = clocks(
    kept.filter(({ date }) => date === finalDay),
    "end_time",
  );
  // The clock to move away from: the stored one, or what the sessions have in its place.
  const oldStart = firstClocks.includes(from.clock!) ? from.clock : (firstClocks[0] ?? from.clock);
  const oldEnd = clocks(kept, "end_time").includes(until.clock!) ? until.clock : finalClocks.at(-1);
  const startMoves = startClock !== null && !firstClocks.includes(startClock);

  // UNIQUE (event_id, date, start_time)
  const taken = new Set(kept.map((s) => `${s.date} ${hhmm(s.start_time)}`));
  const moved = kept.map((s) => {
    const moves =
      startMoves && hhmm(s.start_time) === oldStart && !taken.has(`${s.date} ${startClock}`);
    return withClocks(
      s,
      moves ? startClock : null,
      s.end_time && hhmm(s.end_time) === oldEnd ? endClock : null,
    );
  });

  const alone = sessions.length === 0;
  const fitted = fitPattern(stored.schedule_pattern, {
    weekday: newDay || alone ? WEEKDAYS[sgtParts(new Date(start).getTime()).weekday] : null,
    startClock: alone ? to.clock : startClock,
    endClock: alone ? last.clock : endClock,
    unlisted: !alone && kept.length === 0,
  });
  const saysOf = (clock: string | null, said?: string) => !clock || !said || hhmm(clock) === said;
  const trueOfAll = moved.every(
    (s) => saysOf(s.start_time, fitted?.startTime) && saysOf(s.end_time, fitted?.endTime),
  );
  const pattern = (startClock || endClock) && !trueOfAll ? null : fitted;
  return {
    sessions: moved,
    removed: sessions.length - kept.length,
    sessionsChanged: !same(moved, sessions),
    pattern,
    patternChanged: !same(pattern, stored.schedule_pattern ?? null),
  };
}

/** A pattern names one clock for all its days, so it takes the confirmed one. */
function fitPattern(
  pattern: SchedulePattern | null,
  now: {
    /** The one it has to have, or null to leave its weekdays alone. */
    weekday: SchedulePatternByDay | null;
    startClock: string | null;
    endClock: string | null;
    /** No session of the pattern is left. */
    unlisted: boolean;
  },
): SchedulePattern | null {
  if (!pattern || now.unlisted) return null;
  if (now.weekday && pattern.byDay?.length && !pattern.byDay.includes(now.weekday)) return null;
  if (!pattern.startTime) return pattern;
  const { start_time, end_time } = withClocks(
    { start_time: pattern.startTime, end_time: pattern.endTime ?? null },
    now.startClock,
    pattern.endTime ? now.endClock : null,
  );
  return { ...pattern, startTime: start_time!, ...(end_time && { endTime: end_time }) };
}

/**
 * `times` with a new start and end clock, null to leave one. An end that was not given
 * keeps the length of the show when a later start would otherwise reach it.
 */
function withClocks<T extends Pick<Session, "start_time" | "end_time">>(
  times: T,
  start: string | null,
  end: string | null,
): T {
  const was = { start: hhmm(times.start_time), end: hhmm(times.end_time) };
  const reached = start && was.start && was.end && was.end > was.start && was.end <= start;
  const length = reached ? minutes(was.end!) - minutes(was.start!) : 0;
  return {
    ...times,
    start_time: start ?? times.start_time,
    end_time: end ?? (reached ? toClock(minutes(start) + length) : times.end_time),
  };
}

/** The clocks that `sessions` have in `field`, earliest first. */
function clocks(sessions: readonly Session[], field: "start_time" | "end_time"): string[] {
  return sessions.flatMap((s) => hhmm(s[field]) ?? []).sort();
}

const hhmm = (clock: string | null) => clock && clock.slice(0, 5);
const minutes = (clock: string) => Number(clock.slice(0, 2)) * 60 + Number(clock.slice(3, 5));
const toClock = (ofDay: number) =>
  [Math.floor(ofDay / 60) % 24, ofDay % 60].map((n) => String(n).padStart(2, "0")).join(":");
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
