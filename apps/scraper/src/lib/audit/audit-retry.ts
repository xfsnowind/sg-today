/**
 * The decisions of Phase 4 of `/sg-today-event-audit`: does a page confirm the
 * stored date, what does it charge, and what may the retry put in place of the
 * Phase 2 verdict. `scripts/list-retry-candidates.ts` makes the list and
 * `scripts/agent-retry-comprehensive.ts` works through it, with the browser,
 * the two ticket APIs and the files.
 */
import { MONTH_MAP } from "../dates/date-utils.js";
import { dayDiff, sgtDate } from "../dates/sgt-time.js";

// ---------------------------------------------------------------------------
// Data shapes
// ---------------------------------------------------------------------------

/** The Phase 2 verdict that sends a row to Phase 4, per field. */
export type RetryReason =
  | "dt:unverifiable"
  | "dt:fetch_failed"
  | "occ:occurrence_unverifiable"
  | "occ:occurrence_empty"
  | "px:price_unverifiable";

export interface RetryCandidate {
  event_id: string;
  title: string;
  source: string;
  source_url: string | null;
  datetime_issue?: string;
  occurrence_issue?: string;
  price_issue?: string;
  retry_reasons: RetryReason[];
}

/** What Phase 4 reads of a row of `tmp/audit-merged.json`. */
export interface MergedRow {
  event_id: string;
  title: string;
  source: string;
  source_url: string | null;
  stored_start: string | null;
  is_recurring: boolean;
  stored_occurrences?: unknown[];
  stored_price_min: number | null;
  stored_price_max: number | null;
  stored_is_free: boolean;
  datetime_issue: string;
  occurrence_issue: string;
  price_issue: string;
}

/**
 * One row of `tmp/audit-result-retry.json`, which `scripts/merge-retry.ts`
 * folds in. The outcome holds no `wrong_*` value: a retry that cannot confirm
 * a stored value leaves it unverifiable and never calls it wrong.
 */
export interface RetryResult {
  event_id: string;
  retry_outcome: {
    datetime_issue?: "correct" | "permanently_unverifiable";
    occurrence_issue?: "occurrence_empty" | "permanently_unverifiable";
    price_issue?: "price_correct" | "is_free_mismatch" | "permanently_unverifiable";
  };
  /** Observed values only, never a placeholder. */
  actual_start?: string | null;
  actual_price_min?: number;
  actual_price_max?: number;
  actual_is_free?: boolean;
  notes: string;
}

/** What a rendered page holds, as the script in the page collects it. */
export interface PageSignals {
  jsonldEvents: Array<{
    startDate?: string | null;
    endDate?: string | null;
    subEvent?: Array<{ startDate?: string | null }>;
  }>;
  jsonldOffers: Array<{ price?: number | string | null }>;
  inlineDates: string[];
  labelMatches: string[];
  dateRanges: string[];
  dailyMarkers: boolean;
  freeAdmissionMarker: boolean;
  bodyPrices: number[];
  bodyText: string;
}

/** What a page or a ticket API said about one event. */
export interface SourceProbeResult {
  /** The SGT day it named: the stored one if a page confirmed it. */
  matchedDate?: string;
  /** Offers at 0, or "Free admission". */
  freeSignal?: boolean;
  priceMin?: number;
  priceMax?: number;
  /** For the notes of the verdict. */
  reason: string;
}

// ---------------------------------------------------------------------------
// Which candidates to try
// ---------------------------------------------------------------------------

/** `source` is a source id, or `!id` for every other source. A slice is the i-th of `total` parts. */
export function selectCandidates(
  all: RetryCandidate[],
  source: string | null,
  slice: { index: number; total: number } | null,
): RetryCandidate[] {
  return all
    .filter((c) => {
      if (!source) return true;
      return source.startsWith("!") ? c.source !== source.slice(1) : c.source === source;
    })
    .filter((_, i) => !slice || i % slice.total === slice.index);
}

// Hosts that never expose event metadata extractable by audit tooling.
const SKIP_HOSTS = /(facebook\.com|instagram\.com|tiktok\.com|youtube\.com)/i;

// STB media-release pages cite announcement dates, not event dates.
const STB_MEDIA_RELEASE_PATH = /\/about-stb\/media-publications\//i;

/** Why no probe can answer for this address, or null when one is worth making. */
export function skipReason(url: string | null): string | null {
  if (!url) return "no_source_url";
  if (SKIP_HOSTS.test(url)) return "social URL — no event metadata";
  if (STB_MEDIA_RELEASE_PATH.test(url))
    return "STB media-release — body cites announcement, not event date";
  return null;
}

// ---------------------------------------------------------------------------
// Does the page confirm the stored date?
// ---------------------------------------------------------------------------

const DAILY_WINDOW_DAYS = 90;

/** The SGT day of whatever date text a page or an API gives. Throws when `Date` cannot read it. */
export function sgtDayOf(text: string): string {
  return sgtDate(new Date(text).toISOString());
}

const MONTH_NAME =
  /^(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)$/i;

/** 0-11 for a whole month name, long or short, so that "10 Marina Boulevard" is no day in March. */
function monthOf(word: string): number | undefined {
  return MONTH_NAME.test(word) ? MONTH_MAP[word.slice(0, 3).toLowerCase()] : undefined;
}

const isoDay = (year: string | number, month: number, day: string) =>
  new Date(Date.UTC(Number(year), month, Number(day))).toISOString().slice(0, 10);

/** "DD Mon YYYY" / "DD Month YYYY", or "DD Mon" in `fallbackYear`. */
export function parseDayMonYear(s: string, fallbackYear?: number): string | null {
  const explicit = s.match(/(\d{1,2})\s+([A-Za-z]+)\s+(\d{4})/);
  if (explicit) {
    const month = monthOf(explicit[2]);
    return month === undefined ? null : isoDay(explicit[3], month, explicit[1]);
  }
  const bare = fallbackYear !== undefined && s.match(/(\d{1,2})\s+([A-Za-z]+)(?!\s*\d)/);
  if (!bare) return null;
  const month = monthOf(bare[2]);
  return month === undefined ? null : isoDay(fallbackYear, month, bare[1]);
}

/** Why the page confirms an event on `day` (SGT, `YYYY-MM-DD`), or null. */
type DateCheck = (page: PageSignals, day: string, today: string) => string | null;

/** Per event: its start, a run that covers both the stored day and today, one of its sessions. */
function jsonLdEvent(page: PageSignals, day: string | null, today: string): string | null {
  for (const ev of page.jsonldEvents) {
    if (!ev.startDate) continue;
    const start = sgtDayOf(ev.startDate);
    if (start === day) return "JSON-LD Event.startDate matches DB SGT";
    if (ev.endDate && day) {
      const end = sgtDayOf(ev.endDate);
      if (start <= day && day <= end && start <= today && today <= end)
        return `JSON-LD range ${start}..${end} covers DB and today`;
    }
    for (const session of ev.subEvent ?? []) {
      if (session.startDate && sgtDayOf(session.startDate) === day)
        return "JSON-LD subEvent[] session matches DB";
    }
  }
  return null;
}

/** "30 Apr – 3 May 2026", "21 Aug 2026 - 27 Sep 2026". */
const festivalRange: DateCheck = (page, day) => {
  for (const range of page.dateRanges) {
    const m = range.match(
      /(\d{1,2})\s+(\w{3,9})(?:\s+(\d{4}))?\s*[-–—to]+\s*(\d{1,2})\s+(\w{3,9})\s+(\d{4})/i,
    );
    if (!m) continue;
    const endMonth = monthOf(m[5]);
    const startMonth = monthOf(m[2]);
    if (endMonth === undefined || startMonth === undefined) continue;
    const start = isoDay(m[3] ?? m[6], startMonth, m[1]);
    const end = isoDay(m[6], endMonth, m[4]);
    if (day >= start && day <= end) return `festival range "${range}" covers DB`;
  }
  return null;
};

const dailyMarker: DateCheck = (page, day, today) =>
  page.dailyMarkers && Math.abs(dayDiff(day, today)) <= DAILY_WINDOW_DAYS
    ? "Daily/Ongoing marker + DB within ±90d of today"
    : null;

/**
 * Any "DD Mon YYYY" in the text, for pages without JSON-LD Event metadata (gbtb
 * detail pages, singaporen.sg festival landings, eventbrite shells). A "27 May"
 * without a year is read in the stored year: a page mostly covers one calendar
 * year.
 */
const inlineDate: DateCheck = (page, day) => {
  const year = Number(day.slice(0, 4));
  const found = page.inlineDates.find((text) => parseDayMonYear(text, year) === day);
  return found === undefined ? null : `body inline date "${found}" matches DB SGT`;
};

/** "Mon DD, YYYY" / "Mon DD YYYY" / "Mon DD", which `inlineDate` does not read. */
const monthFirstDate: DateCheck = (page, day) => {
  const [year, month, date] = day.split("-").map(Number);
  const short = Object.keys(MONTH_MAP)[month - 1];
  const monthDay = `${short[0].toUpperCase()}${short.slice(1)} ${date}`;
  const found = [`${monthDay}, ${year}`, `${monthDay} ${year}`, monthDay].find((text) =>
    page.bodyText.includes(text),
  );
  return found === undefined ? null : `body text contains "${found}" matching DB SGT`;
};

/** As some CMSes render a `<time datetime=…>`. */
const isoDate: DateCheck = (page, day) =>
  page.bodyText.includes(day) ? `DB SGT date ${day} appears verbatim in body text` : null;

/** "DD/MM/YYYY" or "DD-MM-YYYY", with or without the leading zeros. */
const numericDate: DateCheck = (page, day) => {
  const [year, month, date] = day.split("-");
  const forms = [
    `${date}/${month}/${year}`,
    `${date}-${month}-${year}`,
    `${Number(date)}/${Number(month)}/${year}`,
    `${Number(date)}-${Number(month)}-${year}`,
  ];
  return forms.some((text) => page.bodyText.includes(text))
    ? "DB SGT date appears as numeric DD/MM/YYYY in body"
    : null;
};

/** After the JSON-LD, the first of these that confirms the day gives the note. */
const TEXT_CHECKS: readonly DateCheck[] = [
  festivalRange,
  dailyMarker,
  inlineDate,
  monthFirstDate,
  isoDate,
  numericDate,
];

/**
 * Why the page confirms the stored day, or null when nothing on it does. It
 * never says that the day is wrong.
 */
export function dateEvidence(page: PageSignals, day: string | null, today: string): string | null {
  const structured = jsonLdEvent(page, day, today);
  if (structured || !day) return structured;
  for (const check of TEXT_CHECKS) {
    const evidence = check(page, day, today);
    if (evidence) return evidence;
  }
  return null;
}

/** The page's price: its JSON-LD offers, else a free-admission phrase, else the amounts in the text. */
export function pricesFrom(
  page: PageSignals,
): Pick<SourceProbeResult, "priceMin" | "priceMax" | "freeSignal"> {
  const offers = numericPrices(page.jsonldOffers.map((o) => o.price));
  if (offers.length > 0) return priceRange(offers);
  if (page.freeAdmissionMarker) return { freeSignal: true };
  if (page.bodyPrices.length > 0) {
    return { priceMin: Math.min(...page.bodyPrices), priceMax: Math.max(...page.bodyPrices) };
  }
  return {};
}

/** The prices that are numbers, or text that starts with one. */
export function numericPrices(prices: Array<number | string | null | undefined>): number[] {
  return prices
    .map((p) => (typeof p === "string" ? parseFloat(p) : p))
    .filter((p): p is number => typeof p === "number" && !isNaN(p));
}

/** Lowest and highest of the tiers. All at 0 is a free event. */
export function priceRange(
  tiers: number[],
): Pick<SourceProbeResult, "priceMin" | "priceMax" | "freeSignal"> {
  const priceMin = Math.min(...tiers);
  const priceMax = Math.max(...tiers);
  return { priceMin, priceMax, ...(priceMin === 0 && priceMax === 0 && { freeSignal: true }) };
}

// ---------------------------------------------------------------------------
// The verdict
// ---------------------------------------------------------------------------

const PRICE_TOLERANCE_SGD = 1;

const asks = (c: RetryCandidate, field: "dt" | "occ" | "px") =>
  c.retry_reasons.some((r) => r.startsWith(`${field}:`));

export function classifyRetry(
  candidate: RetryCandidate,
  db: MergedRow,
  probe: SourceProbeResult,
): RetryResult {
  const out: RetryResult = { event_id: candidate.event_id, retry_outcome: {}, notes: probe.reason };

  if (asks(candidate, "dt")) {
    const day = db.stored_start && sgtDayOf(db.stored_start);
    if (probe.matchedDate && probe.matchedDate === day) {
      out.retry_outcome.datetime_issue = "correct";
      out.actual_start = db.stored_start;
    } else {
      out.retry_outcome.datetime_issue = "permanently_unverifiable";
      out.actual_start = null;
    }
  }

  if (asks(candidate, "px")) {
    out.retry_outcome.price_issue = priceOutcome(db, probe);
    if (out.retry_outcome.price_issue === "is_free_mismatch") {
      out.actual_is_free = true;
      out.actual_price_min = 0;
      out.actual_price_max = 0;
    }
  }

  const occ = occurrenceRetryOutcome(candidate, db);
  if (occ) out.retry_outcome.occurrence_issue = occ;

  return out;
}

function priceOutcome(
  db: MergedRow,
  probe: SourceProbeResult,
): NonNullable<RetryResult["retry_outcome"]["price_issue"]> {
  if (probe.freeSignal) return db.stored_is_free ? "price_correct" : "is_free_mismatch";
  if (probe.priceMin !== undefined && probe.priceMax !== undefined) {
    const near = (stored: number | null, seen: number) =>
      stored !== null && Math.abs(seen - stored) <= PRICE_TOLERANCE_SGD;
    return near(db.stored_price_min, probe.priceMin) && near(db.stored_price_max, probe.priceMax)
      ? "price_correct"
      : "permanently_unverifiable";
  }
  // Absence-of-fee = free convention (Meetup / visitsg public-holiday pages)
  return db.stored_is_free && db.stored_price_min === null && db.stored_price_max === null
    ? "price_correct"
    : "permanently_unverifiable";
}

// A Phase 2 occurrence_empty verdict stays critical even when the merged row
// disagrees; only an unverifiable occurrence is re-sorted here.
function occurrenceRetryOutcome(
  candidate: RetryCandidate,
  db: MergedRow,
): RetryResult["retry_outcome"]["occurrence_issue"] {
  if (candidate.retry_reasons.includes("occ:occurrence_empty")) return "occurrence_empty";
  if (!asks(candidate, "occ")) return undefined;
  return db.is_recurring && (db.stored_occurrences?.length ?? 0) === 0
    ? "occurrence_empty"
    : "permanently_unverifiable";
}

/** The result for an address that is not worth a probe (`skipReason`). */
export function skippedResult(candidate: RetryCandidate, db: MergedRow, why: string): RetryResult {
  const out: RetryResult = {
    event_id: candidate.event_id,
    retry_outcome: {},
    notes: `skipped: ${why}`,
  };
  if (asks(candidate, "dt")) {
    out.retry_outcome.datetime_issue = "permanently_unverifiable";
    out.actual_start = null;
  }
  if (asks(candidate, "px")) out.retry_outcome.price_issue = "permanently_unverifiable";
  const occ = occurrenceRetryOutcome(candidate, db);
  if (occ) out.retry_outcome.occurrence_issue = occ;
  return out;
}

export function countOutcomes(results: RetryResult[]) {
  const count = (test: (o: RetryResult["retry_outcome"]) => boolean) =>
    results.filter((r) => test(r.retry_outcome)).length;
  return {
    dt_correct: count((o) => o.datetime_issue === "correct"),
    dt_perm: count((o) => o.datetime_issue === "permanently_unverifiable"),
    px_correct: count((o) => o.price_issue === "price_correct"),
    px_is_free_mismatch: count((o) => o.price_issue === "is_free_mismatch"),
    px_perm: count((o) => o.price_issue === "permanently_unverifiable"),
    occ_empty: count((o) => o.occurrence_issue === "occurrence_empty"),
    occ_perm: count((o) => o.occurrence_issue === "permanently_unverifiable"),
  };
}
