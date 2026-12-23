import type { DateFilter } from "@sg-today/types";
import { parseRangeParams, type DateRange } from "@/components/date-range-picker";

/**
 * When the page lists events: one preset, or a custom from/to window (issue
 * #45). Never both: a preset hidden under a range came back when the visitor
 * cleared the range (review F6).
 */
export type DateSelection =
  | { kind: "preset"; date: DateFilter }
  | { kind: "range"; range: DateRange };

/** Everything the filter bar holds. The search belongs to the nav (`?search=`). */
export interface HomeFilters {
  when: DateSelection;
  category: string;
}

/** The parts that a route sets, or one click changes. */
export interface FilterPatch {
  date?: DateFilter;
  category?: string;
}

const PRESETS: DateFilter[] = ["today", "tomorrow", "weekend", "week", "next-week", "past"];

// One object, so the picker sees the same `value` on every render of a preset
// view and an open draft survives the page re-rendering under it.
const NO_RANGE: DateRange = { from: null, to: null };

const isPreset = (value: string | null): value is DateFilter =>
  PRESETS.includes(value as DateFilter);

/** The selection after the picker commits `range`. An empty one clears a range. */
export function selectRange(current: DateSelection, range: DateRange): DateSelection {
  if (range.from || range.to) return { kind: "range", range };
  return current.kind === "range" ? { kind: "preset", date: "today" } : current;
}

/**
 * The filters a URL opens the page with. A valid range wins over `?date=`, and
 * over the preset of a route like /events/weekend.
 */
export function readHomeFilters(params: URLSearchParams, initial: FilterPatch): HomeFilters {
  const urlDate = params.get("date");
  const preset = initial.date ?? (isPreset(urlDate) ? urlDate : "today");
  const range = parseRangeParams(params.get("from"), params.get("to"));
  return {
    when: selectRange({ kind: "preset", date: preset }, range),
    category: initial.category ?? params.get("category") ?? "all",
  };
}

/**
 * The query for a view, built from nothing: defaults are left out, and so is
 * any parameter that is not a filter. `/` is today, all categories.
 */
export function homeQueryString(filters: HomeFilters, search: string, mockDate?: string): string {
  const { from, to } = rangeOf(filters.when);
  const date = presetOf(filters.when);
  const params = new URLSearchParams();
  if (date !== "today") params.set("date", date);
  if (filters.category !== "all") params.set("category", filters.category);
  if (search) params.set("search", search);
  if (from) params.set("from", from);
  if (to) params.set("to", to);
  if (mockDate) params.set("mockDate", mockDate);
  return params.toString();
}

/**
 * What the sections group by and what analytics report as `date_filter`. A
 * range is its own view: reported as "today", it polluted the Today funnel
 * (review F8).
 */
export type DateView = DateFilter | "range";

export function dateViewOf(when: DateSelection): DateView {
  return when.kind === "range" ? "range" : when.date;
}

/** The preset for places that hold only a preset. Under a range that is "today". */
export function presetOf(when: DateSelection): DateFilter {
  return when.kind === "range" ? "today" : when.date;
}

export function rangeOf(when: DateSelection): DateRange {
  return when.kind === "range" ? when.range : NO_RANGE;
}
