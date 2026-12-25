/**
 * Where a SISTIC event takes place (#872). SISTIC also sells shows in Japan, Australia, New Zealand
 * and Malaysia, and the site lists the shows in Singapore alone.
 */
import type { ScraperEvent } from "@sg-today/types";
import { MONTH, parseEventDateExplicit, WEEKDAY } from "../dates/schedule-parser.js";
import { fromSGTWallClock } from "../dates/sgt-time.js";
import { readPureDates } from "../occurrences/occurrence-text-parser.js";
import { namesForeignPlace } from "./foreign-places.js";
import { applyPageRun, boundsOf, type SisticDetailResponse, textLines } from "./sistic-detail.js";
import type { RunBounds } from "./sistic-listing.js";
import { amountsIn } from "./sistic-price.js";

/** SISTIC's id for the country of a venue. Japan is 2924, and Malaysia 16. */
const SINGAPORE = "15";
/** The tags of the shows abroad. On 2026-12-25 no other event had one. */
const TAGS_ABROAD = ["Japan", "AUS & NZ"];

/** One stop of a tour, from the line that the venue has for it. */
interface Stop {
  line: string;
  venue: string;
  dates: string;
}

/** `both`: a tour, with its stops in Singapore. There are none when their dates are not written. */
export type SisticPlace = { is: "singapore" | "abroad" } | { is: "both"; stops: Stop[] };

/**
 * Where an event is, by the first line of this table that fits. Only evidence takes an event off
 * the site, and the title is none: an act from Japan plays in Singapore too.
 *
 * | what SISTIC says | events of 2026-12-25 | where |
 * | --- | --- | --- |
 * | the venue has another country | 5: 4 in Japan, 1 in Johor Bahru with an id like any other | abroad |
 * | the venue has the country of Singapore, and a point on the map | 278, all points in Singapore | Singapore |
 * | the id begins with `axs-`, or the tag is one of `TAGS_ABROAD` | 2, both at "Various Venues" | abroad, or both when the venue names Singapore |
 * | the venue has a line for each stop, and one names a city abroad | none | abroad when all do, both when another names Singapore |
 * | anything else | 7 | Singapore |
 *
 * "Various Venues" has the country of Singapore, also for a tour of Australia. So a country without
 * a point on the map proves nothing.
 *
 * @param venue of the page. Without the page the id and the tag decide.
 */
export function placeOf(
  sourceId: string,
  tag: string | null | undefined,
  venue?: SisticDetailResponse["venue_name"],
): SisticPlace {
  if (venue?.country && venue.country !== SINGAPORE) return { is: "abroad" };
  if (venue?.country && Number(venue.latitude) > 0) return { is: "singapore" };

  const lines = textLines(venue?.description ?? "");
  const stops = lines.flatMap(readStop);
  if (sourceId.startsWith("axs-") || TAGS_ABROAD.includes(tag ?? "")) {
    if (!lines.some(namesSingapore)) return { is: "abroad" };
    return { is: "both", stops: stops.filter(({ line }) => namesSingapore(line)) };
  }
  const here = stops.filter(({ line }) => !namesForeignPlace(line));
  if (here.length === stops.length) return { is: "singapore" };
  if (here.length === 0) return { is: "abroad" };
  return here.some(({ line }) => namesSingapore(line))
    ? { is: "both", stops: here }
    : { is: "singapore" };
}

const namesSingapore = (text: string) => /\bsingapore\b/i.test(text);

/** A part of a line that is dates and times and no more. */
const DATES = new RegExp(String.raw`^(?:[\s\d.,:&]|${WEEKDAY}|${MONTH}|[ap]m)+$`, "i");

/**
 * The stop of a line, or none when it has no date. SISTIC writes "Adelaide – Coopers Stadium,
 * Hindmarsh, SA | Tue 17 Nov 2026" and "28 Feb 2027, 4pm - SOTA Concert Hall".
 */
function readStop(line: string): Stop[] {
  const columns = line.split("|").map((column) => column.trim().split(/\s+[-–—]\s+/));
  const isDates = (part: string) => DATES.test(part);
  const dates = columns.map((parts) => parts.filter(isDates).join(" - ")).filter(Boolean);
  if (dates.length === 0) return [];
  const names = columns.flat().filter((part) => !isDates(part) && !/^singapore$/i.test(part));
  return [{ line, venue: names.join(", "), dates: dates.join(", ") }];
}

/** The days of a stop, or none when they are not certain. */
function daysOf({ dates }: Stop): string[] {
  const timed = /\d\s*[ap]m\b/i.test(dates) ? dates : `${dates}, 12am`;
  const shows = readPureDates(timed, () => NaN).sessions.map(({ date }) => date);
  if (shows.length > 0) return shows;
  const run = parseEventDateExplicit(dates);
  return run ? [run.firstDate, run.lastDate ?? run.firstDate] : [];
}

/** The lines that begin with "Singapore", without that word: "Singapore: S$128, S$228". */
function linesOfSingapore(html: string | null | undefined): string | null {
  const lines = textLines(html ?? "").filter((line) => /^singapore\b/i.test(line));
  return lines.map((line) => line.replace(/^singapore\s*[-–—:|]?\s*/i, "")).join("<br>") || null;
}

/**
 * Make `event` that of its stops in Singapore, as SISTIC would list them alone. No other word of the
 * page is used, because it can be about a stop abroad: the event has a price or notes only where a
 * line is for Singapore.
 *
 * @returns its page and its run, or null when no day of a stop can be read.
 */
export function keepStopsInSingapore(
  event: ScraperEvent,
  detail: SisticDetailResponse,
  stops: Stop[],
): { detail: SisticDetailResponse; bounds: RunBounds } | null {
  const days = stops.flatMap(daysOf).sort();
  const [first, last] = [days[0], days.at(-1)];
  if (!first || !last) return null;

  const bounds = boundsOf(first, last);
  const written = (day: string, format: string) => fromSGTWallClock(day).toFormat(format);
  const dateText = `${written(first, "ccc, dd MMM")} - ${written(last, "ccc, dd MMM yyyy")}`;
  applyPageRun(event, { kind: "page", bounds, dateText });
  const venues = new Set(stops.map(({ venue }) => venue).filter(Boolean));
  event.description = [...venues].join("; ") || "Singapore";

  const ticket_pricing = linesOfSingapore(detail.ticket_pricing);
  const prices = amountsIn(ticket_pricing ?? "");
  event.price_min = prices.length > 0 ? Math.min(...prices) : null;
  event.price_max = prices.length > 0 ? Math.max(...prices) : null;
  event.is_free = false;

  return {
    bounds,
    detail: {
      ...detail,
      event_date: stops.map(({ dates }) => dates).join("<br>"),
      event_date_notes: linesOfSingapore(detail.event_date_notes),
      ticket_pricing,
    },
  };
}
