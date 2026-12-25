/**
 * What Eventbrite's API says about an event, read without a request: which search
 * results are in Singapore, the row of a result, the price in its ticket classes,
 * and what a description adds to its times.
 */
import { isSGTMidnight, type OccurrenceInsert, type ScraperEvent } from "@sg-today/types";
import { ymdIfReal } from "../dates/date-utils.js";
import { sgtDate } from "../dates/sgt-time.js";
import { lastSessionDate, sessionEndIso } from "../occurrences/occurrence-generator.js";
import type { PriceOrFree } from "./_price-base.js";

export function toISOTimestamp(date: string, time: string, timezone?: string): string {
  const tz = timezone && timezone !== "" ? timezone : "Asia/Singapore";
  if (tz === "Asia/Singapore") {
    return new Date(`${date}T${time}:00+08:00`).toISOString();
  }
  const utcGuess = new Date(`${date}T${time}:00Z`);
  const fmt = new Intl.DateTimeFormat("en-US", {
    timeZone: tz,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  });
  const parts = fmt.formatToParts(utcGuess);
  const get = (t: string): string => parts.find((p) => p.type === t)?.value ?? "00";
  const tzAsIfUtc = Date.UTC(
    Number(get("year")),
    Number(get("month")) - 1,
    Number(get("day")),
    Number(get("hour")) % 24,
    Number(get("minute")),
    Number(get("second")),
  );
  const offsetMs = tzAsIfUtc - utcGuess.getTime();
  return new Date(utcGuess.getTime() - offsetMs).toISOString();
}

type SearchLocationFields = {
  timezone?: string;
  is_online_event?: boolean;
  locations?: { type?: string; name?: string }[];
  primary_venue?: { address?: { country?: string | null } | null } | null;
};

/**
 * A /destination/search/ result, by the fields we read. The API leaves any of them
 * out, `id` too: such a result is written under the source id "undefined".
 */
export interface EventbriteResult extends SearchLocationFields {
  id?: string | number;
  name?: string;
  summary?: string | null;
  start_date?: string;
  start_time?: string;
  end_date?: string;
  end_time?: string;
  is_free?: boolean;
  ticket_availability?: { is_sold_out?: boolean } | null;
  image?: { url?: string | null } | null;
  image_id?: string | number | null;
}

/**
 * Whether a /destination/search/ result takes place in Singapore.
 *
 * `q: "Singapore"` is a keyword match, not a location filter, and the result
 * set depends on the caller's egress: from the CI runner a third of each run
 * was overseas — SimpliAxis SAFe trainings in America/Toronto rendered as
 * 9pm–2am SGT rows, plus physical events in Illinois and Johor Bahru.
 *
 * Signals, strongest first (validated on a 4,966-event sweep, 2026-10-02):
 * 1. `locations` country — present on physical events, empty on online ones.
 * 2. `primary_venue.address.country` — covers the physical events whose
 *    `locations` is empty (a Pulau Hantu tour filed under Asia/Jakarta).
 * 3. `timezone` — the only signal an online event carries. A missing timezone
 *    means Singapore, the same default `toISOTimestamp` applies.
 */
export function isSingaporeEvent(eb: SearchLocationFields): boolean {
  const country = eb.locations?.find((l) => l.type === "country")?.name;
  if (country) return country === "Singapore";
  const venueCountry = eb.primary_venue?.address?.country;
  if (venueCountry) return venueCountry === "SG";
  return !eb.timezone || eb.timezone === "Asia/Singapore";
}

/**
 * The same decision for a /v3/events/{id}/?expand=venue response, which has no
 * `locations` — used to retire rows ingested before the search filter existed.
 */
export function isSingaporeEventDetail(detail: {
  online_event?: boolean;
  start?: { timezone?: string };
  venue?: { address?: { country?: string | null } | null } | null;
}): boolean {
  return isSingaporeEvent({
    timezone: detail.start?.timezone,
    is_online_event: detail.online_event,
    primary_venue: detail.venue,
  });
}

export function hasLocationSignal(eb: SearchLocationFields): boolean {
  return (eb.locations?.length ?? 0) > 0 || !!eb.primary_venue?.address?.country;
}

export function isLocatedInSingapore(eb: SearchLocationFields): boolean {
  return (
    !!eb.locations?.some((l) => l.type === "country" && l.name === "Singapore") ||
    eb.primary_venue?.address?.country === "SG"
  );
}

const MONTH_NAMES: Record<string, string> = {
  jan: "01",
  feb: "02",
  mar: "03",
  apr: "04",
  may: "05",
  jun: "06",
  jul: "07",
  aug: "08",
  sep: "09",
  oct: "10",
  nov: "11",
  dec: "12",
  january: "01",
  february: "02",
  march: "03",
  april: "04",
  june: "06",
  july: "07",
  august: "08",
  september: "09",
  october: "10",
  november: "11",
  december: "12",
};

/** The last day of a range in the title ("22-25 June 2026"); null when there is none, or no such day. */
function titleRangeEndDate(title: string): string | null {
  const titleRange = title.match(/(\d{1,2})\s*[-–]\s*(\d{1,2})\s+([A-Za-z]+)\s+(\d{4})/);
  if (!titleRange) return null;
  const mm = MONTH_NAMES[titleRange[3].toLowerCase()];
  return mm ? ymdIfReal(Number(titleRange[4]), Number(mm) - 1, Number(titleRange[2])) : null;
}

export function eventbriteToEvent(eb: EventbriteResult): ScraperEvent {
  const startTime = toISOTimestamp(eb.start_date ?? "", eb.start_time ?? "00:00", eb.timezone);
  let endTime = eb.end_date
    ? toISOTimestamp(eb.end_date, eb.end_time ?? "00:00", eb.timezone)
    : null;

  // Fix: when API collapses end_date to start_date for multi-day events,
  // try extracting the actual end date from the title (e.g., "22-25 June 2026")
  if (eb.end_date && eb.end_date === eb.start_date) {
    const endDateStr = titleRangeEndDate(eb.name ?? "");
    // A range before the start names something else, such as last year's cohort
    // (#582), and so does a day the month does not have: "Ages 25-35 June 2026" (#611).
    if (endDateStr && endDateStr >= eb.start_date) {
      endTime = toISOTimestamp(endDateStr, eb.end_time ?? "23:59", eb.timezone);
    }
  }

  // Don't try to read price from search API's ticket_availability —
  // those numbers are fee-inclusive (cost + EB service fee). Leave
  // price null and rely on the per-event ticket_classes fetch
  // for accurate, user-visible cost-only prices. is_free from search is
  // still trustworthy, and so is is_sold_out until the tickets are read.
  return {
    title: eb.name ?? "Untitled",
    description: eb.summary?.slice(0, 500) ?? null,
    start_time: startTime,
    end_time: endTime,
    price_min: null,
    price_max: null,
    is_free: eb.is_free ?? false,
    is_sold_out: eb.ticket_availability?.is_sold_out ?? false,
    // A real upstream answer when present — the web badges "Sold out"
    // only on is_sold_out_known. The search often omits
    // ticket_availability, and the `?? false` above is then a guess:
    // the tickets of the event answer it (`soldOutFromTicketClasses`).
    is_sold_out_known: typeof eb.ticket_availability?.is_sold_out === "boolean",
    ticket_url: `https://www.eventbrite.sg/e/${eb.id}`,
    image_url: eb.image?.url ?? null,
    source: "eventbrite",
    source_id: String(eb.id),
    source_url: `https://www.eventbrite.sg/e/${eb.id}`,
    raw_date_text: `${eb.start_date ?? ""} ${eb.start_time ?? ""}`.trim() || null,
  };
}

/** The words for `on_sale_status`. UNAVAILABLE is a ticket whose sale is over. */
const SALE_STATUSES = ["AVAILABLE", "SOLD_OUT", "NOT_YET_ON_SALE", "UNAVAILABLE"];

export interface TicketClass {
  name?: string;
  /** "admission", "add_on" or "donation". */
  category?: string;
  donation?: boolean;
  hidden?: boolean;
  /** True for a ticket that costs nothing, which then has no `cost`. */
  free?: boolean;
  cost?: { value?: number; currency?: string };
  /** One of `SALE_STATUSES`. */
  on_sale_status?: string;
}

interface TicketClassesAnswer {
  is_free?: boolean;
  ticket_classes?: TicketClass[];
}

const isOnSale = (ticket: TicketClass): boolean => ticket.on_sale_status === "AVAILABLE";

/** Not a donation ("Buy me coffee!") and not hidden (admin-only / private). */
const isOffered = (ticket: TicketClass): boolean => !ticket.donation && !ticket.hidden;

/** Lets a visitor in, which a parking coupon, a meal or a "Meet and Greet" does not. */
const isAdmission = (ticket: TicketClass): boolean =>
  isOffered(ticket) && ticket.category !== "add_on";

/**
 * The names of tickets that cost nothing and are not for everybody (#869). Each word is from a
 * ticket on sale on 2026-12-25: "register your interest" and "waitlist" (a request for payment
 * follows), "Company Sponsored", "Apply for training grant", "H&W Subsidy (Age 60+)",
 * "Volunteers", "LES Singapore Member", "TVC Individual Students", "Kids (4+) free entry".
 * Other words for a few people still pass, such as "Wealth Manager Attendee".
 */
const FOR_A_FEW =
  /\b(?:interest|waitlist|company sponsored|training grant|subsidy|volunteer|member|student|kids)/i;

/** A ticket for people who want to come: what it will cost is said later (#895). */
const REGISTERS_INTEREST = /\b(?:interest only|(?:register|registration of) (?:your )?interest)\b/i;

/**
 * The ticket says that it costs nothing, and anybody can take it. One that only lacks a cost
 * says nothing.
 */
const isFreeTicket = (ticket: TicketClass): boolean =>
  (ticket.free === true || ticket.cost?.value === 0) && !FOR_A_FEW.test(ticket.name ?? "");

/**
 * The paid tickets that make the price: the ones on sale now, because nobody
 * can pay the price of an early bird that is gone (#865), and every paid one
 * when none is on sale. A free event has only donation and zero-cost tickets,
 * so this is empty. Add-ons count only where entry has no price.
 */
export function pricedTickets(classes: TicketClass[]): TicketClass[] {
  const paid = classes.filter((tc) => isOffered(tc) && (tc.cost?.value ?? 0) > 0);
  const admission = paid.filter(isAdmission);
  const tickets = admission.length > 0 ? admission : paid;
  const onSale = tickets.filter(isOnSale);
  return onSale.length > 0 ? onSale : tickets;
}

/**
 * Whether the event is sold out, from its tickets (#865): no when one is on
 * sale, yes when every one is sold out. Null when they do not say: the sale has
 * not begun or is over, or there is no ticket to get in with.
 */
export function soldOutFromTicketClasses(data: TicketClassesAnswer): boolean | null {
  const admission = (data.ticket_classes ?? []).filter(isAdmission);
  if (admission.some(isOnSale)) return false;
  const allGone = admission.every((tc) => tc.on_sale_status === "SOLD_OUT");
  return admission.length > 0 && allGone ? true : null;
}

/**
 * The range from the cheapest to the dearest of `pricedTickets`. It starts at 0
 * when any visitor can still choose between a free ticket and a paid one: the site
 * then says "Free – S$19" (#869, the owner's decision). Such an event is not free.
 *
 * Null when no ticket has a price, unless the API calls the event free. It does so too when every
 * ticket only registers an interest, and then the price is not known.
 */
export function priceFromTicketClasses(data: TicketClassesAnswer): PriceOrFree | null {
  const apiIsFree = data.is_free === true;
  const classes = data.ticket_classes ?? [];
  const paid = pricedTickets(classes);

  if (paid.length === 0) {
    const admission = classes.filter(isAdmission);
    const onlyInterest =
      admission.length > 0 && admission.every((tc) => REGISTERS_INTEREST.test(tc.name ?? ""));
    return apiIsFree && !onlyInterest ? { min: 0, max: 0, currency: "SGD", isFree: true } : null;
  }

  const hasFreeEntry =
    paid.some(isOnSale) &&
    classes.some((tc) => isAdmission(tc) && isFreeTicket(tc) && isOnSale(tc));
  const cents = paid.map((tc) => tc.cost!.value as number);
  const min = hasFreeEntry ? 0 : Math.min(...cents) / 100;
  const max = Math.max(...cents) / 100;
  const currency = paid[0].cost?.currency ?? "SGD";

  return { min, max, currency, isFree: false };
}

export interface TicketReading {
  price: PriceOrFree | null;
  soldOut: boolean | null;
  /** Whether a ticket says if it is on sale, in a word we know. No answer without one can tell. */
  hasSaleStatus: boolean;
}

/** What the answer says of the tickets; null when it lists none and does not call the event free. */
export function readTicketClasses(data: TicketClassesAnswer): TicketReading | null {
  const classes = data.ticket_classes ?? [];
  if (classes.length === 0 && data.is_free !== true) return null;
  return {
    price: priceFromTicketClasses(data),
    soldOut: soldOutFromTicketClasses(data),
    hasSaleStatus: classes.some((tc) => SALE_STATUSES.includes(tc.on_sale_status ?? "")),
  };
}

export function isMidnightUTC(iso: string): boolean {
  return iso.endsWith("T00:00:00.000Z");
}

const RECURRING_PATTERN = /every|weekly|tuesday|wednesday|thursday|friday|saturday|sunday|monthly/i;
const MONTH_IN_TITLE = /\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)\s+\d{4}\b/i;

interface DescriptionCandidate {
  eb: EventbriteResult;
  event: ScraperEvent;
  reason: "midnight" | "multi-day";
}

/**
 * The events whose description is worth a request, in the order they start, as a run may not reach
 * the last ones. Two types need richer date/time context:
 *   1. Midnight start time — API provided no specific time; description may have it
 *   2. Multi-day span (>2 days) with recurring title keywords — description has
 *      the actual weekly/daily schedule (e.g. "every Tuesday and Friday, 12:30–1pm")
 */
export function selectDescriptionCandidates(
  listings: { eb: EventbriteResult; insert: ScraperEvent }[],
): DescriptionCandidate[] {
  const candidates = listings.flatMap(({ eb, insert }): DescriptionCandidate[] => {
    const midnight = isMidnightUTC(insert.start_time);
    const daysDiff = insert.end_time
      ? (new Date(insert.end_time).getTime() - new Date(insert.start_time).getTime()) /
        (86400 * 1000)
      : 0;
    const isMultiDayRecurring =
      daysDiff > 2 &&
      (RECURRING_PATTERN.test(insert.title) ||
        MONTH_IN_TITLE.test(insert.title) ||
        RECURRING_PATTERN.test(insert.description ?? ""));
    if (!midnight && !isMultiDayRecurring) return [];
    return [{ eb, event: insert, reason: midnight ? "midnight" : "multi-day" }];
  });
  return candidates.sort((a, b) => a.event.start_time.localeCompare(b.event.start_time));
}

/** `time` in UTC, or null when it is none ("26:00"). */
export function toUtc(time: string | null): string | null {
  return time && !Number.isNaN(Date.parse(time)) ? new Date(time).toISOString() : null;
}

/**
 * Give `event` the start its description names, and the end when it names one.
 *
 * The API lists an event with no clock at 08:00 of its first and its last day.
 * When the start read is on the last day, that 08:00 is no end, so it goes
 * (#551). `end` can be such an 08:00 too: answers cached before #551 carry it.
 */
export function applyDescribedTimes(event: ScraperEvent, start: string, end: string | null): void {
  const listedStart = event.start_time;
  const newStart = new Date(start).toISOString();
  const readEnd = toUtc(end);
  const isPlaceholder = (time: string) =>
    time <= newStart &&
    (time === listedStart || (isMidnightUTC(time) && sgtDate(time) === sgtDate(newStart)));
  event.start_time = newStart;
  event.end_time = [readEnd, event.end_time].find((time) => time && !isPlaceholder(time)) ?? null;
}

export type ListedRun = Pick<ScraperEvent, "start_time" | "end_time">;

/**
 * Whether a session that starts at `start` is after the listing's run (#581). The
 * run's last day is the one its last session starts on: when it ends at 2am on
 * Saturday, its last 10pm session is Friday's.
 *
 * 00:00 can also stand for "no time": then the end is before the start, or both
 * are 00:00, and the last day is the one the listing names.
 */
export function startsAfterRun(run: ListedRun, start: string): boolean {
  const { start_time: first, end_time: last } = run;
  if (!last || last < first) return false;
  const startIso = new Date(start).toISOString();
  const listedWithoutTimes = isSGTMidnight(first) && isSGTMidnight(last);
  const lastDay = listedWithoutTimes ? sgtDate(last) : lastSessionDate(startIso, last);
  return sgtDate(startIso) > lastDay;
}

/**
 * The daily purge deletes a row by its end, so a row must not end before its last
 * session (#612). Sessions after `listed`, the run that the API gives, do not count.
 */
export function endWithLastSession(event: ScraperEvent, listed: ListedRun): void {
  if (!event.end_time) return;
  const last = (event._pendingOccurrences ?? [])
    .filter(
      ({ date, start_time }) =>
        !startsAfterRun(listed, `${date}T${start_time ?? "00:00"}:00+08:00`),
    )
    .reduce<OccurrenceInsert | null>((a, b) => (a && a.date > b.date ? a : b), null);
  if (!last || last.date <= lastSessionDate(event.start_time, event.end_time)) return;
  event.end_time =
    last.start_time && last.end_time
      ? sessionEndIso(last.date, last.start_time, last.end_time)
      : null;
}

const EXCERPT = " | desc: ";

/** What the listing says of the times of `eb`: "2026-08-01 08:00 | to 2026-08-15 12:00". */
export function listedTimes(eb: EventbriteResult): string {
  const { start_date = "", start_time = "", end_date = "", end_time = "" } = eb;
  return `${start_date} ${start_time} | to ${end_date} ${end_time}`;
}

/** Give `event` the text to store with times from its description, which `isDescribed` reads. */
export function appendDescriptionExcerpt(
  event: ScraperEvent,
  eb: EventbriteResult,
  description: string,
): void {
  const excerpt = description.slice(0, 120).replace(/\s+/g, " ");
  event.raw_date_text = `${listedTimes(eb)}${EXCERPT}${excerpt}`.trim();
}

/** Whether the times stored with `text` are from the description of an event listed as `listed`. */
export function isDescribed(text: string | null, listed: string): boolean {
  return text?.startsWith(listed + EXCERPT) ?? false;
}
