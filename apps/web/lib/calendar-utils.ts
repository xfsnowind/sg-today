import {
  DEFAULT_EVENT_DURATION_MS,
  eventEndMs,
  isSGTMidnight,
  sgtDayOf,
  type Event,
} from "@sg-today/types";
import { httpUrlOrNull } from "./escape-html";

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * An instant in Google Calendar / ICS format: YYYYMMDDTHHmmssZ.
 * Always UTC: RFC 5545 forbids an offset such as the database's "+00:00", and a
 * calendar that meets one reads the time as local (#432).
 */
function calendarInstant(epochMs: number): string {
  return new Date(epochMs).toISOString().replace(/[-:]|\.\d{3}/g, "");
}

/** The Singapore day of an instant in the same format: YYYYMMDD. */
function calendarDay(epochMs: number): string {
  return sgtDayOf(new Date(epochMs)).replaceAll("-", "");
}

/** Both ends of the entry in one format: two days when it is all-day, else two instants. */
interface EntryTimes {
  allDay: boolean;
  start: string;
  end: string;
}

/**
 * An SGT-midnight start means that no clock time is known, so the entry is
 * all-day. The day the event ends on is part of it, and both formats name the
 * day after the last one as the end.
 *
 * An end that is not after the start is no end: RFC 5545 requires DTEND after
 * DTSTART, and a one-day visitsg event is stored with the two equal (#439).
 *
 * After a clock start, `eventEndMs` tells an end at SGT midnight that is a last
 * day (all of it counts) from a party until 12 am (#182).
 */
function entryTimes(event: Event): EntryTimes {
  const { start_time, end_time } = event;
  const start = Date.parse(start_time);
  const end = end_time && Date.parse(end_time) > start ? Date.parse(end_time) : null;
  return isSGTMidnight(start_time)
    ? { allDay: true, start: calendarDay(start), end: calendarDay((end ?? start) + DAY_MS) }
    : {
        allDay: false,
        start: calendarInstant(start),
        end: calendarInstant(end === null ? start + DEFAULT_EVENT_DURATION_MS : eventEndMs(event)),
      };
}

/**
 * Get venue name or fallback to "Singapore".
 */
function getLocation(event: Event): string {
  return event.venue?.name || "Singapore";
}

/**
 * Escape text fields per ICS RFC 5545: backslash-escape commas and semicolons,
 * and write a line break as "\n". A raw one ends the field, and the next line
 * makes the whole file unreadable.
 */
function escapeICS(text: string): string {
  return text
    .replace(/\\/g, "\\\\")
    .replace(/,/g, "\\,")
    .replace(/;/g, "\\;")
    .replace(/\r\n|\r|\n/g, "\\n");
}

const encoder = new TextEncoder();

/**
 * A content line of at most 75 octets, continued after a line break and a space
 * (RFC 5545 3.1). It breaks between characters, never inside one.
 */
function foldLine(line: string): string {
  let folded = "";
  let octets = 0;
  for (const char of line) {
    const size = encoder.encode(char).length;
    if (octets + size > 75) {
      folded += "\r\n ";
      octets = 1;
    }
    folded += char;
    octets += size;
  }
  return folded;
}

/**
 * Build a Google Calendar deep link for an event.
 */
export function buildGoogleCalendarUrl(event: Event): string {
  const { start, end } = entryTimes(event);
  const location = getLocation(event);
  // Round-5 SEC-4/FE-5: only surface a scraped source_url when it is http(s) —
  // a javascript:/data: URL must not ride into calendar details or the ICS URL.
  const safeSourceUrl = httpUrlOrNull(event.source_url);
  const details = safeSourceUrl ? `Event details: ${safeSourceUrl}` : "Event from SG Today";

  const params = new URLSearchParams({
    action: "TEMPLATE",
    text: event.title,
    dates: `${start}/${end}`,
    location,
    details,
  });

  return `https://calendar.google.com/calendar/render?${params.toString()}`;
}

/**
 * Generate an ICS (iCalendar) file string for an event.
 * RFC 5545 compliant with CRLF line endings.
 */
export function generateICS(event: Event): string {
  const { allDay, start, end } = entryTimes(event);
  const type = allDay ? ";VALUE=DATE" : "";
  const location = getLocation(event);
  // Fixed per session: a calendar knows an entry again by its UID, so a second
  // download updates the entry instead of adding one (#439).
  const uid = `${event.id}-${calendarInstant(Date.parse(event.start_time))}@sgtoday.sg`;
  const now = calendarInstant(Date.now());

  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//SG Today//Event//EN",
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
    "BEGIN:VEVENT",
    `UID:${uid}`,
    `DTSTAMP:${now}`,
    `DTSTART${type}:${start}`,
    `DTEND${type}:${end}`,
    `SUMMARY:${escapeICS(event.title)}`,
    `LOCATION:${escapeICS(location)}`,
    ...(httpUrlOrNull(event.source_url) ? [`URL:${httpUrlOrNull(event.source_url)}`] : []),
    ...(event.description ? [`DESCRIPTION:${escapeICS(event.description)}`] : []),
    "END:VEVENT",
    "END:VCALENDAR",
  ];

  return lines.map(foldLine).join("\r\n") + "\r\n";
}

/** File name for an event's ICS file: the title's letters and digits, in any script. */
function icsFileName(title: string): string {
  const name = title
    .replace(/[\uFE00-\uFE0F]/g, "") // an emoji's invisible variation selector is a \p{M}
    .replace(/[^\p{L}\p{M}\p{N}]+/gu, "-")
    .replace(/^-|-$/g, "");
  return `${name || "event"}.ics`;
}

/**
 * Download an ICS file for an event (browser-only).
 */
export function downloadICS(event: Event): void {
  const ics = generateICS(event);
  const blob = new Blob([ics], { type: "text/calendar;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = icsFileName(event.title);
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}
