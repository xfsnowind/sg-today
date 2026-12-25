import {
  isEventOver,
  isSGTMidnight,
  sgtDayOf,
  sgtParts,
  TIME_SECTIONS,
  type DateView,
  type Event,
} from "@sg-today/types";
import { firstEventsFirst } from "@/lib/fetch-first-events";
import { getSingaporeHour, isAllDayEvent } from "./classify";
import { compareForDisplay } from "./display";

/**
 * The cards of a date view and the sections they stand in. `TimeSections` shows them,
 * and `prefetchHome` picks from them what the HTML holds.
 */

/** `from` is the first SGT day of a custom range, which then replaces the view's own (#45). */
interface ViewClock {
  now: Date;
  from?: string;
}

/**
 * The events of the time sections in the order of their cards: with a picture, without
 * one, sold out. In each of these ranks, what starts in the view comes before what has
 * run for months (#810). The archive keeps the latest first. `endedLast` puts what is
 * over behind all of them.
 */
export function orderCards(
  events: Event[],
  view: DateView,
  { now, from, endedLast = false }: ViewClock & { endedLast?: boolean },
): Event[] {
  const timed = events.filter((e) => !isAllDayEvent(e));
  const cards = view === "past" ? timed : firstEventsFirst(timed, view, { now, from });
  return cards.sort((a, b) => compareForDisplay(a, b, endedLast ? now.getTime() : undefined));
}

interface CardSection {
  /** One of `TIME_SECTIONS`, or an SGT day (YYYY-MM-DD) in a view of several days. */
  id: string;
  events: Event[];
  /** The part of the day is over. Its section stands at the bottom, marked "Ended". */
  isPast: boolean;
}

/** Whether a view has a section for each day, not for each part of its one day. */
export const hasDaySections = (view: DateView) => view !== "today" && view !== "tomorrow";

/** The sections of a view from top to bottom. The `cards` keep their order. */
export function cardSections(
  cards: Event[],
  view: DateView,
  { now, from }: ViewClock,
): CardSection[] {
  if (hasDaySections(view)) {
    // What starts before the range stands under its first day: a festival that began
    // last Friday is under Saturday in the view of the weekend.
    const firstDay = from ?? getRangeStartDateKey(view, now) ?? "";
    const byDay = new Map<string, Event[]>();
    for (const e of cards) {
      const startDay = sgtDayOf(new Date(e.start_time));
      const day = startDay < firstDay ? firstDay : startDay;
      const section = byDay.get(day);
      if (section) section.push(e);
      else byDay.set(day, [e]);
    }
    const days = [...byDay].sort(([a], [b]) => a.localeCompare(b));
    if (view === "past") days.reverse();
    return days.map(([id, events]) => ({ id, events, isPast: false }));
  }

  const currentHour = getSingaporeHour(now.toISOString());
  // An event without a clock is on all day (#182), so today it stands in the part
  // of the day that is now. In "Early Birds" it was called ended from noon on.
  const hourOf = (e: Event) =>
    view === "today" && isSGTMidnight(e.start_time) && !isEventOver(e, now.getTime())
      ? currentHour
      : getSingaporeHour(e.start_time);
  const parts = TIME_SECTIONS.map(({ id, startHour, endHour }) => ({
    id,
    events: cards.filter((e) => hourOf(e) >= startHour && hourOf(e) < endHour),
    isPast: isSectionEnded(view, endHour, currentHour),
  })).filter((part) => part.events.length > 0);
  return [...parts.filter((part) => !part.isPast), ...parts.filter((part) => part.isPast)];
}

/**
 * How many events of its view the HTML of a page does not hold. Every number on the page
 * adds them to the events it has, until the browser has read the view itself (#881).
 */
export interface LeftOut {
  /** All of them, as `countRenderedEvents` counts. */
  events: number;
  /** Those that belong in the exhibition rail. */
  exhibitions: number;
  /** Those of each time or day section, by its id. */
  sections: Record<string, number>;
}

export const NOTHING_LEFT_OUT: LeftOut = { events: 0, exhibitions: 0, sections: {} };

/** Whether a section should show "Ended" badge — only for today's events */
export function isSectionEnded(
  dateFilter: DateView,
  sectionEndHour: number,
  currentHour: number,
): boolean {
  return dateFilter === "today" && sectionEndHour <= currentHour;
}

/** The SGT day `n` days on, in steps of 24 h: Singapore has no summer time, the visitor's own zone may (#542). */
export const dayAfter = (now: Date, n: number) =>
  sgtDayOf(new Date(now.getTime() + n * 86_400_000));

/**
 * For multi-day filters, return the SGT date string (YYYY-MM-DD) that marks
 * the start of the visible range. Events whose start_time falls before this
 * boundary should be bucketed under this date, not their actual start date.
 * Returns null when no clamp applies (e.g., today, tomorrow, past).
 */
export function getRangeStartDateKey(dateFilter: DateView, now: Date): string | null {
  const { weekday } = sgtParts(now.getTime());
  if (dateFilter === "weekend") return dayAfter(now, weekday === 0 ? 0 : 6 - weekday); // Sunday: today
  // Not this week's Monday: the days before today are over and get no section.
  if (dateFilter === "week") return dayAfter(now, 0);
  if (dateFilter === "next-week") return dayAfter(now, weekday === 0 ? 1 : 8 - weekday);
  return null;
}
