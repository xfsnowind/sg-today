/**
 * What a SISTIC page means where its schedule is written in a form that the parsers do not read, or
 * read only in part (#868). Each form stood on a page on 2026-12-25. It is written here in one that
 * they do read, and any other page is left as it is.
 */
import { MONTH_MAP } from "../dates/date-utils.js";
import { MONTH, readRange, WEEKDAY } from "../dates/schedule-parser.js";
import { fromSGTWallClock, weekdayOf } from "../dates/sgt-time.js";
import { recordStructureWarning } from "../health/structure-warnings.js";
import {
  type DateSpan,
  DATED,
  DATED_REMARK,
  extractWeekdaysFromDaysPart,
  readPureLines,
  WEEKLY,
  WEEKLY_REMARK,
} from "../occurrences/occurrence-text-parser.js";
import { type SisticDetailResponse, textLines } from "./sistic-detail.js";

const TIME = String.raw`\d{1,2}(?:[.:]\d{2})?\s*[ap]m`;
const TIMES = String.raw`${TIME}(?:\s*(?:,|&|-|–|to)\s*${TIME})*`;
const DAYS = String.raw`${WEEKDAY}(?:\s*(?:,|&|and|-|–|to)\s*${WEEKDAY})*`;
const AND = String.raw`\s*(?:&amp;|&)\s*`;
const isOnly = (form: string) => new RegExp(String.raw`^\s*(?:${form})\s*$`, "i");

/** "10.am" for 10am (letsgoeast). */
const DOT_BEFORE_AM = /(\d{1,2})\.(?=\s?[ap]m\b)/gi;

/** "1PM - 3PM & 4PM & 6PM" (lite_potterypainting1). */
const RANGE_AND_TWO_TIMES = new RegExp(
  String.raw`(${TIME}\s*-\s*${TIME}${AND}${TIME})${AND}(${TIME})(?!\s*(?:&|,|-|–|to\b))`,
  "gi",
);

/**
 * The last two times are a range too when the page is taken down at the second: SISTIC does that when
 * the last show ends.
 */
function spellRanges(notes: string, { publish_end_date_time }: SisticDetailResponse): string {
  const down = fromSGTWallClock(publish_end_date_time ?? "");
  const isEnd = (time: string) =>
    [down.toFormat("ha"), down.toFormat("h.mma"), down.toFormat("h:mma")]
      .map((its) => its.toLowerCase())
      .includes(time.toLowerCase().replace(/\s/g, ""));
  return notes.replace(RANGE_AND_TWO_TIMES, (written, times: string, last: string) =>
    down.isValid && isEnd(last) ? `${times} - ${last}` : written,
  );
}

const DAY_WITHOUT_YEAR = new RegExp(
  String.raw`\b(${WEEKDAY}),?\s+(\d{1,2})\s+(${MONTH})\b(?!\s+\d)`,
  "gi",
);

/**
 * "Sun, 28 Jan" at the end of a run until Sunday 28 February (sa0227): the 28th of January is a
 * Thursday. It is the last day of the run when that has its weekday and its number, and the month as
 * written has not. The digest says so.
 */
function spellLastDay(notes: string, id: string, { startDate, endDate }: DateSpan): string {
  if (!startDate || !endDate) return notes;
  const last = fromSGTWallClock(endDate);
  return notes.replace(DAY_WITHOUT_YEAR, (written, name: string, day: string, month: string) => {
    const [weekday] = extractWeekdaysFromDaysPart(name);
    const inYear = (year: string) =>
      weekdayOf(
        [
          year,
          String(MONTH_MAP[month.slice(0, 3).toLowerCase()] + 1).padStart(2, "0"),
          day.padStart(2, "0"),
        ].join("-"),
      );
    const fits = [startDate, endDate].some((its) => inYear(its.slice(0, 4)) === weekday);
    if (fits || last.day !== Number(day) || weekdayOf(endDate) !== weekday) return written;
    recordStructureWarning({
      source: "sistic",
      selector: "weekday of another month",
      detail:
        `${id}: "${written}" is read as the last day of its run, ${endDate}, ` +
        `because ${day} ${month} is no ${name}`,
      subject: id,
      kind: "unwritten",
    });
    return `${name}, ${day} ${last.toFormat("LLL")}`;
  });
}

/** "Doors open 1 hour before show start" (piece0127): it moves no show. */
const DOORS = /^\s*doors?\s+(?:will\s+)?opens?\s.*\bbefore\b[^\d]*$/i;

/** A line that can be more than the title of a show: a day, a time, a price, or where to go. */
const IS_NO_TITLE = new RegExp(
  String.raw`\d|\b(?:${WEEKDAY}|${MONTH})\b` +
    String.raw`|\b(?:box\s+office|tickets?|sales?|doors?|regist\w+|check|clos\w+|cancel\w+|postpon\w+|no|not)\b`,
  "i",
);
const isDated = (line: string) => readPureLines(line, DATED, DATED_REMARK).whole;
const isWeekly = (line: string) => readPureLines(line, WEEKLY, WEEKLY_REMARK).whole;

/**
 * The dated lines of a schedule in which each has the title of its show above it (1724160). A line
 * that has no date right below it is no title, whatever it says: "Called off".
 */
function withoutTitles(lines: string[]): string[] {
  const dated = lines.filter(isDated);
  const isTitle = (line: string, i: number) =>
    !IS_NO_TITLE.test(line) && i + 1 < lines.length && isDated(lines[i + 1]);
  const isOfTitles =
    dated.length > 1 && lines.every((line, i) => isDated(line) || isTitle(line, i));
  return isOfTitles ? dated : lines;
}

/** `event_date` with its lost line breaks: "From 6 Mar 2027Mon", "11.30amSat & Sun", "SunFrom". */
function dateLines(eventDate: string): string[] {
  const broken = eventDate.replace(
    /(?<=\b20\d{2}|\d\s?[ap]m)(?=[A-Z][a-z])|(?<=[a-z])(?=From\b)/g,
    "<br>",
  );
  return textLines(broken);
}

const HEADING = isOnly(
  String.raw`(?:performances?|shows?|from\s+\d{1,2}\s+${MONTH}(?:\s+\d{4})?)\s*:?`,
);
const EVERY = isOnly(String.raw`(every\s+${DAYS})`);
const EVERY_IN_MONTHS = isOnly(
  String.raw`(every\s+${DAYS}),?\s+(?:from\s+)?(${MONTH}(?:\s*[-–]\s*${MONTH})?\s+\d{4})`,
);
const HOUR_OF_MONTHS = isOnly(String.raw`from\s+${MONTH}[^:]*:\s*(${TIMES})`);
const ONLY_TIMES = isOnly(TIMES);
const BLOCKED = /^\s*blocked[\s-]*out\s+dates?\s*:\s*/i;
/** "Sat & Sun: 26 Dec - 27 Dec". */
const DAYS_AND_DATES = isOnly(
  String.raw`(${DAYS})\s*:\s*(\d{1,2})\s+(${MONTH})\s*[-–]\s*(\d{1,2})\s+(${MONTH})`,
);

/** Such a line with its year and `hour`, "Sat & Sun (26 Dec - 27 Dec 2026): 2pm", when the run has it. */
function withYear(
  line: string,
  hour: string,
  { startDate = "", endDate = "" }: DateSpan,
): string[] {
  const [, days, day1, month1, day2, month2] = DAYS_AND_DATES.exec(line)!;
  const [first, last] = [
    { month: month1, day: day1 },
    { month: month2, day: day2 },
  ].map(({ month, day }) => ({
    month: MONTH_MAP[month.slice(0, 3).toLowerCase()],
    day: Number(day),
  }));
  const years = [startDate, endDate].map((day) => Number(day.slice(0, 4)));
  const year = years.find((its) => {
    const range = readRange({ year: null, ...first }, { year: its, ...last }, line);
    return range && range.end >= startDate && range.start <= endDate;
  });
  return year ? [`${days} (${day1} ${month1} - ${day2} ${month2} ${year}): ${hour}`] : [];
}

/**
 * The schedule of a page that has it in `event_date`, or a part of it there and the rest in the notes:
 *
 * | event_date | notes | |
 * | --- | --- | --- |
 * | the weekdays with their times | none | nila0327 |
 * | "Every Sat & Sun", "From Oct - Dec 2026: 2pm" | the days | cruise0227 |
 * | "Every Wed & Thu, from Jan - Jun 2027" | the times, and the days without | chinatown2027 |
 */
function scheduleOfBoth(eventDate: string, notes: string[], run: DateSpan): string[] {
  const lines = dateLines(eventDate);
  const weekly = lines.filter(isWeekly);
  if (notes.length === 0) {
    const isAll = lines.every((line) => isWeekly(line) || HEADING.test(line));
    return isAll ? weekly : notes;
  }
  const [first = "", second = ""] = lines;
  const hour = EVERY.test(first) && lines.length === 2 ? HOUR_OF_MONTHS.exec(second)?.[1] : null;
  if (hour && notes.every((line) => DAYS_AND_DATES.test(line))) {
    return notes.flatMap((line) => withYear(line, hour, run));
  }
  const [, every, months] = (lines.length === 1 && EVERY_IN_MONTHS.exec(first)) || [];
  const [times, ...rest] = notes;
  if (every && ONLY_TIMES.test(times) && rest.every((line) => BLOCKED.test(line))) {
    const off = rest.map((line) => line.replace(BLOCKED, "No sessions on "));
    return [`${months} Schedule`, `${every}: ${times}`, ...off];
  }
  return notes;
}

/** The page with its schedule in a form that is read. `run` is that of the listing. */
export function spellSchedule(
  id: string,
  detail: SisticDetailResponse,
  run: DateSpan,
): SisticDetailResponse {
  const written = detail.event_date_notes ?? "";
  const notes = spellLastDay(spellRanges(written.replace(DOT_BEFORE_AM, "$1"), detail), id, run);
  const lines = textLines(notes);
  const spelled = scheduleOfBoth(
    detail.event_date ?? "",
    withoutTitles(lines.filter((line) => !DOORS.test(line))),
    run,
  );
  if (spelled.join("\n") === lines.join("\n")) {
    return notes === written ? detail : { ...detail, event_date_notes: notes };
  }
  return { ...detail, event_date_notes: spelled.map((line) => `<p>${line}</p>`).join("") };
}
