/**
 * The one way the date backstop and the occurrence backstop get a DeepSeek date
 * answer: read `deepseek_date_cache`, ask when the text is not there, store what
 * came back. What differs between the two is a `DatePolicy`. sistic and
 * eventbrite still carry their own copy of these steps (#170).
 *
 * Whether an answer is sure enough to use is not decided here. The callers apply
 * at different confidences and report a rejected answer differently.
 */
import { formatSgtIso, type DeepSeekResponse, type OccurrenceInsert } from "@sg-today/types";
import { fromISO, SGT } from "../dates/sgt-time.js";
import { dedupedDeepSeekCall } from "../run/scrape-session-dedup.js";
import { recordAnswerCacheFailure } from "./answer-cache-failure.js";
import { answerToCache, TRUNCATED_CONFIDENCE } from "./deepseek-answer-policy.js";
import {
  getCachedDeepSeekDate,
  putCachedDeepSeekDate,
  type CachedDeepSeekDate,
  type PutCachedDeepSeekDateInput,
} from "./deepseek-cache.js";
import { recordDateCacheHit } from "./deepseek-stats.js";
import { callDeepSeekWithFailure } from "./deepseek.js";

/** What asking came to. `D` is how the caller's policy writes the dates. */
export type DateAnswer<D> =
  /** No request was made: `SKIP_DEEPSEEK`, or no API key. */
  | { kind: "skipped" }
  /** Asked, in this run or an earlier one, and there is no answer to read. */
  | { kind: "unanswered" }
  /**
   * The model answered, sure or not. `dates` is null when it named no day.
   * `response` is null when the answer comes from the cache.
   */
  | { kind: "answered"; dates: D | null; confidence: number; response: DeepSeekResponse | null };

export interface DatePolicy<D> {
  /** Which question is asked: it sets the thinking, and the digest section the cost is filed under. */
  kind: "date" | "occurrence";
  /** The `[tag]` in front of its log lines. */
  tag: string;
  /** `deepseek_date_cache.source` for a scraper source. */
  cacheKey: (source: string) => string;
  /**
   * The least confidence an answer is stored with. At 0 every answer is stored,
   * one in the wrong form (`malformed`) too: as a prompt that was cut off is.
   */
  cacheFloor: number;
  /** Does the digest count an answer from the cache? */
  countsCacheHits: boolean;
  /** Do events that ask about the same text at the same time share one request? */
  sharesRequests: boolean;
  /** The dates in an answer, or null when it names no day. */
  fromAnswer: (extracted: DeepSeekResponse["extracted"]) => D | null;
  /** The dates in a stored answer, or null when it named no day. */
  fromRow: (row: CachedDeepSeekDate) => D | null;
  /** The date columns that store them. */
  toRow: (
    dates: D | null,
  ) => Pick<PutCachedDeepSeekDateInput, "startTime" | "endTime" | "occurrenceDates">;
}

/** An event's start and end, as ISO instants. */
export interface DateSpan {
  start: string;
  end: string | null;
}

/** An event's own dates, for `processAutoFix`. */
export const DATE_POLICY: DatePolicy<DateSpan> = {
  kind: "date",
  tag: "autofix",
  cacheKey: (source) => source,
  // Above the 70 it is applied from: a shaky answer kept for CACHE_TTL_DAYS is
  // worse than asking again.
  cacheFloor: 80,
  countsCacheHits: true,
  // `applyDateAutoFix` shares the whole of `processAutoFix` instead, under the
  // same key. Sharing here too would wait for itself.
  sharesRequests: false,
  fromAnswer: ({ start_date, start_time, end_date, end_time }) =>
    start_date
      ? {
          start: formatSgtIso(start_date, start_time),
          end: end_date ? formatSgtIso(end_date, end_time) : null,
        }
      : null,
  fromRow: ({ startTime, endTime }) => (startTime ? { start: startTime, end: endTime } : null),
  toRow: (dates) => ({ startTime: dates?.start ?? null, endTime: dates?.end ?? null }),
};

/** One session of a recurring event, for `applyOccurrenceAutoFix`. */
export const OCCURRENCE_POLICY: DatePolicy<OccurrenceInsert> = {
  kind: "occurrence",
  tag: "occurrence-autofix",
  // Its own key, so that an answer rejected here (below 80) is never served to
  // the date path, which would apply it from 70.
  cacheKey: (source) => `occurrence:${source}`,
  // Everything is stored. It is applied from 80, so an answer below that buys
  // nothing, and until 2026-09-04 the 70-79 band was asked and paid for again on
  // every scrape (gbtb "Various Timings", 11,243 tokens a time).
  cacheFloor: 0,
  countsCacheHits: false,
  sharesRequests: true,
  fromAnswer: ({ start_date, start_time, end_time }) =>
    start_date ? { date: start_date, start_time, end_time } : null,
  fromRow: ({ startTime, endTime, occurrenceDates }) =>
    occurrenceDates?.[0]
      ? {
          date: occurrenceDates[0],
          start_time: sgtClockTime(startTime),
          end_time: sgtClockTime(endTime),
        }
      : null,
  // `deepseek_date_cache.start_time` is `timestamptz`, so a clock time is stored
  // as the instant on its day and read back as a clock time. Postgres accepts a
  // bare "10:00" and stores today at 10:00.
  toRow: (session) => ({
    startTime: session?.start_time ? formatSgtIso(session.date, session.start_time) : null,
    endTime: session?.end_time ? formatSgtIso(session.date, session.end_time) : null,
    occurrenceDates: session ? [session.date] : null,
  }),
};

/** An ISO instant → its SGT clock time, or null. */
function sgtClockTime(iso: string | null): string | null {
  if (!iso) return null;
  const dt = fromISO(iso);
  return dt.isValid ? dt.setZone(SGT).toFormat("HH:mm") : null;
}

/**
 * The answer about `rawText`, from the cache or from one DeepSeek call.
 *
 * `beforeStore` gets the response of a call that was answered. When it throws,
 * the answer is not stored and the next run asks again.
 *
 * A cache that cannot be read costs a call, and one that cannot be written costs
 * the next run a call. Neither costs the date, and the digest reports both.
 */
export async function askDate<D>(
  policy: DatePolicy<D>,
  source: string,
  rawText: string,
  {
    title,
    beforeStore,
  }: { title?: string; beforeStore?: (response: DeepSeekResponse) => Promise<void> } = {},
): Promise<DateAnswer<D>> {
  const cacheKey = policy.cacheKey(source);
  const warn = (step: "read" | "write", err: unknown) => {
    console.warn(
      `[${policy.tag}] deepseek_date_cache ${step} failed for ${source}, continuing:`,
      err instanceof Error ? err.message : String(err),
    );
    recordAnswerCacheFailure(source, "date", step, err);
  };

  let row: CachedDeepSeekDate | null = null;
  try {
    row = await getCachedDeepSeekDate(cacheKey, rawText);
  } catch (err) {
    warn("read", err);
  }
  if (row) {
    if (policy.countsCacheHits) recordDateCacheHit(source);
    const dates = policy.fromRow(row);
    // A row without a date is an answer too ("this prose names no single day"),
    // unless it is the marker of a prompt that was cut off at both ceilings, or
    // of an answer in the wrong form.
    return dates || row.confidence > TRUNCATED_CONFIDENCE
      ? { kind: "answered", dates, confidence: row.confidence, response: null }
      : { kind: "unanswered" };
  }

  const call = () => callDeepSeekWithFailure(source, rawText, { title, kind: policy.kind });
  const { response, failure } = await (policy.sharesRequests
    ? dedupedDeepSeekCall(cacheKey, rawText, call)
    : call());
  const dates = response && policy.fromAnswer(response.extracted);
  if (response) await beforeStore?.(response);

  // Stored whether or not the caller goes on to use it: `answerToCache` decides.
  const stored = answerToCache({
    response,
    failure: failure === "malformed" && policy.cacheFloor === 0 ? "truncated" : failure,
    floor: policy.cacheFloor,
    ...policy.toRow(dates),
  });
  if (stored) {
    try {
      await putCachedDeepSeekDate(cacheKey, rawText, stored);
    } catch (err) {
      warn("write", err);
    }
  }

  if (response) return { kind: "answered", dates, confidence: response.confidence, response };
  return { kind: failure ? "unanswered" : "skipped" };
}
