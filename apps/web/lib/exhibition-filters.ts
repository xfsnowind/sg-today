import type { Event } from "@sg-today/types";
import type { DateRange } from "./date-range";
import { classify } from "./exhibition-types";
import { getOpenStatus } from "./museum-hours";

/**
 * The filters of /exhibitions: their `?filter=` keys, in the order of the
 * chips, and what each one keeps. A "mixed" place is both indoor and outdoor.
 */
const KEEPS = {
  open: (e, now) =>
    getOpenStatus(e.title, e.source_url, e.description, now, e.venue?.name) === "open",
  free: (e) => e.is_free,
  family: (e) => e.category?.includes("family") ?? false,
  indoor: (e) => classify(e).indoorOutdoor !== "outdoor",
  outdoor: (e) => classify(e).indoorOutdoor !== "indoor",
} satisfies Record<string, (e: Event, now: Date) => boolean>;

export type ExhibitionFilterKey = keyof typeof KEEPS;
export const EXHIBITION_FILTER_KEYS = Object.keys(KEEPS) as ExhibitionFilterKey[];

export function parseExhibitionFilter(raw: string | null): ExhibitionFilterKey | null {
  return EXHIBITION_FILTER_KEYS.find((key) => key === raw?.trim()) ?? null;
}

export function matchesExhibitionFilter(
  e: Event,
  key: ExhibitionFilterKey | null,
  now: Date,
): boolean {
  return key === null || KEEPS[key](e, now);
}

/** How many exhibitions each filter keeps, of all of them: not of the dates or the search in view. */
export function exhibitionFilterCounts(
  exhibitions: Event[],
  now: Date,
): Record<ExhibitionFilterKey, number> {
  const count = (key: ExhibitionFilterKey) => exhibitions.filter((e) => KEEPS[key](e, now)).length;
  return Object.fromEntries(EXHIBITION_FILTER_KEYS.map((key) => [key, count(key)])) as Record<
    ExhibitionFilterKey,
    number
  >;
}

/** The visit dates as instants, SGT midnight to the last second of the day. An open end is infinite. */
export function visitWindowMs({ from, to }: DateRange): { from: number; to: number } {
  return {
    from: from ? new Date(`${from}T00:00:00+08:00`).getTime() : -Infinity,
    to: to ? new Date(`${to}T23:59:59+08:00`).getTime() : Infinity,
  };
}

/** Whether the exhibition runs at some moment of the visit. One with no end never closes. */
export function overlapsVisit(
  e: Pick<Event, "start_time" | "end_time">,
  visit: { from: number; to: number },
): boolean {
  const end = e.end_time ? new Date(e.end_time).getTime() : Infinity;
  return new Date(e.start_time).getTime() <= visit.to && end >= visit.from;
}

/** `term` is lower case. It is looked for in the title, the venue and the description. */
export function matchesExhibitionSearch(e: Event, term: string): boolean {
  return [e.title, e.venue?.name, e.description].some((text) => text?.toLowerCase().includes(term));
}
