/**
 * Sports Hub (The Kallang) specific date handling.
 * Handles: parseDateString (DD Mon YYYY ranges from card HTML) and
 * extractKallangDate (DD Mon YYYY from detail page JSON-LD or labelled prose).
 * Detail page enrichment (DOORS OPEN, exhibition hours) stays in scraper (async fetch).
 *
 * Roadmap I2 (2026-06-21): JSON-LD nodes are now sanitised via
 * `safeParseEvent` before any date string is read, so 0001-01-01 / 2099+ /
 * midnight-far-future sentinels can never reach the scraper output.
 */

import { DateTime } from "luxon";
import { MONTH_MAP } from "../date-utils.js";
import { looksLikePlaceholderInstant } from "../jsonld-event-safe.js";
import { fromISO, SGT } from "../sgt-time.js";
import type { ScheduleResult } from "../schedule-parser.js";

/**
 * Build a UTC ISO instant at midnight from (year, month-index, day).
 * Returns null when the resulting date is invalid (e.g. 30 Feb).
 *
 * The 1-indexed `month` argument is what Luxon expects; callers convert
 * from the 0-indexed MONTH_MAP via `mi + 1`.
 */
function utcMidnightIso(year: number, month: number, day: number): string | null {
  const dt = DateTime.fromObject({ year, month, day }, { zone: "utc" });
  return dt.isValid ? dt.toISO() : null;
}

export function parseDateString(raw: string): [string | null, string | null] {
  const normalised = raw
    .replace(/[–—]/g, "-")
    .replace(/\s+/g, " ")
    .trim();

  const rangeMatch = normalised.match(
    /(\d{1,2})\s+([A-Za-z]{3})\s+(\d{4})(?:,\s*\w+)?\s*-\s*(\d{1,2})\s+([A-Za-z]{3})\s+(\d{4})/,
  );
  if (rangeMatch) {
    const [, sDay, sMon, sYear, eDay, eMon, eYear] = rangeMatch;
    const sMi = MONTH_MAP[sMon.toLowerCase()];
    const eMi = MONTH_MAP[eMon.toLowerCase()];
    if (sMi !== undefined && eMi !== undefined) {
      const start = utcMidnightIso(parseInt(sYear, 10), sMi + 1, parseInt(sDay, 10));
      const end = utcMidnightIso(parseInt(eYear, 10), eMi + 1, parseInt(eDay, 10));
      if (start && end) return [start, end];
    }
  }

  // Compact same-month range: "DD - DD Mon YYYY" (e.g. "22 - 24 May 2026, Friday to Sunday")
  const compactRange = normalised.match(/(\d{1,2})\s*-\s*(\d{1,2})\s+([A-Za-z]{3})\s+(\d{4})/);
  if (compactRange) {
    const [, startDay, endDay, mon, year] = compactRange;
    const mi = MONTH_MAP[mon.toLowerCase()];
    if (mi !== undefined) {
      const startDate = utcMidnightIso(parseInt(year, 10), mi + 1, parseInt(startDay, 10));
      const endDate = utcMidnightIso(parseInt(year, 10), mi + 1, parseInt(endDay, 10));
      if (startDate && endDate) return [startDate, endDate];
    }
  }

  const singleMatch = normalised.match(/(\d{1,2})\s+([A-Za-z]{3})\s+(\d{4})/);
  if (singleMatch) {
    const [, day, mon, year] = singleMatch;
    const mi = MONTH_MAP[mon.toLowerCase()];
    if (mi !== undefined) {
      const iso = utcMidnightIso(parseInt(year, 10), mi + 1, parseInt(day, 10));
      if (iso) return [iso, null];
    }
  }

  return [null, null];
}

/**
 * Extract the canonical event start (and optional end) date from a Kallang
 * detail page when the listing card's date drifts from the actual schedule
 * (audit 2026-05-01 found 2 such drifts: Dragon Boat Sprint, PGL Major).
 *
 * Strategy (in priority order):
 *   1. schema.org Event / MusicEvent JSON-LD `startDate` / `endDate`
 *   2. Visible "Date: DD Mon YYYY" label (and date-range variants)
 *   3. "Weekday, DD Mon YYYY" near the top of the page
 *
 * Returns ISO YYYY-MM-DD strings (date only). `end` is null when not found.
 * Returns null when no clear evidence is present — caller must NOT override
 * the card date in that case (avoids false positives from prose dates in
 * "Past performances on …" body copy).
 */
export function extractKallangDate(html: string): { start: string; end: string | null } | null {
  if (!html) return null;

  const jsonLd = extractJsonLdEventDates(html);
  if (jsonLd) return jsonLd;

  const text = html
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/\s+/g, " ");

  return extractLabelledDate(text);
}

function extractJsonLdEventDates(html: string): { start: string; end: string | null } | null {
  const scriptRe = /<script[^>]+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;
  let m: RegExpExecArray | null;
  while ((m = scriptRe.exec(html)) !== null) {
    const raw = m[1].trim();
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      continue;
    }
    const nodes = Array.isArray(parsed) ? parsed : [parsed];
    for (const node of nodes) {
      const found = findEventDates(node);
      if (found) return found;
    }
  }
  return null;
}

function findEventDates(node: unknown): { start: string; end: string | null } | null {
  if (!node || typeof node !== "object") return null;
  const obj = node as Record<string, unknown>;

  if (Array.isArray(obj["@graph"])) {
    for (const child of obj["@graph"]) {
      const found = findEventDates(child);
      if (found) return found;
    }
  }

  const type = obj["@type"];
  const isEventType = (t: unknown): boolean =>
    typeof t === "string" &&
    /^(?:[A-Z][a-zA-Z]*)?(?:Event|MusicEvent|SportsEvent|Festival)$/.test(t);
  const matchesEvent = Array.isArray(type) ? type.some(isEventType) : isEventType(type);
  if (matchesEvent) {
    const startRaw = obj["startDate"];
    const endRaw = obj["endDate"];
    if (typeof startRaw === "string" && !looksLikePlaceholderInstant(startRaw)) {
      const start = isoDateOnly(startRaw);
      if (start) {
        const end =
          typeof endRaw === "string" && !looksLikePlaceholderInstant(endRaw)
            ? isoDateOnly(endRaw)
            : null;
        return { start, end };
      }
    }
  }
  return null;
}

function isoDateOnly(value: string): string | null {
  const m = value.match(/^(\d{4})-(\d{2})-(\d{2})/);
  return m ? `${m[1]}-${m[2]}-${m[3]}` : null;
}

/**
 * Extract the full ISO start (and optional end) instant from Kallang detail
 * page JSON-LD. Distinct from extractKallangDate, which intentionally strips
 * the time component because its callers only care about date drifts. This
 * helper keeps the time so the sportshub enrichment pipeline can fix
 * single-day concerts whose listing card supplied only a date (so the row
 * lands in the DB at SGT midnight and gets misclassified as an exhibition).
 *
 * Returns null when:
 *   - No JSON-LD Event/MusicEvent/SportsEvent/Festival node is present, OR
 *   - The startDate string is date-only (no `T` → no time information; in
 *     that case extractKallangDate already covers the date side and the
 *     existing Strategy 0..3 prose heuristics cover the time side).
 */
/**
 * True when an event's `start_time` is a date-only midnight PLACEHOLDER that
 * still needs detail-page time enrichment (it carries no real show clock).
 *
 * A "no real time" placeholder appears in THREE serialised forms, all of
 * which must be recognised:
 *   1. `…T00:00:00.000Z`   — UTC-literal midnight. The listing card had no
 *      time, so `parseDateString` built a date-only UTC instant. (SGT 08:00,
 *      but `parseDateString` never emits a genuine 08:00 — it's a sentinel.)
 *   2. `…T00:00:00+08:00`  — SGT-midnight literal written by applyDateAutoFix.
 *   3. `…T16:00:00+00:00` / `…T16:00:00.000Z` — the SAME SGT midnight after
 *      it has been normalised to the UTC wire form (SGT next-day 00:00).
 *
 * The previous closure in sports-hub.ts read the LITERAL native-zone hour
 * (`fromISO(...).hour`), so form 3 reported hour 16 and was wrongly treated
 * as a real time — enrichment was skipped and concerts stayed at midnight
 * even though the detail JSON-LD carried 20:00 (audit 2026-06-22). We now
 * test for midnight in EITHER the UTC literal sense OR the SGT-local sense,
 * which covers all three forms by construction.
 */
export function needsTimeEnrichment(startTime: string | null | undefined): boolean {
  if (!startTime) return true;
  const dt = fromISO(startTime);
  if (!dt.isValid) return true;
  // Form 1: UTC-literal midnight (parseDateString date-only sentinel).
  const utc = dt.toUTC();
  if (utc.hour === 0 && utc.minute === 0) return true;
  // Forms 2 & 3: SGT-local midnight, regardless of how the offset was
  // serialised (`+08:00` literal or normalised `+00:00`/`Z` 16:00).
  const sgt = dt.setZone(SGT);
  if (sgt.hour === 0 && sgt.minute === 0) return true;
  return false;
}

/**
 * Lift the show time out of the AEM detail page's labelled "Event Time" panel.
 *
 * ADDED 2026-08-24 for the thekallang.com.sg AEM rebuild, which removed
 * `application/ld+json` from every detail page — `extractKallangJsonLdInstant`
 * (previously the authoritative time source, audit 2026-05-21) now returns null
 * site-wide. The replacement signal is a labelled content-fragment card:
 *
 *   <div class="tkg-text-card__title"><h4>Event Time</h4></div>
 *     …
 *     <div class="tkg-text-card__icon-title"><p>8PM</p></div>
 *
 * This is an ADDITIVE path — it runs AHEAD of the existing prose strategies in
 * `scrapeSportsHub` and leaves them untouched as the fallback.
 *
 * Two properties are load-bearing:
 *
 *  1. **It must read the "Event Time" panel, not "Doors Open Time".** Both are
 *     `tkg-text-card` blocks and the doors panel comes FIRST in document order,
 *     so any positional/nearest-match reader returns 6PM — an hour early for
 *     every concert on the site. We scope the value search to the matched
 *     panel's own `</section>`, so a neighbouring card can never contribute.
 *     (The pre-existing Strategy 0 regex `event\s+time[:\s]+(\d…)` happens to
 *     land on 8PM here only because it greedily crosses ~200 chars of AEM
 *     whitespace — that is luck, not structure, and it would just as happily
 *     cross into an unrelated card. Hence this explicit reader.)
 *
 *  2. **A non-clock value must return null, never a guess.** The live
 *     Singapore Tennis Open page renders "19 Sep from 11AM, 20 Sep from 12PM" —
 *     a per-day schedule that cannot be reduced to one clock time for the
 *     series. Declining hands it to the DeepSeek backstop instead of stamping
 *     an arbitrary day's start on the whole run.
 *
 * Returns SGT wall-clock components (the panel value is local venue time and
 * carries no zone); the caller composes the ISO via the sgt-time wrapper.
 */
export function extractKallangTextCardTime(html: string): { hour: number; minute: number } | null {
  if (!html) return null;

  // Match one `tkg-text-card` panel at a time, bounded by its own </section>,
  // so the label and the value provably belong to the same card.
  const panelRe = /tkg-text-card__title[^>]*>\s*<h4[^>]*>([\s\S]*?)<\/h4>([\s\S]*?)<\/section>/gi;
  let m: RegExpExecArray | null;
  while ((m = panelRe.exec(html)) !== null) {
    const label = m[1]
      .replace(/<[^>]+>/g, " ")
      .replace(/\s+/g, " ")
      .trim();
    // "Event Time" / "Show Time" only. "Doors Open Time" is explicitly NOT a
    // show time, and the substring "Time" alone would match it.
    if (!/^(?:event|show)\s+time$/i.test(label)) continue;

    const valueMatch = m[2].match(/tkg-text-card__icon-title[^>]*>\s*<p[^>]*>([\s\S]*?)<\/p>/i);
    if (!valueMatch) continue;
    const value = valueMatch[1]
      .replace(/<[^>]+>/g, " ")
      .replace(/&nbsp;/gi, " ")
      .replace(/\s+/g, " ")
      .trim();

    // Accept ONLY a value that is entirely one clock time — "8PM", "7.30pm",
    // "19:30". Anything with extra prose (a per-day schedule, a date, a
    // second time) is ambiguous and declines.
    const clock = value.match(/^(\d{1,2})(?:[.:](\d{2}))?\s*(AM|PM)?$/i);
    if (!clock) continue;
    let hour = parseInt(clock[1], 10);
    const minute = clock[2] ? parseInt(clock[2], 10) : 0;
    const mer = clock[3]?.toUpperCase();
    if (mer === "PM" && hour !== 12) hour += 12;
    if (mer === "AM" && hour === 12) hour = 0;
    // A bare "8" with no meridiem is not a time we can trust; require either
    // a meridiem or a 24-hour-looking value with minutes.
    if (!mer && !clock[2]) continue;
    if (hour > 23 || minute > 59) continue;
    // Reject midnight — it is the very sentinel `needsTimeEnrichment` treats
    // as "no time", so returning it would claim a resolution that isn't one.
    if (hour === 0 && minute === 0) continue;
    return { hour, minute };
  }
  return null;
}

export function extractKallangJsonLdInstant(
  html: string,
): { start: string; end: string | null } | null {
  if (!html) return null;
  const scriptRe = /<script[^>]+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;
  let m: RegExpExecArray | null;
  while ((m = scriptRe.exec(html)) !== null) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(m[1].trim());
    } catch {
      continue;
    }
    const nodes = Array.isArray(parsed) ? parsed : [parsed];
    for (const node of nodes) {
      const found = findEventInstant(node);
      if (found) return found;
    }
  }
  return null;
}

function findEventInstant(node: unknown): { start: string; end: string | null } | null {
  if (!node || typeof node !== "object") return null;
  const obj = node as Record<string, unknown>;
  if (Array.isArray(obj["@graph"])) {
    for (const child of obj["@graph"]) {
      const found = findEventInstant(child);
      if (found) return found;
    }
  }
  const type = obj["@type"];
  const isEventType = (t: unknown): boolean =>
    typeof t === "string" &&
    /^(?:[A-Z][a-zA-Z]*)?(?:Event|MusicEvent|SportsEvent|Festival)$/.test(t);
  const matchesEvent = Array.isArray(type) ? type.some(isEventType) : isEventType(type);
  if (matchesEvent) {
    const startRaw = obj["startDate"];
    if (
      typeof startRaw === "string" &&
      hasTimeComponent(startRaw) &&
      isValidIsoInstant(startRaw) &&
      !looksLikePlaceholderInstant(startRaw)
    ) {
      const endRaw = obj["endDate"];
      const end =
        typeof endRaw === "string" &&
        hasTimeComponent(endRaw) &&
        isValidIsoInstant(endRaw) &&
        !looksLikePlaceholderInstant(endRaw)
          ? endRaw
          : null;
      return { start: startRaw, end };
    }
  }
  return null;
}

function hasTimeComponent(iso: string): boolean {
  return /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(iso);
}

function isValidIsoInstant(iso: string): boolean {
  const t = Date.parse(iso);
  return Number.isFinite(t);
}

const MONTH_RE = "(jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)";

function extractLabelledDate(text: string): { start: string; end: string | null } | null {
  // "Date: DD Mon YYYY - DD Mon YYYY"
  const labelRangeRe = new RegExp(
    String.raw`\bDate\s*:?\s*(\d{1,2})\s+${MONTH_RE}[a-z]*\s+(\d{4})\s*[-–—]\s*(\d{1,2})\s+${MONTH_RE}[a-z]*\s+(\d{4})`,
    "i",
  );
  const labelRangeM = text.match(labelRangeRe);
  if (labelRangeM) {
    const start = toISODate(labelRangeM[1], labelRangeM[2], labelRangeM[3]);
    const end = toISODate(labelRangeM[4], labelRangeM[5], labelRangeM[6]);
    if (start) return { start, end };
  }

  // "Date: DD - DD Mon YYYY" (compact same-month range)
  const labelCompactRe = new RegExp(
    String.raw`\bDate\s*:?\s*(\d{1,2})\s*[-–—]\s*(\d{1,2})\s+${MONTH_RE}[a-z]*\s+(\d{4})`,
    "i",
  );
  const labelCompactM = text.match(labelCompactRe);
  if (labelCompactM) {
    const start = toISODate(labelCompactM[1], labelCompactM[3], labelCompactM[4]);
    const end = toISODate(labelCompactM[2], labelCompactM[3], labelCompactM[4]);
    if (start) return { start, end };
  }

  // "Date: DD Mon YYYY"
  const labelSingleRe = new RegExp(
    String.raw`\bDate\s*:?\s*(\d{1,2})\s+${MONTH_RE}[a-z]*\s+(\d{4})`,
    "i",
  );
  const labelSingleM = text.match(labelSingleRe);
  if (labelSingleM) {
    const start = toISODate(labelSingleM[1], labelSingleM[2], labelSingleM[3]);
    if (start) return { start, end: null };
  }

  // "Weekday, DD Mon YYYY" — e.g. "Saturday, 23 May 2026"
  const weekdayRe = new RegExp(
    String.raw`\b(?:mon|tue|wed|thu|fri|sat|sun)[a-z]*,?\s+(\d{1,2})\s+${MONTH_RE}[a-z]*\s+(\d{4})`,
    "i",
  );
  const weekdayM = text.match(weekdayRe);
  if (weekdayM) {
    const start = toISODate(weekdayM[1], weekdayM[2], weekdayM[3]);
    if (start) return { start, end: null };
  }

  return null;
}

function toISODate(day: string, mon: string, year: string): string | null {
  const mi = MONTH_MAP[mon.slice(0, 3).toLowerCase()];
  if (mi === undefined) return null;
  const d = parseInt(day, 10);
  const y = parseInt(year, 10);
  if (!Number.isFinite(d) || !Number.isFinite(y)) return null;
  const dt = DateTime.fromObject({ year: y, month: mi + 1, day: d }, { zone: "utc" });
  if (!dt.isValid) return null;
  return dt.toFormat("yyyy-MM-dd");
}

export function handle(rawText: string, _context?: Record<string, unknown>): ScheduleResult | null {
  // Extract date from formats like "3 May 2026, Sunday" or "11 & 12 Apr 2026, Saturday & Sunday"
  // Time is not in raw_date_text — comes from detail page
  const [startISO, endISO] = parseDateString(rawText);
  if (!startISO) return null;

  // The ISO output of parseDateString is already UTC midnight, so slicing
  // the YYYY-MM-DD prefix is safe regardless of zone. Done explicitly via
  // Luxon for symmetry with the rest of the module.
  const date = DateTime.fromISO(startISO, { zone: "utc" }).toFormat("yyyy-MM-dd");
  const endDate = endISO ? DateTime.fromISO(endISO, { zone: "utc" }).toFormat("yyyy-MM-dd") : null;
  return { date, start: null, endDate, end: null };
}
