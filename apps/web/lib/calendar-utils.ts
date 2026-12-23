import { isSGTMidnight, type Event } from "@sg-today/types";
import { httpUrlOrNull } from "./escape-html";

/**
 * Format an ISO timestamp to Google Calendar / ICS format: YYYYMMDDTHHmmssZ.
 * Always UTC: RFC 5545 forbids an offset such as the database's "+00:00", and a
 * calendar that meets one reads the time as local (#432).
 */
function toCalendarDate(iso: string): string {
  return new Date(iso).toISOString().replace(/[-:]|\.\d{3}/g, "");
}

/**
 * Add hours to an ISO timestamp and return the new ISO string.
 */
function addHours(iso: string, hours: number): string {
  const d = new Date(iso);
  d.setUTCHours(d.getUTCHours() + hours);
  return d.toISOString();
}

/**
 * Get the effective end time — uses end_time if it is later than start_time,
 * otherwise start_time + 2 hours. RFC 5545 requires DTEND after DTSTART, and a
 * one-day visitsg event is stored with the two equal (#439). An SGT-midnight
 * start means that no clock time is known, so the entry fills its day.
 */
function getEndTime(event: Event): string {
  const { start_time, end_time } = event;
  return end_time && Date.parse(end_time) > Date.parse(start_time)
    ? end_time
    : addHours(start_time, isSGTMidnight(start_time) ? 24 : 2);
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

/**
 * Build a Google Calendar deep link for an event.
 */
export function buildGoogleCalendarUrl(event: Event): string {
  const start = toCalendarDate(event.start_time);
  const end = toCalendarDate(getEndTime(event));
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
  const start = toCalendarDate(event.start_time);
  const end = toCalendarDate(getEndTime(event));
  const location = getLocation(event);
  // Fixed per session: a calendar knows an entry again by its UID, so a second
  // download updates the entry instead of adding one (#439).
  const uid = `${event.id}-${start}@sgtoday.sg`;
  const now = toCalendarDate(new Date().toISOString());

  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//SG Today//Event//EN",
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
    "BEGIN:VEVENT",
    `UID:${uid}`,
    `DTSTAMP:${now}`,
    `DTSTART:${start}`,
    `DTEND:${end}`,
    `SUMMARY:${escapeICS(event.title)}`,
    `LOCATION:${escapeICS(location)}`,
    ...(httpUrlOrNull(event.source_url) ? [`URL:${httpUrlOrNull(event.source_url)}`] : []),
    ...(event.description ? [`DESCRIPTION:${escapeICS(event.description)}`] : []),
    "END:VEVENT",
    "END:VCALENDAR",
  ];

  return lines.join("\r\n") + "\r\n";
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
