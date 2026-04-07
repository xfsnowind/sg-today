/** Shared month abbreviation mapping (jan=0, dec=11) */
export const MONTH_MAP: Record<string, number> = {
  jan: 0,
  feb: 1,
  mar: 2,
  apr: 3,
  may: 4,
  jun: 5,
  jul: 6,
  aug: 7,
  sep: 8,
  oct: 9,
  nov: 10,
  dec: 11,
};

/**
 * Parse a date string like "30 Nov 2022" or "Wed, 30 Nov 2022" into ISO string.
 * Returns null on failure.
 */
export function parseDayMonthYear(raw: string): string | null {
  const stripped = raw.replace(/^[A-Za-z]+,\s*/, "").trim();
  const match = stripped.match(/^(\d{1,2})\s+([A-Za-z]+)\s+(\d{4})$/);
  if (!match) return null;
  const [, day, mon, year] = match;
  const mi = MONTH_MAP[mon.slice(0, 3).toLowerCase()];
  if (mi === undefined) return null;
  const d = new Date(Date.UTC(parseInt(year, 10), mi, parseInt(day, 10)));
  return isNaN(d.getTime()) ? null : d.toISOString();
}

/**
 * Parse a time string like "2pm", "10.30AM", "7:30pm" into "HH:MM".
 * Returns the FIRST time match found in the text.
 */
export function parseTimeToHHMM(text: string): string | null {
  const pattern = /(\d{1,2})(?:[.:](\d{2}))?\s*(am|pm)/gi;
  const m = pattern.exec(text);
  if (!m) return null;
  let hours = parseInt(m[1], 10);
  const minutes = m[2] ? parseInt(m[2], 10) : 0;
  const meridiem = m[3].toLowerCase();
  if (meridiem === "pm" && hours !== 12) hours += 12;
  if (meridiem === "am" && hours === 12) hours = 0;
  return `${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}`;
}

/**
 * Parse a time range like "8PM to 10.30PM" or "11AM - 6PM".
 * Returns { start, end } in HH:MM or null.
 */
export function parseTimeRange(text: string): { start: string; end: string } | null {
  const rangePattern =
    /(\d{1,2}(?:[.:]\d{2})?\s*(?:am|pm))\s*(?:to|-|–)\s*(\d{1,2}(?:[.:]\d{2})?\s*(?:am|pm))/i;
  const m = rangePattern.exec(text);
  if (!m) return null;
  const start = parseTimeToHHMM(m[1]);
  const end = parseTimeToHHMM(m[2]);
  if (start && end && start !== end) return { start, end };
  return null;
}
