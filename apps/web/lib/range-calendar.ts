import type { IsoDay } from "@sg-today/types";
import type { DateRange } from "./date-range";

// The rules of the date range picker, without its state and markup. Days are
// `YYYY-MM-DD` and months `YYYY-MM`, so both compare as strings.

/** UTC midnight of a day. Format it in UTC or SGT: west of UTC it is the day before. */
export function dayToDate(day: IsoDay): Date {
  const [y, m, d] = day.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d));
}

export function addDaysIso(day: IsoDay, n: number): IsoDay {
  const date = dayToDate(day);
  date.setUTCDate(date.getUTCDate() + n);
  return date.toISOString().slice(0, 10) as IsoDay;
}

export function nightCount(from: IsoDay, to: IsoDay): number {
  return (dayToDate(to).getTime() - dayToDate(from).getTime()) / 86_400_000;
}

export function monthOf(day: IsoDay): string {
  return day.slice(0, 7);
}

export function firstOfMonth(month: string): Date {
  return new Date(`${month}-01T00:00:00Z`);
}

export function addMonths(month: string, n: number): string {
  const [y, m] = month.split("-").map(Number);
  const total = y * 12 + (m - 1) + n;
  return `${Math.floor(total / 12)}-${String((total % 12) + 1).padStart(2, "0")}`;
}

/**
 * The days of a month in whole weeks, null outside the month. Weeks start on
 * Monday, like the site's "This Week".
 */
export function buildMonthGrid(month: string): (IsoDay | null)[] {
  const first = firstOfMonth(month);
  const daysInMonth = new Date(
    Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0),
  ).getUTCDate();
  const lead = (first.getUTCDay() + 6) % 7;
  const cells: (IsoDay | null)[] = Array(lead).fill(null);
  for (let d = 1; d <= daysInMonth; d++)
    cells.push(`${month}-${String(d).padStart(2, "0")}` as IsoDay);
  while (cells.length % 7 !== 0) cells.push(null);
  return cells;
}

export interface Preset {
  /** What analytics reports as `preset`. */
  key: string;
  labelKey: string;
  range: DateRange;
}

export function rangePresets(today: IsoDay): Preset[] {
  // On a Sunday this is the Saturday after it, not the weekend that is ending.
  const saturday = addDaysIso(today, 6 - dayToDate(today).getUTCDay());
  return [
    { key: "today", labelKey: "today", range: { from: today, to: today } },
    {
      key: "weekend",
      labelKey: "thisWeekend",
      range: { from: saturday, to: addDaysIso(saturday, 1) },
    },
    { key: "next7", labelKey: "next7days", range: { from: today, to: addDaysIso(today, 7) } },
    { key: "next30", labelKey: "next30days", range: { from: today, to: addDaysIso(today, 30) } },
  ];
}

/** The days a visitor can pick, both ends included. No `max`: any day ahead. */
export interface RangeBounds {
  min: IsoDay;
  max?: IsoDay;
}

export function rangeBounds(
  today: IsoDay,
  { disablePast, maxAheadDays }: { disablePast: boolean; maxAheadDays?: number },
): RangeBounds {
  return {
    min: disablePast ? today : addDaysIso(today, -30),
    max: maxAheadDays == null ? undefined : addDaysIso(today, maxAheadDays),
  };
}

// One rule for the day cells and the draft (review F15: the draft's own copy
// had let a range pass that starts before any day the calendar offers).
function isSelectable(day: IsoDay, { min, max }: RangeBounds): boolean {
  return day >= min && (!max || day <= max);
}

/** The draft after a tap: the first tap starts a range, the second ends it. */
export function nextDraft({ from, to }: DateRange, tapped: IsoDay): DateRange {
  // An until-only range (a shared `?to=` link) keeps its end if the tapped
  // start fits before it (review F13).
  if (!from && to && tapped <= to) return { from: tapped, to };
  if (from && !to && tapped >= from) return { from, to: tapped };
  return { from: tapped, to: null };
}

export type DraftStatus = "ok" | "inverted" | "outOfBounds";

export function draftStatus({ from, to }: DateRange, bounds: RangeBounds): DraftStatus {
  if (from && to && from > to) return "inverted";
  const selectable = (day: IsoDay | null) => !day || isSelectable(day, bounds);
  return selectable(from) && selectable(to) ? "ok" : "outOfBounds";
}

export type DraftPreview =
  | { kind: "pick" }
  | { kind: "from"; from: IsoDay }
  | { kind: "until"; to: IsoDay }
  | { kind: "sameDay"; day: IsoDay }
  | { kind: "span"; from: IsoDay; to: IsoDay; nights: number };

export function draftPreview({ from, to }: DateRange): DraftPreview {
  if (from && to) {
    if (from === to) return { kind: "sameDay", day: from };
    return { kind: "span", from, to, nights: nightCount(from, to) };
  }
  if (from) return { kind: "from", from };
  if (to) return { kind: "until", to };
  return { kind: "pick" };
}

export interface DayCell {
  /** The first or the last day of the draft. */
  endpoint: boolean;
  /** On the shaded band between the two ends. */
  inBand: boolean;
  bandStart: boolean;
  bandEnd: boolean;
  disabled: boolean;
  today: boolean;
}

export function dayCell(
  day: IsoDay,
  draft: DateRange,
  hovered: IsoDay | null,
  bounds: RangeBounds,
  today: IsoDay,
): DayCell {
  const { from, to } = draft;
  // Before the second tap the band previews the range up to the hovered day.
  const end = to ?? (from && hovered && hovered > from ? hovered : null);
  const inBand = !!from && !!end && from !== end && day >= from && day <= end;
  return {
    endpoint: day === from || day === to,
    inBand,
    bandStart: inBand && day === from,
    bandEnd: inBand && day === end,
    disabled: !isSelectable(day, bounds),
    today: day === today,
  };
}
