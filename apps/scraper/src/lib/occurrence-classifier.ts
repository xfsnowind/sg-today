const NO_TIME_SOURCES = new Set(["esplanade", "natgallery", "sportshub", "visitsg", "onepa"]);

function isMidnightUtc(dateStr: string): boolean {
  const d = new Date(dateStr);
  return d.getUTCHours() === 0 && d.getUTCMinutes() === 0;
}

const DAY =
  "(?:mon(?:day)?|tue(?:sday)?|wed(?:nesday)?|thu(?:rsday)?|fri(?:day)?|sat(?:urday)?|sun(?:day)?)";
const DAYS_PLURAL = "(?:mondays|tuesdays|wednesdays|thursdays|fridays|saturdays|sundays)";
const WORD_NTH = "(?:first|second|third|fourth|last|1st|2nd|3rd|4th|\\d+(?:st|nd|rd|th))";

const RE_EVERY_DAY = new RegExp(
  `every\\s+(?:${WORD_NTH}\\s+(?:and\\s+${WORD_NTH}\\s+)?)?${DAY}`,
  "i",
);
const RE_PLURAL_DAY = new RegExp(DAYS_PLURAL, "i");
const RE_NTH_DAY = new RegExp(`${WORD_NTH}\\s+(?:and\\s+${WORD_NTH}\\s+)?${DAY}`, "i");
const RE_DAY_RANGE = new RegExp(`${DAY}s?\\s*(?:to|-)\\s*${DAY}`, "i");
const RE_CLOSED_DAY = new RegExp(`closed\\s+(?:on\\s+)?${DAY}`, "i");
const RE_EXCLUDING = /excluding|except\s+(?:on|for)/i;
const RE_OF_THE_MONTH = /of\s+(?:the|every|each)\s+month/i;
const RE_SISTIC_RANGE = /(\w{3}),\s+(\d{1,2}\s+\w{3})\s+-\s+(\w{3}),\s+(\d{1,2}\s+\w{3})\s+\d{4}/;

// Daily exhibitions: date range + operating hours only, no weekday specificity.
// These are DAILY_RANGE events, NOT recurring — they don't need occurrences.
const RE_DAILY_EXHIBITION = /(?:daily|ongoing|coming soon)/i;
// Operating hours on their own line (multiline flag): e.g. "9.00am - 9.00pm"
const RE_OPERATING_HOURS_LINE =
  /^\d{1,2}[.:]\d{2}\s*(?:am|pm)\s*[-–&]\s*\d{1,2}[.:]\d{2}\s*(?:am|pm)$/im;

export interface ClassifierInput {
  source: string;
  start_time: string;
  end_time?: string | null;
  raw_date_text?: string | null;
}

export function shouldGenerateOccurrences(event: ClassifierInput): boolean {
  const text = event.raw_date_text ?? "";

  // Check recurring-text signals first — these take priority even for
  // no-time sources with midnight-UTC timestamps.
  if (RE_EVERY_DAY.test(text)) return true;
  if (RE_PLURAL_DAY.test(text)) return true;
  if (RE_NTH_DAY.test(text)) return true;
  if (RE_DAY_RANGE.test(text)) return true;
  if (RE_CLOSED_DAY.test(text)) return true;
  if (RE_EXCLUDING.test(text)) return true;
  if (RE_OF_THE_MONTH.test(text)) return true;

  // Daily exhibitions: "Daily", "Ongoing", "Coming soon", or a date range
  // with operating hours on its own line (GBTB pattern). These run every day
  // within the range and don't need individual occurrence records.
  if (RE_DAILY_EXHIBITION.test(text)) return false;
  if (RE_OPERATING_HOURS_LINE.test(text)) return false;

  const sisticRange = text.match(RE_SISTIC_RANGE);
  if (sisticRange && sisticRange[2] !== sisticRange[4]) return true;

  if (event.end_time) {
    const span = new Date(event.end_time).getTime() - new Date(event.start_time).getTime();
    if (span / 86400000 > 14) return true;
  }

  // No-time sources with midnight UTC and no recurring signals are
  // long-running exhibitions — skip occurrence generation.
  if (NO_TIME_SOURCES.has(event.source) && isMidnightUtc(event.start_time)) return false;

  return false;
}
