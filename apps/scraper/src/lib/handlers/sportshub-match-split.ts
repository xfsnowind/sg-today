/**
 * One row per match for a Kallang multi-match series (owner decision 2026-11-06).
 *
 * WHY. The Mizuho Blue Challenge page is ONE detail page for FOUR matches on
 * three days, and prices each match in its own table COLUMN:
 *
 *              Singapore VS Paraguay   Japan VS Brazil   Singapore VS Brazil & Japan vs Paraguay
 *   VIP        S$188                   S$888             S$888
 *   CAT 4      S$28                    S$98              S$98
 *
 * Stored as one series row, it got `extractKallangPriceTable`'s min/max over
 * every cell — S$28–S$888 — a range no single match has, under a 13 Nov 20:00
 * start that is only true of the first match. A series-wide row cannot be
 * right per occurrence (`event_occurrences` carries dates and times, never
 * prices), so each match becomes its own row.
 *
 * AN ADD, NOT A CHANGE. `extractKallangPriceTable` and the series path are
 * untouched; this only claims pages whose price table has ≥2 VALUE columns that
 * each map to a dated match. Every Kallang single-event page measured so far
 * has a two-column `Category | Ticket Prices` table (or none), which this
 * declines by shape.
 *
 * MAPPING A COLUMN TO A DATE — evidence only, never position:
 *   1. a page line that STARTS with a date and names the column's matchup(s)
 *      — Mizuho's "Match Schedule" list: `13 November 2026: Singapore vs
 *      Paraguay`; or
 *   2. a date inside the column header itself (`Sat 6 Mar 2027`).
 * A header like `Early Bird` / `Regular` is a price tier of ONE event; it maps
 * to nothing and the page keeps the old series behaviour.
 *
 * When the mapped dates do not cover EXACTLY the Event Information panel's
 * dates, it declines and says so in the digest (`matchSplit`): splitting anyway
 * would either drop a panel day from the site or invent one.
 */
import { DateTime } from "luxon";
import { formatSgtIso, type ScraperEvent } from "@sg-today/types";
import { daysNamed, type KallangDatesPanel } from "./sportshub-dates-panel.js";
import { MONTH_MAP, MONTH_RE } from "../dates/date-utils.js";
import { SGT } from "../dates/sgt-time.js";
import { recordStructureWarning } from "../health/structure-warnings.js";

const SOURCE = "sportshub";

/** Same floor as `sportshub-price-table.ts` (the Pickleball S$10 youth ticket is real). */
const MIN_PLAUSIBLE_PRICE = 5;

export interface KallangPriceColumn {
  /** The column header, entity-decoded, `VS` → `vs`. */
  label: string;
  min: number;
  max: number;
}

export interface KallangDayTimes {
  /** `YYYY-MM-DD` (SGT calendar day). */
  date: string;
  /** Every `HH:MM` the Event Time panel lists for that day, in page order. */
  times: string[];
}

const DATE_RE = new RegExp(
  String.raw`\b(\d{1,2})(?:st|nd|rd|th)?\s+(${MONTH_RE})[a-z]*\.?(?:,?\s+(\d{4}))?\b`,
  "i",
);
/** A line that BEGINS with a date, optionally after a weekday. */
const LEADING_DATE_RE = new RegExp(
  String.raw`^(?:(?:mon|tue|wed|thu|fri|sat|sun)[a-z]*,?\s+)?` + DATE_RE.source.slice(2),
  "i",
);

function decodeEntities(s: string): string {
  return s
    .replace(/&nbsp;/gi, " ")
    .replace(/&#0?39;|&apos;/g, "'")
    .replace(/&quot;|&#34;/g, '"')
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&");
}

function cellText(raw: string): string {
  return decodeEntities(raw.replace(/<[^>]+>/g, " "))
    .replace(/\s+/g, " ")
    .trim();
}

/** Drop AEM's escaped-JSON attributes, as the sibling price/on-sale readers do. */
function stripDataAttributes(html: string): string {
  return html.replace(/\sdata-(?:props|cmp-data-layer)="[^"]*"/g, " ");
}

/**
 * `{d, monthName, year?}` → `YYYY-MM-DD`. A missing year is taken from a
 * panel date with the same month-day; with no such date it is unknowable and
 * the answer is null rather than a guess.
 */
function toIsoDay(
  day: string,
  month: string,
  year: string | undefined,
  panelDates: readonly string[],
): string | null {
  const m = MONTH_MAP[month.slice(0, 3).toLowerCase()] + 1;
  const d = parseInt(day, 10);
  if (!m || !d) return null;
  const mmdd = `${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
  if (year) {
    const dt = DateTime.fromObject({ year: parseInt(year, 10), month: m, day: d }, { zone: SGT });
    return dt.isValid ? dt.toFormat("yyyy-MM-dd") : null;
  }
  return panelDates.find((p) => p.slice(5) === mmdd) ?? null;
}

/** "8PM" / "6:15PM" / "7.30pm" / "19:30" → `HH:MM`, else null. A bare "8" is no time to trust. */
export function parseClock(value: string): string | null {
  const m = value.trim().match(/^(\d{1,2})(?:[.:](\d{2}))?\s*(AM|PM)?$/i);
  if (!m) return null;
  let hour = parseInt(m[1], 10);
  const minute = m[2] ? parseInt(m[2], 10) : 0;
  const mer = m[3]?.toUpperCase();
  if (!mer && !m[2]) return null;
  if (mer === "PM" && hour !== 12) hour += 12;
  if (mer === "AM" && hour === 12) hour = 0;
  if (hour > 23 || minute > 59) return null;
  return `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`;
}

/**
 * Read a price table that has one VALUE column per match/date.
 *
 * Returns null for the ordinary two-column `Category | Ticket Prices` table,
 * for a page with no table, and for any multi-column table where a column
 * carries no price at all (a "Remarks" column, a "TBA" show) — a column we
 * cannot price is not a row we can publish.
 */
export function extractKallangPriceColumns(html: string): KallangPriceColumn[] | null {
  if (!html) return null;
  const cleaned = stripDataAttributes(html);

  for (const table of cleaned.matchAll(/<table[^>]*>([\s\S]*?)<\/table>/gi)) {
    const rows = [...table[1].matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/gi)].map((r) => r[1]);
    const headerIdx = rows.findIndex((r) => /<th[\s>]/i.test(r));
    if (headerIdx < 0) continue;

    const headers = [...rows[headerIdx].matchAll(/<th[^>]*>([\s\S]*?)<\/th>/gi)].map((c) =>
      cellText(c[1]).replace(/\bvs\b\.?/gi, "vs"),
    );
    // First header is the category-label column; ≥2 value columns needed.
    if (headers.length < 3) continue;
    const labels = headers.slice(1);
    if (labels.some((l) => !l)) continue;

    const values: number[][] = labels.map(() => []);
    for (const row of rows.slice(headerIdx + 1)) {
      const cells = [...row.matchAll(/<td[^>]*>([\s\S]*?)<\/td>/gi)].map((c) => cellText(c[1]));
      if (cells.length !== headers.length) continue;
      cells.slice(1).forEach((cell, i) => {
        const p = cell.match(/S?\$\s*(\d+(?:,\d{3})*)/);
        if (!p) return;
        const n = Number(p[1].replace(/,/g, ""));
        if (Number.isFinite(n) && n >= MIN_PLAUSIBLE_PRICE) values[i].push(n);
      });
    }
    if (values.some((v) => v.length === 0)) continue;

    return labels.map((label, i) => ({
      label,
      min: Math.min(...values[i]),
      max: Math.max(...values[i]),
    }));
  }
  return null;
}

/** The markup of each "Event Time" or "Show Time" text card. */
function eventTimeCards(html: string): string[] {
  const panelRe = /tkg-text-card__title[^>]*>\s*<h4[^>]*>([\s\S]*?)<\/h4>([\s\S]*?)<\/section>/gi;
  return [...html.matchAll(panelRe)]
    .filter((panel) => /^(?:event|show)\s+time$/i.test(cellText(panel[1])))
    .map((panel) => panel[2]);
}

/**
 * Per-day kick-off times from the "Event Time" text card.
 *
 * A dated item opens a day; an UNDATED item that follows is another time on
 * that same day (Mizuho's 17 Nov double header: "17 November 2026 / 6PM",
 * then "9:10PM"). A single-time panel with no dates — the normal concert shape
 * — yields [], leaving `extractKallangTextCardTime` as the reader for it.
 */
export function extractKallangEventTimesByDate(html: string): KallangDayTimes[] {
  if (!html) return [];
  for (const card of eventTimeCards(html)) {
    const days: KallangDayTimes[] = [];
    const items = card.split(/class="tkg-text-card__item"/).slice(1);
    for (const item of items) {
      const dateText = item.match(/tkg-text-card__item-desc--top[^>]*>\s*<p[^>]*>([\s\S]*?)<\/p>/i);
      const timeText = item.match(/tkg-text-card__icon-title[^>]*>\s*<p[^>]*>([\s\S]*?)<\/p>/i);
      const time = timeText ? parseClock(cellText(timeText[1])) : null;

      if (dateText) {
        const d = cellText(dateText[1]).match(DATE_RE);
        const iso = d ? toIsoDay(d[1], d[2], d[3], []) : null;
        if (!iso) continue;
        days.push({ date: iso, times: time ? [time] : [] });
      } else if (time && days.length > 0) {
        days[days.length - 1].times.push(time);
      }
    }
    if (days.length > 0) return days;
  }
  return [];
}

/**
 * The clocks of each night of a run that its "Event Time" card names. Null when it names
 * no night (no card, or one clock and nothing else): every night has the event's own clock.
 *
 * A CARD IS READ COMPLETELY OR NOT AT ALL. One text that is not read ("Doors open", a day
 * outside the run) can change what the clock next to it means. Such a card gives an empty
 * map: the first night keeps the event's own clock and the other nights are bare dates.
 */
export function kallangRunClocks(
  html: string,
  runDays: readonly string[],
): Map<string, string[]> | null {
  const cards = eventTimeCards(html);
  // A day can stand in front of its clock: "9 & 10 Jan 2027 : 7:30PM" (Jay Chou).
  const texts = cards
    .flatMap((card) => card.split("</p>").map(cellText).filter(Boolean))
    .flatMap((text) => text.split(/\s*[:,]\s+(?=(?:[\d.:]+\s*(?:[ap]m)?|tb[ac])$)/i));
  if (texts.length === 0 || (texts.length === 1 && parseClock(texts[0]))) return null;
  return (cards.length === 1 && readRunCard(texts, runDays)) || new Map();
}

/**
 * The clocks by night of a card's texts, or null when one of them is not read. The clocks
 * of some nights follow the label that names them, in ascending order, and "TBC" is a
 * night without a clock yet.
 */
function readRunCard(
  texts: readonly string[],
  runDays: readonly string[],
): Map<string, string[]> | null {
  const byNight = new Map<string, string[]>();
  let clocks: string[] | null = null;
  for (const text of texts) {
    const clock = /^tb[ac]$/i.test(text) ? "00:00" : parseClock(text);
    if (clock) {
      if (!clocks || clocks.some((earlier) => earlier >= clock)) return null;
      clocks.push(clock);
      continue;
    }
    const nights = daysNamed(text, runDays);
    if (!nights || nights.some((night) => byNight.has(night))) return null;
    clocks = [];
    for (const night of nights) byNight.set(night, clocks);
  }
  return [...byNight.values()].every((own) => own.length > 0) ? byNight : null;
}

/** "Act One: 55 Minutes" */
const LENGTH = /^[^\d:]+:\s*\d+\s*(?:min(?:ute)?s?|hours?|hrs?)$/i;

/**
 * The clocks of each day that has a show, from an "Event Time" card with a line for the days
 * that have the same ones: "13, 14, 20 March 2027: 10:30AM, 2:30PM, 6:30PM" (#868).
 *
 * Null unless every line is read and the first and the last day of the run are named. Only then
 * a day of the run that the card does not name is one without a show.
 */
export function kallangShowsByDay(
  html: string,
  runDays: readonly string[],
): Map<string, string[]> | null {
  const cards = eventTimeCards(html);
  if (cards.length !== 1) return null;
  const lines = cards[0].split(/<\/p>|<br\s*\/?>/i).map(cellText);
  const byDay = new Map<string, string[]>();
  for (const line of lines) {
    if (!line || LENGTH.test(line)) continue;
    const [, label = "", times = ""] = /^([^:]+):(.+)$/.exec(line) ?? [];
    const days = daysNamed(label, runDays);
    const clocks = times.split(",").flatMap((time) => parseClock(time) ?? []);
    const isRead = clocks.length === times.split(",").length;
    const isInOrder = clocks.every((clock, i) => i === 0 || clocks[i - 1] < clock);
    if (!days || !isRead || !isInOrder || days.some((day) => byDay.has(day))) return null;
    for (const day of days) byDay.set(day, clocks);
  }
  if (!byDay.has(runDays[0]) || !byDay.has(runDays.at(-1)!)) return null;
  return new Map([...byDay].sort(([a], [b]) => a.localeCompare(b)));
}

/** Lower-case words only, padded so containment is whole-word. */
function norm(s: string): string {
  return ` ${s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim()} `;
}

/** "Singapore vs Brazil & Japan vs Paraguay" → ["singapore vs brazil", "japan vs paraguay"]. */
function matchupFragments(label: string): string[] {
  return label
    .split(/\s*(?:&|\||\/|,|\band\b)\s*/i)
    .map((f) => norm(f))
    .filter((f) => f.trim().split(" ").length >= 2);
}

/** Lines (`<li>`, `<p>`) that begin with a date: the page's own schedule. */
function datedLines(html: string, panelDates: readonly string[]): { date: string; text: string }[] {
  const out: { date: string; text: string }[] = [];
  for (const m of html.matchAll(/<(li|p)\b[^>]*>([\s\S]*?)<\/\1>/gi)) {
    const text = cellText(m[2]);
    const d = text.match(LEADING_DATE_RE);
    if (!d) continue;
    const iso = toIsoDay(d[1], d[2], d[3], panelDates);
    if (iso) out.push({ date: iso, text: norm(text) });
  }
  return out;
}

function mapColumnToDate(
  col: KallangPriceColumn,
  lines: { date: string; text: string }[],
  panelDates: readonly string[],
): string | null {
  // 1. The page's own schedule line naming every matchup in the header.
  const frags = matchupFragments(col.label);
  if (frags.length > 0) {
    const hits = new Set(
      lines.filter((l) => frags.every((f) => l.text.includes(f))).map((l) => l.date),
    );
    if (hits.size === 1) return [...hits][0];
  }
  // 2. A date in the header itself.
  const d = col.label.match(DATE_RE);
  return d ? toIsoDay(d[1], d[2], d[3], panelDates) : null;
}

function slugify(s: string): string {
  return s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

/**
 * Split a series event into one row per priced match, or return null to keep
 * the series row unchanged.
 *
 * Pure apart from the digest warning: `event` is not mutated, and the html is
 * the detail page the caller already fetched (zero new upstream requests).
 */
export function splitKallangSeries(
  event: ScraperEvent,
  html: string,
  panel: KallangDatesPanel | null,
): ScraperEvent[] | null {
  const columns = extractKallangPriceColumns(html);
  if (!columns) return null;

  const panelDates = panel?.dates ?? [];
  const lines = datedLines(stripDataAttributes(html), panelDates);
  const dates = columns.map((c) => mapColumnToDate(c, lines, panelDates));

  if (dates.some((d) => d === null)) {
    // Tier columns ("Early Bird | Regular") legitimately map to nothing. Only
    // a table with exactly one column per panel day looks per-date, so only
    // that shape is worth a digest line.
    if (panelDates.length > 1 && panelDates.length === columns.length) {
      recordStructureWarning({
        source: SOURCE,
        selector: "matchSplit",
        detail:
          `price table has one column per panel date but a column could not be mapped to a ` +
          `date — kept as ONE series row with a series-wide price`,
        sample: `${event.source_id}: ${columns.map((c) => c.label).join(" | ")}`,
      });
    }
    return null;
  }

  const mapped = dates as string[];
  if (panelDates.length > 0) {
    const a = [...new Set(mapped)].sort().join(",");
    const b = [...new Set(panelDates)].sort().join(",");
    if (a !== b) {
      recordStructureWarning({
        source: SOURCE,
        selector: "matchSplit",
        detail:
          `per-match price columns do not cover exactly the Event Information dates — kept as ` +
          `ONE series row with a series-wide price`,
        sample: `${event.source_id}: columns ${a} vs panel ${b}`,
      });
      return null;
    }
  }

  const timesByDate = new Map(extractKallangEventTimesByDate(html).map((d) => [d.date, d.times]));
  const dateCount = new Map<string, number>();
  for (const d of mapped) dateCount.set(d, (dateCount.get(d) ?? 0) + 1);

  return columns.map((col, i) => {
    const date = mapped[i];
    const times = timesByDate.get(date) ?? (panel?.startTime ? [panel.startTime] : []);
    // Two separately-ticketed matches on one day need more than the date.
    const sourceId =
      (dateCount.get(date) ?? 0) > 1
        ? `${event.source_id}-${date}-${slugify(col.label)}`
        : `${event.source_id}-${date}`;

    const row: ScraperEvent = {
      ...event,
      title: `${event.title}: ${col.label}`,
      source_id: sourceId,
      start_time: formatSgtIso(date, times[0] ?? null),
      // Never synthesise an end time — the page states kick-offs only.
      end_time: null,
      raw_date_text: DateTime.fromISO(date, { zone: SGT }).toFormat("d LLL yyyy"),
      price_min: col.min,
      price_max: col.max,
      currency: "SGD",
      is_free: false,
      is_recurring: false,
      recurrence_pattern: null,
    };
    delete row._pendingOccurrences;
    return row;
  });
}
