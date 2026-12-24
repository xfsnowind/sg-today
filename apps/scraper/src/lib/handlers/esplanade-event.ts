/**
 * Esplanade detail-page extraction helpers — URL filtering and date parsing.
 *
 * Esplanade's `/whats-on` listing is fully client-rendered (no events in the
 * server HTML), so we use a sitemap + per-event JSON-LD pipeline modelled on
 * NatGallery's. Detail-page Event JSON-LD carries dates as the US-format
 * string "6/25/2026 12:00:00 AM +08:00" rather than ISO/+08:00, hence the
 * dedicated parser below.
 *
 * Sitemap URLs are filtered to `/whats-on/<year>/<slug>` shape; festival/
 * series subpaths (`/whats-on/festivals-and-series/...`) are also accepted.
 *
 * Price extraction lives in `esplanade-price.ts` — separated because the
 * canonical Esplanade price signal is a multi-tier <th>Price</th> table,
 * not "Tickets from $X" prose.
 */

import type { OccurrenceInsert } from "@sg-today/types";
import { extractTimeFromISO } from "../occurrences/occurrence-generator.js";
import { isoEndOrReport, unrealIsoDay, ymdOrReport } from "../dates/date-utils.js";
import { sgtDate, sgtInstant, toUtcIso } from "../dates/sgt-time.js";

const URL_RE =
  /^https:\/\/www\.esplanade\.com\/whats-on\/(?:festivals-and-series\/[^/]+\/)?\d{4}\/[a-z0-9-]+\/?$/i;

export function isEsplanadeEventUrl(url: string): boolean {
  return URL_RE.test(url);
}

/**
 * Filter a sitemap URL list to detail-page event URLs whose year segment is
 * the current year or later — anything older is past content and would 404
 * occurrences if scraped.
 */
export function filterEsplanadeEventUrls(urls: string[], minYear: number): string[] {
  const yearRe = /\/whats-on\/(?:festivals-and-series\/[^/]+\/)?(\d{4})\/[a-z0-9-]+/i;
  return urls.filter((u) => {
    if (!isEsplanadeEventUrl(u)) return false;
    const m = yearRe.exec(u);
    if (!m) return false;
    const year = Number.parseInt(m[1], 10);
    return Number.isFinite(year) && year >= minYear;
  });
}

/**
 * Parse Esplanade's US-format date string with explicit timezone offset.
 *
 *   "6/25/2026 12:00:00 AM +08:00"  → "2026-06-25T00:00:00.000+08:00"
 *   "12/3/2026 7:30:00 PM +08:00"   → "2026-12-03T19:30:00.000+08:00"
 *
 * Null for a day the calendar does not have, "2/30/2027"; as an `end` it is the
 * last day of its month (#598). `source` and `event`, the event's title, are for
 * the digest line about it. Without a `source` there is none.
 */
export function parseEsplanadeDate(
  raw: string | null | undefined,
  { end = false, source, event }: { end?: boolean; source?: string; event?: string } = {},
): string | null {
  if (!raw) return null;
  const m = raw
    .trim()
    .match(
      /^(\d{1,2})\/(\d{1,2})\/(\d{4})\s+(\d{1,2}):(\d{2}):(\d{2})\s*(AM|PM)\s*([+-]\d{1,2}):?(\d{2})$/i,
    );
  if (!m) return null;

  const month = Number.parseInt(m[1], 10);
  const day = Number.parseInt(m[2], 10);
  const year = Number.parseInt(m[3], 10);
  let hour = Number.parseInt(m[4], 10);
  const minute = Number.parseInt(m[5], 10);
  const second = Number.parseInt(m[6], 10);
  const meridiem = m[7].toUpperCase();
  const tzHours = m[8];
  const tzMinutes = m[9];

  if (meridiem === "PM" && hour !== 12) hour += 12;
  if (meridiem === "AM" && hour === 12) hour = 0;

  if (
    !Number.isFinite(year) ||
    month < 1 ||
    month > 12 ||
    day < 1 ||
    day > 31 ||
    hour > 23 ||
    minute > 59 ||
    second > 59
  ) {
    return null;
  }

  const sign = tzHours.startsWith("-") ? "-" : "+";
  const absH = tzHours.replace(/[+-]/, "").padStart(2, "0");
  const iso =
    `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}` +
    `T${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}:` +
    `${String(second).padStart(2, "0")}.000${sign}${absH}:${tzMinutes}`;
  const unreal = unrealIsoDay(iso);
  if (!unreal) return iso;
  const sample = `${event}: ${raw}`;
  return end ? isoEndOrReport(iso, sample, source) : ymdOrReport(...unreal, sample, source);
}

// ---------------------------------------------------------------------------
// 2026-08-24 site rebuild — Next.js `__NEXT_DATA__` pipeline
// ---------------------------------------------------------------------------
//
// Esplanade was rebuilt on Sitecore + Next.js. Two things broke at once, and
// BOTH had to change for the source to produce anything:
//
//   1. Detail pages no longer carry an `@type: "Event"` JSON-LD node. The one
//      ld+json block is now a `@graph` of [Organization, WebPage] only, so
//      `extractEventJsonLd()` returns null for every URL — the scraper fetched
//      200 detail pages per run and parsed 0 events for 56 days.
//   2. Dates flipped from the US format `"6/25/2026 12:00:00 AM +08:00"` to a
//      plain ISO instant `"2026-06-06T09:00:00Z"`, which `parseEsplanadeDate`
//      (below) cannot parse by construction.
//
// The replacement source is the page's own `__NEXT_DATA__` hydration blob,
// which is strictly RICHER than the JSON-LD ever was: per-day sessions with
// clock times and venue (`DateScheduleByDays`), and tiered ticket prices
// (`TicketAndPricesTabsData`) that previously had to be scraped out of an HTML
// table.
//
// ADD-only: `parseEsplanadeDate` / `isEsplanadeEventUrl` /
// `filterEsplanadeEventUrls` are untouched and still exported — the URL filter
// still works against the live sitemap (verified: 854 URLs for 2026+), and the
// old date parser stays as the fallback for any page still serving the old
// shape. The new path simply wins ahead of it.

/** Two UTC instants. */
interface Show {
  start: string;
  end: string | null;
}

/** A session longer than this is an exhibition's opening hours, not a show. */
const MAX_SHOW_MS = 6 * 60 * 60 * 1000;

/**
 * Every show the page lists, in order. As one row a run of nights left /concerts
 * when its first one began (#503). Empty for an exhibition: it lists its days in
 * the same shape, all day or by opening hours, and stays one row.
 */
function showsOf(sessions: EsplanadeSession[]): Show[] {
  const shows: Show[] = [];
  for (const s of sessions) {
    const start = parseEsplanadeIsoInstant(s.startDateTime ?? s.startDate);
    const allDay = s.isAllDay || s.isAllDayWithTime || s.isAllDayNoTime;
    if (!start || !extractTimeFromISO(start) || allDay) return [];
    // UTC midnight is a blank end: the 00:30 countdown set "ends" at 08:00.
    const written = parseEsplanadeIsoInstant(s.endDateTime);
    const end = written?.endsWith("T00:00:00.000Z") ? null : written;
    if (end && Date.parse(end) - Date.parse(start) > MAX_SHOW_MS) return [];
    shows.push({ start, end });
  }
  return shows.sort((a, b) => a.start.localeCompare(b.start));
}

/** The SGT midnight an instant's day begins with. */
function startOfDay(iso: string): string {
  return toUtcIso(sgtInstant(iso).startOf("day"));
}

/** A day's single session as it appears in `DateScheduleByDays`. */
interface EsplanadeSession {
  startDateTime?: string;
  endDateTime?: string;
  startDate?: string;
  time?: string;
  venue?: string;
  /** The pages of August 2026. Since then the two below. */
  isAllDay?: boolean;
  isAllDayWithTime?: boolean;
  isAllDayNoTime?: boolean;
}

export interface EsplanadeNextDataEvent {
  title: string;
  description: string | null;
  startTime: string;
  endTime: string | null;
  priceMin: number | null;
  priceMax: number | null;
  venue: string | null;
  /** True when the CMS marks the run as finished — caller may skip these. */
  eventOver: boolean;
  /** Shows on two days or more. */
  isRun: boolean;
  /** One session per show, none for an exhibition (`showsOf`). */
  shows: OccurrenceInsert[];
}

/**
 * Parse an ISO-8601 instant as emitted by the rebuilt site.
 *
 * Deliberately strict: only a real instant is accepted, and the `0001-01-01`
 * sentinel is rejected. Heritage taught us that a CMS placeholder parsed as a
 * "valid" date is worse than no date — it silently publishes a year-1 event.
 */
export function parseEsplanadeIsoInstant(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(trimmed)) return null;
  const year = Number.parseInt(trimmed.slice(0, 4), 10);
  // Placeholder sentinels seen across NHB/Sitecore CMSes.
  if (year <= 1 || year >= 2099) return null;
  if (unrealIsoDay(trimmed)) return null; // `Date` reads "2027-02-30" as 2 March (#598).
  const ms = Date.parse(trimmed);
  if (!Number.isFinite(ms)) return null;
  return new Date(ms).toISOString();
}

/** Depth-first search for the componentProps node holding the event content. */
function findContentNode(componentProps: unknown): Record<string, unknown> | null {
  if (!componentProps || typeof componentProps !== "object") return null;
  // The componentProps key is a per-page random GUID, so match on SHAPE
  // (fields.content carrying DateAndTimeItems) rather than any fixed path.
  // A live page carries ~8 GUID nodes, most with empty `fields`, and object
  // key order is not a contract — so prefer the node that actually carries an
  // EventTitle rather than the first one that merely has the date key.
  let fallback: Record<string, unknown> | null = null;
  for (const value of Object.values(componentProps as Record<string, unknown>)) {
    if (!value || typeof value !== "object") continue;
    const fields = (value as Record<string, unknown>).fields;
    if (!fields || typeof fields !== "object") continue;
    const content = (fields as Record<string, unknown>).content;
    if (
      !content ||
      typeof content !== "object" ||
      !("DateAndTimeItems" in (content as Record<string, unknown>))
    ) {
      continue;
    }
    const node = content as Record<string, unknown>;
    if (typeof node.EventTitle === "string" && node.EventTitle.trim()) return node;
    fallback ??= node;
  }
  return fallback;
}

/** Collect every numeric `value` across all ticket-price tabs. */
function collectPrices(content: Record<string, unknown>): number[] {
  const tabs = content.TicketAndPricesTabsData;
  if (!tabs || typeof tabs !== "object") return [];
  const out: number[] = [];
  for (const rows of Object.values(tabs as Record<string, unknown>)) {
    if (!Array.isArray(rows)) continue;
    for (const row of rows) {
      const v = (row as Record<string, unknown> | null)?.value;
      if (typeof v === "number" && Number.isFinite(v) && v >= 0) out.push(v);
    }
  }
  return out;
}

/**
 * Extract an event from a rebuilt Esplanade detail page's `__NEXT_DATA__`.
 *
 * Returns null (never throws) when the blob is absent, unparseable, or carries
 * no event content node — the three cases are logged by the caller so a fetch
 * or shape regression is reportable rather than silently zero.
 */
export interface EsplanadeMiss {
  /** Which step of `extractEsplanadeNextData` found nothing, in operator language. */
  reason: string;
  /** The event title when the page got far enough to carry one. */
  title: string | null;
  /** The page marks the show withdrawn — a legitimate "no event", not a break. */
  cancelled: boolean;
  /** The page has a start, on a day the calendar does not have (#598). */
  unrealStart: boolean;
}

/** Esplanade's own prefix on a withdrawn show: "[CANCELLED] Beetlejuice The Musical". */
const WITHDRAWN_TITLE = /^\s*\[(?:cancell?ed|postponed)\]/i;

/**
 * Why `extractEsplanadeNextData` returned null for a page that loaded. Call it
 * only after that returned null: it re-walks the same steps and names the
 * first one that found nothing.
 *
 * The extractor declines silently by design (it must never throw mid-scrape),
 * and the scraper used to drop the miss without a word — on 2026-12-06 one of
 * 200 fetched pages simply vanished. A miss on a 200 page is a structure break
 * worth a digest line, EXCEPT a withdrawn show: a "[CANCELLED]" page keeps its
 * content node but has no sessions, and declining it is the pinned, deliberate
 * behaviour (see the Beetlejuice case in the tests).
 */
export function explainEsplanadeMiss(html: string): EsplanadeMiss {
  const none = (reason: string): EsplanadeMiss => ({
    reason,
    title: null,
    cancelled: false,
    unrealStart: false,
  });
  const m = /<script id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/i.exec(html ?? "");
  if (!m) return none("no __NEXT_DATA__ blob");
  let parsed: unknown;
  try {
    parsed = JSON.parse(m[1]);
  } catch {
    return none("__NEXT_DATA__ is not valid JSON");
  }
  const content = findContentNode(
    (parsed as Record<string, any>)?.props?.pageProps?.componentProps,
  );
  if (!content) return none("no fields.content node carrying DateAndTimeItems");
  const title = typeof content.EventTitle === "string" ? content.EventTitle.trim() : "";
  if (!title) return none("content node has no EventTitle");
  const unreal = [...sessionsOf(content).map(startOf), ...dayStartsOf(content)].find(isUnreal);
  return {
    reason: unreal ? `its start ${unreal} is not on the calendar` : "no session or day start date",
    title,
    cancelled: WITHDRAWN_TITLE.test(title),
    unrealStart: unreal !== undefined,
  };
}

/** Every session of every day. */
function sessionsOf(content: Record<string, unknown>): EsplanadeSession[] {
  const schedule = content.DateScheduleByDays;
  if (!schedule || typeof schedule !== "object") return [];
  return Object.values(schedule as Record<string, unknown>).flatMap((rows) =>
    Array.isArray(rows) ? (rows as EsplanadeSession[]) : [],
  );
}

const startOf = (s: EsplanadeSession) => s.startDateTime ?? s.startDate;

/** The starts of the day-level list, for a page whose sessions have none. */
function dayStartsOf(content: Record<string, unknown>): Array<string | undefined> {
  if (!Array.isArray(content.DateAndTimeItems)) return [];
  return (content.DateAndTimeItems as Array<Record<string, unknown>>).map(
    (d) => d.startDate as string | undefined,
  );
}

const isUnreal = (raw: string | undefined) => Boolean(raw && unrealIsoDay(raw.trim()));

/** The session with its end on the last day of that month, when it names a later one. */
function withRealEnd(s: EsplanadeSession): EsplanadeSession {
  if (!s.endDateTime || !isUnreal(s.endDateTime)) return s;
  const end = isoEndOrReport(s.endDateTime.trim(), "", undefined);
  const start = parseEsplanadeIsoInstant(startOf(s));
  // Unless it begins only later on that day.
  const isBefore = start !== null && Date.parse(end) < Date.parse(start);
  return { ...s, endDateTime: isBefore ? undefined : end };
}

export function extractEsplanadeNextData(html: string): EsplanadeNextDataEvent | null {
  if (!html) return null;
  const m = /<script id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/i.exec(html);
  if (!m) return null;

  let parsed: unknown;
  try {
    parsed = JSON.parse(m[1]);
  } catch {
    // Malformed blob — caller reports it; must not throw mid-scrape.
    return null;
  }

  const componentProps = (parsed as Record<string, any>)?.props?.pageProps?.componentProps;
  const content = findContentNode(componentProps);
  if (!content) return null;

  const title = typeof content.EventTitle === "string" ? content.EventTitle.trim() : "";
  if (!title) return null;

  // Flatten every session across every day, then take the outer bounds.
  // A session on a day the calendar does not have is left out here: `showsOf`
  // would take a run with one for an exhibition.
  const listed = sessionsOf(content);
  const sessions = listed.filter((s) => !isUnreal(startOf(s))).map(withRealEnd);

  const starts = sessions
    .map((s) => parseEsplanadeIsoInstant(startOf(s)))
    .filter((x): x is string => x !== null)
    .sort();
  const shows = showsOf(sessions);
  const isRun = new Set(shows.map((show) => sgtDate(show.start))).size > 1;
  const ends = (
    shows.length > 0
      ? shows.map((show) => show.end)
      : sessions.map((s) => parseEsplanadeIsoInstant(s.endDateTime))
  )
    .filter((x): x is string => x !== null)
    .sort();
  // The site gives a session without an end the clock of the row's end. So a run
  // with such a show ends on its last day without a clock: SGT midnight.
  const endTime =
    isRun && shows.some((show) => !show.end)
      ? startOfDay(shows[shows.length - 1].start)
      : (ends[ends.length - 1] ?? null);

  // Fall back to the day-level list when no session carries a clock time.
  let startTime = starts[0] ?? null;
  const readsDays = !startTime;
  if (!startTime) {
    const dayStarts = dayStartsOf(content)
      .map(parseEsplanadeIsoInstant)
      .filter((x): x is string => x !== null)
      .sort();
    startTime = dayStarts[0] ?? null;
  }
  if (!startTime) return null;

  // Named only now: a page without any start has its own line (`EsplanadeMiss`).
  for (const raw of [...listed.map(startOf), ...(readsDays ? dayStartsOf(content) : [])]) {
    const day = raw && unrealIsoDay(raw.trim());
    if (day) ymdOrReport(...day, `${title}: ${raw}`, "esplanade");
  }
  for (const { endDateTime } of listed.filter((s) => !isUnreal(startOf(s)))) {
    if (endDateTime) isoEndOrReport(endDateTime.trim(), `${title}: ${endDateTime}`, "esplanade");
  }

  const prices = collectPrices(content);
  const description =
    typeof content.Description === "string" && content.Description.trim()
      ? content.Description.trim()
      : null;
  const venue = sessions.find((s) => s.venue)?.venue ?? null;

  return {
    title,
    description,
    startTime,
    endTime,
    priceMin: prices.length > 0 ? Math.min(...prices) : null,
    priceMax: prices.length > 0 ? Math.max(...prices) : null,
    venue,
    eventOver: content.EventOver === true,
    isRun,
    shows: shows.map(({ start, end }) => ({
      date: sgtDate(start),
      start_time: extractTimeFromISO(start),
      end_time: extractTimeFromISO(end),
    })),
  };
}
