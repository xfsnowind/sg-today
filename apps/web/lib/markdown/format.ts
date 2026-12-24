import type { Event, Venue } from "@sg-today/types";
import { isSGTMidnight, sgtDayOf, sgtParts } from "@sg-today/types";
import { isAllDayEvent, PLACEHOLDER_HOUR_THRESHOLD } from "@/lib/events/classify";
import { prettySourceName } from "@/lib/source-utils";

const SGT = "Asia/Singapore";
const MAX_DESCRIPTION_CHARS = 400;

/** A timed event this long that ends on another day is a run, not a night out (#752). */
const RUN_MIN_MS = 18 * 60 * 60 * 1000;

const dateFormatter = new Intl.DateTimeFormat("en-GB", {
  timeZone: SGT,
  weekday: "short",
  day: "numeric",
  month: "short",
});

const dateNoWeekdayFormatter = new Intl.DateTimeFormat("en-GB", {
  timeZone: SGT,
  day: "numeric",
  month: "short",
});

const dateWithYearFormatter = new Intl.DateTimeFormat("en-GB", {
  timeZone: SGT,
  day: "numeric",
  month: "short",
  year: "numeric",
});

const timeFormatter = new Intl.DateTimeFormat("en-US", {
  timeZone: SGT,
  hour: "numeric",
  minute: "2-digit",
  hour12: true,
});

function formatTime(iso: string): string {
  // "7:00 PM" → "7:00pm" (compact, agent-friendly)
  return timeFormatter.format(new Date(iso)).replace(/\s+(AM|PM)$/i, (m) => m.trim().toLowerCase());
}

function sgtDateString(iso: string): string {
  // YYYY-MM-DD in SGT — used to detect single-day vs multi-day events.
  // Not toLocaleDateString: it builds a new Intl formatter per call (~40 µs),
  // which was most of the /exhibitions markdown route's CPU.
  return sgtDayOf(new Date(iso));
}

function minuteOfDay(iso: string): number {
  const { hour, minute } = sgtParts(new Date(iso).getTime());
  return hour * 60 + minute;
}

/** A tag has a letter right after its `<`. `< SILENCE >` is part of a title (#737). */
const HTML_TAG = /<\/?[a-z][^>]*>|<!--[\s\S]*?-->/gi;

function stripHtml(text: string): string {
  return text
    .replace(HTML_TAG, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\s+/g, " ")
    .trim();
}

/** `# ` to `###### ` in front of a description. It is one line here, so all of it was a heading (#762). */
const HEADING_MARKS = /^(?:#{1,6}(?:\s+|$))+/;

function trimDescription(text: string): string {
  if (text.length <= MAX_DESCRIPTION_CHARS) return text;
  // Cut at the last sentence boundary that fits in budget; otherwise hard-cut.
  const cut = text.slice(0, MAX_DESCRIPTION_CHARS);
  const lastPeriod = Math.max(cut.lastIndexOf(". "), cut.lastIndexOf("! "), cut.lastIndexOf("? "));
  if (lastPeriod > MAX_DESCRIPTION_CHARS * 0.6) {
    return cut.slice(0, lastPeriod + 1) + " …";
  }
  return cut.trimEnd() + " …";
}

export function formatPriceLine(event: Event): string {
  if (event.is_free) return "Free";
  const { price_min: lo, price_max: hi } = event;
  if (lo == null && hi == null) return "";
  if (lo != null && hi != null) {
    if (lo === hi) return `S$${lo}`;
    return `S$${lo}–S$${hi}`;
  }
  if (lo != null) return `From S$${lo}`;
  // Only price_max present → describe as upper bound
  return `Up to S$${hi}`;
}

export function formatVenueLine(venue: Venue | null | undefined): string {
  if (!venue) return "";
  if (venue.area) return `${venue.name}, ${venue.area}`;
  return venue.name;
}

/**
 * `allDay`: the caller lists only `isAllDayEvent` rows (the exhibitions
 * page). Their span is the run, whatever its clock times: a GBTB daily show
 * folded to its 09:00–21:00 series window would otherwise print as its first
 * day alone, like a past one-off.
 */
export function formatWhenLine(
  event: Event & { occurrence_date?: string },
  { allDay = false }: { allDay?: boolean } = {},
): string {
  // Recurring events expose the matched session date via occurrence_date.
  // Use it as the source of truth for "when" — the event's start_time is the
  // template, not the actual session.
  if (event.occurrence_date) {
    const iso = `${event.occurrence_date}T00:00:00+08:00`;
    return dateFormatter.format(new Date(iso));
  }

  const startMidnight = isSGTMidnight(event.start_time);
  const endMidnight = event.end_time ? isSGTMidnight(event.end_time) : false;
  const startDay = sgtDateString(event.start_time);
  const endDay = event.end_time ? sgtDateString(event.end_time) : startDay;
  // Postgres-style end is exclusive: next-day 00:00 SGT means "runs through
  // the previous day".
  const lastDay =
    event.end_time && endMidnight
      ? sgtDayOf(new Date(new Date(event.end_time).getTime() - 1))
      : endDay;

  const isDateRange =
    (startMidnight && endMidnight && startDay !== endDay) || (allDay && lastDay > startDay);
  // A clock start with a midnight end is no run here: what that end means waits for #182.
  const isTimedRun =
    event.end_time != null &&
    !endMidnight &&
    startDay !== endDay &&
    new Date(event.end_time).getTime() - new Date(event.start_time).getTime() >= RUN_MIN_MS;

  if (isDateRange || isTimedRun) {
    // Long runs cross years: OUTBOUND read "26 May → 26 May" for 2025–2030.
    const formatter =
      startDay.slice(0, 4) === lastDay.slice(0, 4) ? dateNoWeekdayFormatter : dateWithYearFormatter;
    const format = (day: string) => formatter.format(new Date(`${day}T00:00:00+08:00`));
    const range = `${format(startDay)} → ${format(lastDay)}`;
    if (isDateRange || startMidnight) return range;
    const [from, to] = [event.start_time, event.end_time!].map(minuteOfDay);
    if (isAllDayEvent(event) && from < PLACEHOLDER_HOUR_THRESHOLD * 60) return range;
    // The hours alone, never "daily": no source tells on which weekdays. An end
    // clock before the start clock stays out: the last day has other hours, as a
    // matinee after the first night does.
    const start = formatTime(event.start_time);
    return `${range} · ${to > from ? `${start}–${formatTime(event.end_time!)}` : start}`;
  }

  const dayStr = dateFormatter.format(new Date(event.start_time));

  if (startMidnight && (!event.end_time || endMidnight)) {
    return `${dayStr} · all day`;
  }

  const startTime = formatTime(event.start_time);
  if (event.end_time && startDay === endDay) {
    return `${dayStr} · ${startTime}–${formatTime(event.end_time)}`;
  }
  return `${dayStr} · ${startTime}`;
}

export function formatEventCard(
  event: Event & { occurrence_date?: string },
  options: { allDay?: boolean } = {},
): string {
  // A heading ends at a line break, and a meetup title can have some.
  const title = event.title.replace(/\s*[\r\n]\s*/g, " ");
  const lines: string[] = [`### ${title}`, ""];

  const when = formatWhenLine(event, options);
  if (when) lines.push(`- **When:** ${when}`);

  const where = formatVenueLine(event.venue ?? null);
  if (where) lines.push(`- **Where:** ${where}`);

  const price = formatPriceLine(event);
  if (price) lines.push(`- **Price:** ${price}`);

  // Source link prefers source_url (canonical detail page). Falls back to
  // ticket_url for sources where we never captured the listing URL.
  const sourceLink = event.source_url || event.ticket_url;
  if (sourceLink) {
    lines.push(`- **Source:** [${prettySourceName(event.source)}](${sourceLink})`);
  }

  const status: string[] = [];
  // Gated on is_sold_out_known — the third place this gate is needed, after
  // the JSON-LD availability and static-events. 13 of 16 scrapers hardcode
  // is_sold_out without checking, and this markdown is what LLMs read, so
  // stating it as fact on an unset value misinforms them.
  if (event.is_sold_out_known && event.is_sold_out) status.push("Sold out");
  if (event.status === "cancelled") status.push("Cancelled");
  if (event.status === "postponed") status.push("Postponed");
  if (status.length > 0) {
    lines.push(`- **Status:** ${status.join(", ")}`);
  }

  if (event.description) {
    const cleaned = stripHtml(event.description).replace(HEADING_MARKS, "");
    if (cleaned) {
      lines.push("");
      lines.push(trimDescription(cleaned));
    }
  }

  return lines.join("\n").trimEnd();
}
