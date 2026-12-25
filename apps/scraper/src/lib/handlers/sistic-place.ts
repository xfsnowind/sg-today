/**
 * Where a SISTIC event takes place (#872). SISTIC also sells shows in Japan, Australia, New Zealand
 * and Malaysia, and the site lists the shows in Singapore alone.
 */
import type { ScraperEvent } from "@sg-today/types";
import { MONTH, parseEventDateExplicit, WEEKDAY } from "../dates/schedule-parser.js";
import { fromSGTWallClock } from "../dates/sgt-time.js";
import { readPureDates } from "../occurrences/occurrence-text-parser.js";
import { isForeignCity, namesForeignPlace } from "./foreign-places.js";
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
  where: "singapore" | "abroad" | "unclear";
  venue: string;
  dates: string;
  /** The first and the last day, or every day. None when they are not certain. */
  days: string[];
}

export interface SisticPlace {
  /** `both`: a tour. */
  is: "singapore" | "abroad" | "both";
  /** Of a tour, the stops in Singapore that have a day. */
  stops: Stop[];
  /** What cannot be placed, or has no day that can be read. The digest shows it to a person. */
  unclear: string[];
}

/**
 * Where an event is, by the first line of this table that fits. A place counts as Singapore or as
 * abroad only when SISTIC says so. The title says nothing: an act from Japan plays in Singapore too.
 *
 * | what SISTIC says | events of 2026-12-25 | where |
 * | --- | --- | --- |
 * | the hall has the country of Singapore, and a point there or "Singapore" in its name | 278 | Singapore |
 * | another country, an id `axs-…` or one of `TAGS_ABROAD` | 7: 4 in Japan, 1 in Johor Bahru, and 2 at "Various Venues" | abroad, or a tour when a line of the venue names Singapore |
 * | a line of the venue with a date and a city abroad | none | a tour when another line names Singapore, abroad when each is such a line, and else unclear |
 * | a city abroad in other words of the venue, or a point far away | none | unclear |
 * | anything else | 7 | Singapore |
 *
 * An unclear show is listed as SISTIC lists it. "Various Venues" has the country of Singapore, also
 * for a tour of Australia, so a country without a point on the map proves nothing.
 *
 * @param venue of the page. Without the page its name in the listing, the id and the tag decide.
 */
export function placeOf(
  { source_id, description }: ScraperEvent,
  tag: string | null | undefined,
  venue?: SisticDetailResponse["venue_name"],
): SisticPlace {
  const isElsewhere = !!venue?.country && String(venue.country) !== SINGAPORE;
  const [lat, lng] = [Number(venue?.latitude), Number(venue?.longitude)];
  const isPointHere = lat > 1.2 && lat < 1.475 && lng > 103.6 && lng < 104.1;
  if (!isElsewhere && (isPointHere || namesSingapore(venue?.name ?? description ?? ""))) {
    return { is: "singapore", stops: [], unclear: [] };
  }

  const isAbroad = isElsewhere || source_id.startsWith("axs-") || TAGS_ABROAD.includes(tag ?? "");
  const lines = textLines(venue?.description ?? "");
  const stops = lines.flatMap((line) => readStop(line, isAbroad));
  const isTour = isAbroad || stops.some(({ where }) => where === "abroad");
  if (isTour && stops.some(({ line }) => namesSingapore(line))) {
    const here = stops.filter(({ where, days }) => where === "singapore" && days.length > 0);
    const rest = stops.filter((stop) => stop.where !== "abroad" && !here.includes(stop));
    return { is: "both", stops: here, unclear: rest.map(({ line }) => line) };
  }
  if (isAbroad || (isTour && stops.every(({ where }) => where === "abroad"))) {
    return { is: "abroad", stops: [], unclear: [] };
  }
  const unclear = lines.some(namesForeignPlace) ? lines : [];
  // "Various Venues" is at 0, 0, and some venues have "-".
  if (lat) unclear.push(`the point ${lat}, ${lng} on the map`);
  return { is: "singapore", stops: [], unclear };
}

const namesSingapore = (text: string) => /\bsingapore\b/i.test(text);

/** A part of a line that is dates and times and no more. */
const DATES = new RegExp(String.raw`^(?:[\s\d.,:&]|${WEEKDAY}|${MONTH}|[ap]m)+$`, "i");

/**
 * The stop of a line, or none when it has no date and does not name Singapore. SISTIC writes
 * "Adelaide – Coopers Stadium, Hindmarsh, SA | Tue 17 Nov 2026" and "28 Feb 2027, 4pm - SOTA
 * Concert Hall".
 */
function readStop(line: string, isAbroad: boolean): Stop[] {
  const columns = line.split("|").map((column) => column.trim().split(/\s+[-–—]\s+/));
  const isDates = (part: string) => DATES.test(part);
  const dates = columns
    .map((parts) => parts.filter(isDates).join(" - "))
    .filter(Boolean)
    .join(", ");
  const isHere = namesSingapore(line);
  if (!dates && !isHere) return [];
  const names = columns.flat().filter((part) => !isDates(part) && !/^singapore$/i.test(part));
  const venue = names.join(", ");
  const isCityAbroad = venue.split(", ").some(isForeignCity);
  const elsewhere = isCityAbroad || isAbroad ? "abroad" : "unclear";
  const here = isCityAbroad ? "unclear" : "singapore";
  return [{ line, where: isHere ? here : elsewhere, venue, dates, days: daysOf(dates) }];
}

/** The days of a stop, or none when they are not certain. */
function daysOf(dates: string): string[] {
  const timed = /\d\s*[ap]m\b/i.test(dates) ? dates : `${dates}, 12am`;
  const shows = readPureDates(timed, () => NaN).sessions.map(({ date }) => date);
  if (shows.length > 0) return shows;
  const run = parseEventDateExplicit(dates);
  return run ? [run.firstDate, run.lastDate ?? run.firstDate] : [];
}

/**
 * What the lines "Singapore: …" say, without that word and without a fee in brackets. A line
 * "Singapore Citizens: S$20" is none of them.
 */
function linesOfSingapore(html: string | null | undefined): string | null {
  const lines = textLines(html ?? "").flatMap((line) => {
    const [, text] = /^singapore\s*[-–—:|]\s*(.+)/i.exec(line) ?? [];
    return text ? [text.replace(/\([^)]*\bfees?\b[^)]*\)/gi, "")] : [];
  });
  return lines.join("<br>") || null;
}

/**
 * Make `event` that of its stops in Singapore, as SISTIC would list them alone. No other word of the
 * page is used, because it can be about a stop abroad: the event has a price or notes only where a
 * line is for Singapore.
 *
 * @param stops at least one, as `placeOf` gives them.
 * @returns its page and its run.
 */
export function keepStopsInSingapore(
  event: ScraperEvent,
  detail: SisticDetailResponse,
  stops: Stop[],
): { detail: SisticDetailResponse; bounds: RunBounds } {
  const days = stops.flatMap((stop) => stop.days).sort();
  const [first, last] = [days[0], days.at(-1)!];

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
