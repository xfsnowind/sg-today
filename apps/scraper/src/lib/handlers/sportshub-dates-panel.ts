/**
 * Read the per-day schedule and clock times out of a Kallang detail page's
 * "Event Information" card.
 *
 * WHY THIS EXISTS. The AEM listing card ships a machine `dates[]` array, and
 * `cardToEvent` trusts it — correctly most of the time, and it is what fixed the
 * Power Station / Pokémon RUN prose drift. But measured over all 31 live detail
 * pages on 2026-08-26, `dates[]` is wrong on ~10%:
 *
 *   - BIGBANG          dates[] 2027-02-20   page "Sat, 17 Oct 2026"  (4 months off)
 *   - Fan Swap Zone    dates[] 28/29 OCT    page "28 & 29 Nov"; page also has
 *                      20 Dec, which dates[] omits entirely
 *   - Pickleball       dates[] carries two long-expired May days the page dropped
 *
 * The panel is also the ONLY source of the clock time — `dates[]` has no such
 * field — which is why "Fan Swap Zone" renders as an 8:00 am placeholder when
 * its real hours are 12pm-7pm.
 *
 * SHAPE (verified on 31/31 pages):
 *
 *   <div class="tkg-detail-card__group-info">
 *     <p class="group-label">Dates</p>            <- "Date" on 30 of 31 pages
 *     <ul class="tkg-icon-text">
 *       <li><i class="icon icon-calendar"></i><span><p>3 Oct 2026, 12pm to 7pm</p>…</span></li>
 *       <li><i class="icon icon-clock"></i><span>10AM - 8PM</span></li>
 *
 * Anchored on the ICON CLASS rather than the label text, because the label is
 * inconsistent ("Dates" vs "Date") while `icon-calendar` / `icon-clock` are not.
 *
 * ────────────────────────────────────────────────────────────────────────────
 * FRAGILITY — READ BEFORE TRUSTING THIS PARSER
 *
 * This is a STRUCTURAL reader: it depends on thekallang.com.sg's current CSS
 * class names. That buys the best accuracy available and costs the most
 * durability. The site rebuilt onto Adobe AEM in June 2026 and every selector
 * changed at once — and because the old URL kept answering HTTP 200 with a
 * content-less shell, nobody noticed for 60 days.
 *
 * So this module NEVER fails quietly. Every path that cannot find what it
 * expects calls `recordStructureWarning`, which the orchestrator drains into the
 * digest under "Structure warnings" with a markup sample. A structural break is
 * neither a fetch failure (the page is 200 and complete) nor a zero-event day
 * (the source still produces events from `dates[]`), so without that channel it
 * would be invisible: this extractor would just stop contributing, silently
 * reverting date accuracy to `dates[]`-only with nothing in any log.
 *
 * When the digest shows a warning from here, the fix is to re-read a live page
 * and update the selectors below — NOT to loosen them. A permissive selector
 * that matches the wrong panel is worse than one that reports honestly.
 * ────────────────────────────────────────────────────────────────────────────
 */
import { DateTime } from "luxon";
import { MONTH_MAP, MONTH_RE } from "../dates/date-utils.js";
import { SGT } from "../dates/sgt-time.js";
import { recordStructureWarning } from "../health/structure-warnings.js";

const SOURCE = "sportshub";

export interface KallangDatesPanel {
  /** Every day the panel lists, ascending `YYYY-MM-DD`, deduped. */
  dates: string[];
  /** Shared start time `HH:MM` (24h) when the panel states one, else null. */
  startTime: string | null;
  endTime: string | null;
  /** The end of each day that closes later than `endTime`, when the clock row names some. */
  laterEnds?: Map<string, string>;
  /** True when `dates` is an unbroken run — a span rather than a series. */
  contiguous: boolean;
}

function stripTags(html: string): string {
  return html
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ")
    .trim();
}

function iso(year: number, month: number, day: number): string | null {
  const dt = DateTime.fromObject({ year, month, day }, { zone: SGT });
  return dt.isValid ? dt.toFormat("yyyy-MM-dd") : null;
}

/** `12pm` / `7:30am` / `5PM` → `HH:MM`. */
function parseClock(raw: string): string | null {
  const m = raw.trim().match(/^(\d{1,2})(?::(\d{2}))?\s*([ap])\.?m\.?$/i);
  if (!m) return null;
  let hour = parseInt(m[1], 10);
  const min = m[2] ?? "00";
  if (hour < 1 || hour > 12 || Number(min) > 59) return null;
  const pm = m[3].toLowerCase() === "p";
  if (hour === 12) hour = pm ? 12 : 0;
  else if (pm) hour += 12;
  return `${String(hour).padStart(2, "0")}:${min}`;
}

/**
 * Expand one panel line into calendar days.
 *
 * Handles the four families that cover all 36 date lines observed across the 31
 * pages. Anything else returns [] and the caller reports it.
 */
export function parseDateLine(line: string): {
  dates: string[];
  start: string | null;
  end: string | null;
} {
  let start: string | null = null;
  let end: string | null = null;
  // A leading pop-up name ("Big Bang: 17 & 18 Oct …", "NCT 127: 18 Oct …",
  // 2026-10-13). The colon must be followed by a space and then a day or a
  // weekday, so a clock time ("12:30pm") is never taken for a label and a
  // label's own digits ("127") are never read as a day.
  const labelled = line.replace(
    /^[^:]{1,40}:\s+(?=(?:\d{1,2}\b|(?:mon|tue|wed|thu|fri|sat|sun)[a-z]*\b))/i,
    "",
  );
  // Trailing ", 12pm to 7pm" — strip it off before date parsing, keep the times.
  // A spot in the venue may follow the time (", 12pm to 7pm at Atrium").
  const timeMatch = labelled.match(
    /,\s*(\d{1,2}(?::\d{2})?\s*[ap]\.?m\.?)\s*(?:to|-|–|—)\s*(\d{1,2}(?::\d{2})?\s*[ap]\.?m\.?)(?:\s+at\s+.+)?\s*$/i,
  );
  let body = labelled;
  if (timeMatch) {
    start = parseClock(timeMatch[1]);
    end = parseClock(timeMatch[2]);
    body = labelled.slice(0, timeMatch.index).trim();
  } else {
    // Start-only ", from 7pm" (The Kallang Waterfront NYE, 2026-11-30): an
    // opening time with no stated close, so the end stays null. Tried only
    // when no "X to Y" pair matched, so a stated close always wins.
    const fromMatch = labelled.match(
      /,\s*from\s+(\d{1,2}(?::\d{2})?\s*[ap]\.?m\.?)(?:\s+at\s+.+)?\s*$/i,
    );
    if (fromMatch) {
      start = parseClock(fromMatch[1]);
      body = labelled.slice(0, fromMatch.index).trim();
    } else {
      // Bare start-only ", 8pm" (Legacy Bumantara, 2026-12-15): a show time
      // with neither "from" nor a close. Tried last, so a pair or a "from"
      // suffix always wins; anything after the comma that is not a clock time
      // still falls through to the "no date parsed" warning.
      const bareMatch = labelled.match(
        /,\s*(\d{1,2}(?::\d{2})?\s*[ap]\.?m\.?)(?:\s+at\s+.+)?\s*$/i,
      );
      if (bareMatch) {
        start = parseClock(bareMatch[1]);
        body = labelled.slice(0, bareMatch.index).trim();
      }
    }
  }

  // Drop weekday decoration ("Thu, Sat, Sun, Tue, 17, 19…", "Sat & Sun, 7 & 8 Nov").
  // Only leading names — a trailing one would be part of a range's second half.
  body = body
    .replace(/^(?:(?:mon|tue|tues|wed|thu|thur|thurs|fri|sat|sun)[a-z]*\s*[,&-]?\s*)+/gi, "")
    .trim();

  // Family: full range "29 Aug 2026 - 20 Sep 2026" / "21 Sep - 27 Sep 2026" /
  // "16 - 17 Jan 2027" — expand every day inclusive.
  const range = body.match(
    new RegExp(
      `^(\\d{1,2})\\s*(?:(${MONTH_RE})[a-z]*\\s*)?(\\d{4})?\\s*(?:-|–|—|to)\\s*` +
        `(?:(?:mon|tue|tues|wed|thu|thur|thurs|fri|sat|sun)[a-z]*,?\\s*)?` +
        `(\\d{1,2})\\s+(${MONTH_RE})[a-z]*\\s+(\\d{4})$`,
      "i",
    ),
  );
  if (range) {
    const endYear = parseInt(range[6], 10);
    const endMonth = MONTH_MAP[range[5].slice(0, 3).toLowerCase()] + 1;
    const startMonth = range[2] ? MONTH_MAP[range[2].slice(0, 3).toLowerCase()] + 1 : endMonth;
    const startYear = range[3] ? parseInt(range[3], 10) : endYear;
    const from = DateTime.fromObject(
      { year: startYear, month: startMonth, day: parseInt(range[1], 10) },
      { zone: SGT },
    );
    const to = DateTime.fromObject(
      { year: endYear, month: endMonth, day: parseInt(range[4], 10) },
      { zone: SGT },
    );
    if (from.isValid && to.isValid && to >= from) {
      // Guard against a typo'd range spanning years of daily rows.
      const span = to.diff(from, "days").days;
      if (span <= 400) {
        const out: string[] = [];
        for (let d = from; d <= to; d = d.plus({ days: 1 })) out.push(d.toFormat("yyyy-MM-dd"));
        return { dates: out, start, end };
      }
    }
    return { dates: [], start, end };
  }

  // Family: day list sharing one month/year — "17, 19, 20 & 22 Dec 2026",
  // "28 & 29 Nov 2026", "3 Oct 2026", "18 October 2026".
  const list = body.match(new RegExp(`^([\\d\\s,&]+?)\\s*(${MONTH_RE})[a-z]*\\s+(\\d{4})$`, "i"));
  if (list) {
    const month = MONTH_MAP[list[2].slice(0, 3).toLowerCase()] + 1;
    const year = parseInt(list[3], 10);
    const days = list[1]
      .split(/[,&]/)
      .map((d) => d.trim())
      .filter((d) => /^\d{1,2}$/.test(d))
      .map((d) => parseInt(d, 10));
    const out = days.map((d) => iso(year, month, d)).filter((d): d is string => d !== null);
    return { dates: out, start, end };
  }

  return { dates: [], start, end };
}

/**
 * Every day a label names ("17, 19 & 20 Dec"), or null when a part of it is not read or a day
 * is not one of the event's. A label without a year gets the one that puts all its days there.
 */
export function daysNamed(label: string, eventDays: readonly string[]): string[] | null {
  // `parseDateLine` drops a name before a colon, and "Doors: 14 Nov" is not a show.
  if (label.includes(":")) return null;
  const line = label
    .replace(/&[nm]dash;/gi, "-")
    .replace(/\band\b/gi, "&")
    .replace(/(\d)(?:st|nd|rd|th)\b/gi, "$1");
  const years = /\b\d{4}\b/.test(line) ? [""] : eventDays.map((day) => ` ${day.slice(0, 4)}`);
  for (const year of years) {
    const { dates } = parseDateLine(line + year);
    // It also drops a number it cannot use: "12 13 & 14 Nov" gives 14 Nov alone.
    const read = new Set(dates.flatMap((date) => [+date.slice(0, 4), +date.slice(8)]));
    const numbers = (line + year).match(/\d+\w*/g) ?? [];
    if (
      numbers.every((n) => read.has(Number(n))) &&
      dates.every((date) => eventDays.includes(date))
    )
      return dates;
  }
  return null;
}

/**
 * `Fireworks Viewing Deck: Now till 15 Dec 2026` → `2026-12-15`; null for any
 * other shape.
 *
 * An open window names a close but no first day, so it is never expanded into
 * event days. The caller decides what it is from the panel's other lines.
 */
function parseOpenWindowEnd(line: string): string | null {
  const m = line.match(
    new RegExp(
      `^(?:[^:]{1,40}:\\s+)?now\\s+(?:till|until)\\s+(\\d{1,2})\\s+(${MONTH_RE})[a-z]*\\s+(\\d{4})$`,
      "i",
    ),
  );
  if (!m) return null;
  return iso(parseInt(m[3], 10), MONTH_MAP[m[2].slice(0, 3).toLowerCase()] + 1, parseInt(m[1], 10));
}

/** "Extended to 12AM on 17, 19, 20, 22, 31 Dec" */
const LATER_ENDS =
  /\bextended\s+(?:to|till|until)\s+(\d{1,2}(?::\d{2})?\s*[ap]\.?m\.?)\s+on\s+(.+?)[\s.)]*$/i;

/** The days that close later, from what the clock row says after its hours (#868). */
function readLaterEnds(clockRow: string, dates: string[]): Map<string, string> | undefined {
  if (!/\bextended\b/i.test(clockRow)) return undefined;
  const [, clock = "", label = ""] = LATER_ENDS.exec(clockRow) ?? [];
  const end = parseClock(clock);
  const days = daysNamed(label, dates);
  if (end && days) return new Map(days.map((day) => [day, end]));
  recordStructureWarning({
    source: SOURCE,
    selector: "clock row: days that close later",
    detail:
      "the days or the hour do not read, so on these days too the event ends as on the others",
    sample: clockRow,
    kind: "unwritten",
  });
  return undefined;
}

/**
 * Extract the schedule from a detail page's Event Information card.
 *
 * Returns null — and records a structure warning naming the selector that
 * failed — whenever the expected shape is absent. Callers must treat null as
 * "no opinion" and fall back to `dates[]`, never as "no dates".
 */
/**
 * Split a paragraph that carries SEVERAL date entries back into one per line.
 *
 * Upstream collapsed the six per-line `<p>` elements into one on 2026-09-04,
 * so a whole run arrived as a single string:
 *
 *   "12 Sep 2026, 12pm to 8pm 3 Oct 2026, 12pm to 7pm 17 Oct 2026, ..."
 *
 * `parseDateLine` is per-line by design, so it found nothing usable and the
 * panel returned null — 10 real dates lost, and the digest blamed the date
 * FORMAT rather than the markup. Rather than loosen `parseDateLine` (which
 * would risk matching the wrong panel — the warning text in this file says as
 * much), restore the shape it expects: cut immediately BEFORE any
 * day(s)+month+year group that is not at the start of the string.
 *
 * A single-entry line has no interior boundary and is returned unchanged, so
 * the per-line shape still parses identically.
 */
export function splitMergedDateLine(line: string): string[] {
  // Cut only after a CLOCK TIME, which is what terminates an entry in the
  // merged shape ("… 12pm to 8pm |here| 3 Oct 2026, …"). Anchoring on the
  // time rather than on the next day number is what keeps day lists
  // ("21, 22 Aug 2026") and ranges ("29 Aug 2026 - 20 Sep 2026") intact —
  // splitting on a bare day number tore all three of those apart.
  const AFTER_TIME = new RegExp(
    String.raw`(?<=\d\s?(?:am|pm))\s+(?=\d{1,2}(?:\s*[,&]\s*\d{1,2})*\s+(?:${MONTH_RE}))`,
    "gi",
  );
  const parts = line
    .split(AFTER_TIME)
    .map((p) => p.trim())
    .filter((p) => p.length > 0);
  return parts.length > 1 ? parts : [line];
}

export function extractKallangDatesPanel(html: string): KallangDatesPanel | null {
  if (!html) return null;

  // Every group-info block; the date one is identified by its icon, not label.
  const groups = html.match(
    /<div[^>]+class="[^"]*tkg-detail-card__group-info[^"]*"[^>]*>[\s\S]*?<\/ul>/gi,
  );
  if (!groups || groups.length === 0) {
    recordStructureWarning({
      source: SOURCE,
      selector: "div.tkg-detail-card__group-info",
      detail: "Event Information panel not found on detail page",
      sample: html.slice(0, 200),
    });
    return null;
  }

  const calendarGroup = groups.find((g) => /icon-calendar/i.test(g));
  if (!calendarGroup) {
    recordStructureWarning({
      source: SOURCE,
      selector: "i.icon-calendar inside .tkg-detail-card__group-info",
      detail: "panel present but no calendar row — date markup changed",
      sample: groups[0].slice(0, 300),
    });
    return null;
  }

  // The <li> carrying the calendar icon; its <span> holds one <p> per line.
  const items = calendarGroup.match(/<li>[\s\S]*?<\/li>/gi) ?? [];
  const calItem = items.find((li) => /icon-calendar/i.test(li)) ?? calendarGroup;
  const span = calItem.match(/<span>([\s\S]*?)<\/span>/i);
  const inner = span ? span[1] : calItem;
  const paragraphs = inner.match(/<p>[\s\S]*?<\/p>/gi);
  // A <br> ends a line as surely as a </p> does (2026-10-13: five lines in one
  // <p>, <br />-separated) — stripTags would otherwise fuse them with a space.
  const rawLines = (paragraphs ?? [inner])
    .flatMap((p) => p.split(/<br\s*\/?>/i))
    .map(stripTags)
    .filter((l) => l.length > 0);
  const lines = rawLines.flatMap(splitMergedDateLine);

  const dates = new Set<string>();
  let startTime: string | null = null;
  let endTime: string | null = null;
  const unparsed: string[] = [];
  const windows: { line: string; end: string }[] = [];

  for (const line of lines) {
    const parsed = parseDateLine(line);
    if (parsed.dates.length === 0) {
      const windowEnd = parseOpenWindowEnd(line);
      if (windowEnd) windows.push({ line, end: windowEnd });
      else unparsed.push(line);
      continue;
    }
    for (const d of parsed.dates) dates.add(d);
    // First stated time wins; a later disagreeing line leaves it as-is rather
    // than inventing a blend.
    if (startTime === null && parsed.start) {
      startTime = parsed.start;
      endTime = parsed.end;
    }
  }

  // A window that closes before the panel's first event day is a ballot or
  // registration period (Kallang Countdown 2027 Draws, 2026-12-01: "Fireworks
  // Viewing Deck: Now till 15 Dec 2026" above "The Kallang Pass: 31 Dec 2026")
  // — it cannot be the event's run, so it adds no days and is not a format gap.
  // One that reaches an event day might BE the run, so it stays unrecognised.
  const firstDay = [...dates].sort()[0];
  for (const w of windows) {
    if (firstDay && w.end < firstDay) {
      console.log(
        `[sportshub] calendar line read as a pre-event window, not event days: "${w.line}"`,
      );
    } else {
      unparsed.push(w.line);
    }
  }

  if (dates.size === 0) {
    recordStructureWarning({
      source: SOURCE,
      selector: "calendar row date text",
      detail: "no date parsed from the calendar row — date FORMAT changed",
      sample: lines.join(" | ").slice(0, 300),
    });
    return null;
  }

  // Some lines parsed and some did not: the panel is still readable, but a
  // format we do not cover has appeared. Report it WITHOUT discarding the days
  // we did read — partial data beats none, as long as the gap is visible.
  if (unparsed.length > 0) {
    recordStructureWarning({
      source: SOURCE,
      selector: "calendar row date text",
      detail: `${unparsed.length} of ${lines.length} date line(s) unrecognised — new format`,
      sample: unparsed.join(" | ").slice(0, 300),
    });
  }

  const sorted = [...dates].sort();
  let laterEnds: Map<string, string> | undefined;

  // Clock row: <li> with icon-clock, e.g. "10AM - 8PM" or "11AM till 9PM" (Cheers to 2027,
  // 2026-12-25). Only consulted when the date lines carried no inline time.
  if (startTime === null) {
    const clockItem = items.find((li) => /icon-clock/i.test(li));
    if (clockItem) {
      const text = stripTags(clockItem);
      const m = text.match(
        /(\d{1,2}(?::\d{2})?\s*[ap]\.?m\.?)\s*(?:-|–|—|to|till)\s*(\d{1,2}(?::\d{2})?\s*[ap]\.?m\.?)/i,
      );
      if (m) {
        startTime = parseClock(m[1]);
        endTime = parseClock(m[2]);
        laterEnds = readLaterEnds(text, sorted);
      }
    }
  }

  const contiguous = sorted.every((d, i) => {
    if (i === 0) return true;
    const prev = DateTime.fromISO(sorted[i - 1], { zone: SGT }).plus({ days: 1 });
    return prev.toFormat("yyyy-MM-dd") === d;
  });

  return { dates: sorted, startTime, endTime, ...(laterEnds && { laterEnds }), contiguous };
}
