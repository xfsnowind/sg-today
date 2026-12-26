/**
 * When a show at the Kallang starts. `start_time` is written by these steps, each over the
 * one before:
 *
 *  1. The day of its card, at SGT midnight: a card has no hour (`cardToEvent`).
 *  2. The text of the card, when a date rule reads it (`extractDateTime`).
 *  3. The date on its page, when that is another day (`extractKallangDate`).
 *  4. The Dates panel of the page: the days, and the hour if it has one
 *     (`extractKallangDatesPanel`).
 *  5. A page with a price column per match becomes a row per match, each with its own day,
 *     and its hour if the page has one (`splitKallangSeries`). Step 6 does not run for them.
 *  6. The rest of the page, when no hour was found so far (`applyKallangTime` below).
 *  7. DeepSeek reads the text of the card, when there is still no hour (`applyDateAutoFix`).
 *  8. A run of days whose panel had no hour starts with its first show
 *     (`settleClocklessRun` below).
 */
import type { ScraperEvent } from "@sg-today/types";
import { fromISO, sgtDate, sgtDateParts } from "../dates/sgt-time.js";
import { extractTimeFromISO } from "../occurrences/occurrence-generator.js";
import type { OwnPart } from "./kallang-detail.js";
import { extractKallangJsonLdInstant, extractKallangTextCardTime } from "./sportshub.js";

/** A run of days whose Dates panel gives no hour. */
export interface ClocklessRun {
  /** Without the ones on which there is no show, when a card says so (`kallangShowsByDay`). */
  days: string[];
  /** The clocks of each night on the Event Time card (`kallangRunClocks`). */
  clocks: Map<string, string[]> | null;
}

interface Page {
  html: string;
  /** The page without its tags. Empty when its sentences are not trusted (`OwnPart`). */
  text: string;
  /** The run of days that the event is, if its panel has no hour. */
  run: ClocklessRun | null;
}

interface Hours {
  start_time: string;
  end_time?: string | null;
}

/**
 * One place where a page can state the hour. `null`: it is not there, ask the next one.
 * `"stop"`: it is not there, and no later place may be asked.
 */
type Strategy = (page: Page, event: ScraperEvent) => Hours | "stop" | null;

/** In the order they are asked. `log` begins the line of the run log, null for no line. */
const STRATEGIES: readonly { read: Strategy; log: string | null }[] = [
  { read: jsonLdInstant, log: "Enriched from JSON-LD" },
  { read: firstNightOfRun, log: null },
  { read: eventTimeCard, log: "Enriched from Event Time panel" },
  { read: noTextOnCardPages, log: null },
  { read: showTime, log: "Enriched" },
  { read: afterDoorsOpen, log: "Enriched" },
  { read: dailyHours, log: "Enriched" },
  { read: heldAt, log: "Enriched" },
];

/** Gives an event that has a day and no hour the hour that its page states. */
export function applyKallangTime(
  event: ScraperEvent,
  { html, prose }: OwnPart,
  run: ClocklessRun | null,
): void {
  const page = { html, text: prose.replace(/<[^>]+>/g, " "), run };
  for (const { read, log } of STRATEGIES) {
    const hours = read(page, event);
    if (hours === "stop") return;
    if (!hours) continue;
    event.start_time = hours.start_time;
    if (hours.end_time) event.end_time = hours.end_time;
    if (log) {
      console.log(`[sportshub] ${log} "${event.title?.slice(0, 40)}" → ${event.start_time}`);
    }
    return;
  }
}

/**
 * The structured data. When a page had both, this was right and its "Event time:" label,
 * which an editor types, was not (G.E.M., audit 2026-05-21: 20:00 here and on the tickets,
 * 19:30 in the label). The site has had none since it was rebuilt (2026-08-24).
 */
function jsonLdInstant({ html }: Page): Hours | null {
  const event = extractKallangJsonLdInstant(html);
  return event && { start_time: event.start, end_time: event.end };
}

/**
 * The first night of a run whose Event Time card names its nights. A card without a clock
 * for that night ends the search: `eventTimeCard` would take the clock of another one.
 */
function firstNightOfRun({ run }: Page): Hours | "stop" | null {
  if (!run?.clocks?.size) return null;
  const clock = run.clocks.get(run.days[0])?.[0];
  return clock ? { start_time: `${run.days[0]}T${clock}:00+08:00` } : "stop";
}

/** The "Event Time" card: the one place of today's pages, beside the panel, with the hour. */
function eventTimeCard({ html }: Page, event: ScraperEvent): Hours | null {
  const clock = extractKallangTextCardTime(html);
  return clock && { start_time: onDayOf(event.start_time, clock) };
}

/**
 * The strategies after this one read the text that follows a label. On the pages before the
 * rebuild, one sentence had the label and its hour. Today each fact is a card of its own,
 * so that text runs into the next card: with an empty "Event Time" card between "Doors Open
 * Time" 6PM and "Language" 8PM, `afterDoorsOpen` says 20:00. On such a page the answer of
 * `eventTimeCard` is final. An event without an hour goes to DeepSeek and shows up in the
 * digest. Nobody sees that an hour is wrong.
 */
function noTextOnCardPages({ html }: Page): "stop" | null {
  return /tkg-text-card__title/i.test(html) ? "stop" : null;
}

/** "Event Time: 8PM" or "Show Time: 7.30PM". */
function showTime({ text }: Page, event: ScraperEvent): Hours | null {
  const m = text.match(/(?:event|show)\s+time[:\s]+(\d{1,2}(?:[.:]\d{2})?)\s*(AM|PM)/i);
  if (!m) return null;
  const clock = clock24(m[1], m[1].match(/[.:](\d{2})/)?.[1], m[2]);
  return isOnClock(clock) ? { start_time: onDayOf(event.start_time, clock) } : null;
}

/**
 * "DOORS OPEN TIME: 6:30 PM. Show starts at 7:30 PM": the second hour is the show, and an
 * hour alone counts as the show too. Unlike in `showTime`, an hour that no clock has ends
 * the search.
 *
 * TODO: a page that lists several shows (the Xinyao concerts) gives each of them the hour
 * of the first. That needs the title of the event matched against the list on the page.
 */
function afterDoorsOpen({ text }: Page, event: ScraperEvent): Hours | "stop" | null {
  const section = text.match(/DOORS?\s+OPEN\s+TIME[\s\S]{0,200}/i);
  const times = section?.[0].match(/(\d{1,2}(?:[.:]\d{2})?)\s*(AM|PM)/gi);
  const m = (times?.[1] ?? times?.[0])?.match(/(\d{1,2})(?:[.:](\d{2}))?\s*(AM|PM)/i);
  if (!m) return null;
  const clock = clock24(m[1], m[2], m[3]);
  return isOnClock(clock) ? { start_time: onDayOf(event.start_time, clock) } : "stop";
}

/** "11:00AM - 10:00PM": opens on the first day, and closes on the last if there is an end. */
function dailyHours({ text }: Page, event: ScraperEvent): Hours | null {
  const m = text.match(
    /(\d{1,2}(?:[.:]\d{2})?)\s*(AM|PM)\s*[-–]\s*(\d{1,2}(?:[.:]\d{2})?)\s*(AM|PM)/i,
  );
  if (!m) return null;
  const opens = readClock(m[1], m[2]);
  const closes = readClock(m[3], m[4]);
  if (!isOnClock(opens) || !isOnClock(closes)) return null;
  return {
    start_time: onDayOf(event.start_time, opens),
    end_time: event.end_time && onDayOf(event.end_time, closes),
  };
}

/** "happening at the National Stadium at 7.30pm". */
function heldAt({ text }: Page, event: ScraperEvent): Hours | null {
  const m = text.match(
    /(?:held|scheduled|happening)\s+(?:at|on)\s+\w[^.]*?at\s+(\d{1,2}(?:[.:]\d{2})?)\s*(am|pm)/i,
  );
  if (!m) return null;
  const clock = readClock(m[1], m[2]);
  return isOnClock(clock) ? { start_time: onDayOf(event.start_time, clock) } : null;
}

interface Clock {
  hour: number;
  minute: number;
}

/** A 12-hour clock as a 24-hour one. An hour that no clock has, as in "45PM", stays one. */
function clock24(hour: string, minute: string | undefined, meridiem: string): Clock {
  const pm = meridiem.toUpperCase() === "PM";
  let h = parseInt(hour, 10);
  if (pm && h !== 12) h += 12;
  if (!pm && h === 12) h = 0;
  return { hour: h, minute: minute ? parseInt(minute, 10) : 0 };
}

/** "7.30", "7:30" or "8" with its "PM". */
function readClock(time: string, meridiem: string): Clock {
  const [hour, minute] = time.split(/[.:]/);
  return clock24(hour, minute, meridiem);
}

function isOnClock({ hour, minute }: Clock): boolean {
  return hour <= 23 && minute <= 59;
}

/** This clock on the day of `iso` in Singapore. */
function onDayOf(iso: string, { hour, minute }: Clock): string {
  const { yyyy, mm, dd } = sgtDateParts(fromISO(iso));
  const [hh, mi] = [hour, minute].map((n) => String(n).padStart(2, "0"));
  return `${yyyy}-${mm}-${dd}T${hh}:${mi}:00+08:00`;
}

/**
 * Ends a run that has no hour from its panel, once nothing can read one any more. Without
 * an end the site lists a run on its first day only. With an hour from another card or
 * DeepSeek, each day is a show of its own, as it is when the panel has the hour (#516).
 * Without one it is a single run that ends on its last day, at SGT midnight, how a bare
 * date is stored (#499).
 */
export function settleClocklessRun(event: ScraperEvent, { days, clocks }: ClocklessRun): void {
  const lastDay = days[days.length - 1];
  const end = event.end_time;
  // DeepSeek ends a run on its last day at midnight. That is a bare date, not an hour.
  const noEndHour = !end || (extractTimeFromISO(end) === null && sgtDate(end) === lastDay);
  if (!noEndHour || sgtDate(event.start_time) !== days[0]) return;

  const own = extractTimeFromISO(event.start_time) ?? "00:00";
  // A card that contradicts the event's own clock is not trusted for the other nights.
  if (clocks?.get(days[0])?.includes(own) === false) clocks.clear();
  const shows = days.flatMap((date, i) =>
    (clocks?.get(date) ?? [clocks && i > 0 ? "00:00" : own]).map((start_time) => ({
      date,
      start_time,
    })),
  );
  event.start_time = `${days[0]}T${shows[0].start_time}:00+08:00`;
  if (shows.every((show) => show.start_time === "00:00")) {
    event.end_time = `${lastDay}T00:00:00+08:00`;
  } else {
    event.end_time = null;
    event.is_recurring = true;
    event._pendingOccurrences = shows;
  }
}
