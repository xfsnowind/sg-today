import type { ScraperEvent } from "@sg-today/types";
import { fetchTextRecorded } from "../fetch/fetch-recorded.js";
import { pauseBetweenPages } from "../fetch/page-pause.js";
import { reportCutShort } from "../health/budget-cap.js";
import {
  type FetchFailure,
  isRefusal,
  recordSweepFailures,
} from "../health/fetch-failure-stats.js";
import { extractEventJsonLd, type JsonLdEvent } from "./jsonld-extractor.js";

const ACCEPT =
  "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8";
const TIMEOUT_MS = 10_000;
/** Less is a small clock skew (a DST boundary, a timezone name against an offset). */
const OVERRIDE_THRESHOLD_MINUTES = 30;

/** A line of the digest. The health history counts its days by both. */
type Line = { selector: string; detail: string };

interface EventPages {
  source: string;
  /** The listing, which the digest links. */
  url: string;
  /** The events whose pages a run asks for, of those that have one. It reports the rest. */
  within: <T>(listed: readonly T[]) => T[];
  /** Between two pages, for a site that refuses the usual pace. */
  pauseMs?: number;
  /** So many pages in a row without an answer end the reading. */
  maxUnanswered?: number;
  /** What the digest says when it ended early: `read` is "3 of 19", `why` "the site refused one". */
  cutShort: (read: string, why: string) => Line;
  /** For what else the source reads on a page that answered. `ld` is null without an Event. */
  onPage?: (ev: ScraperEvent, ld: JsonLdEvent | null, html: string) => void;
}

/**
 * Gives each event the start and the end of the schema.org Event on its own page, when that starts
 * half an hour or more away from the listing's start. The pages are asked for one after another.
 * An event whose page fails, or does not parse, keeps its times. The failures are judged together
 * at the end (`recordSweepFailures`), and a refusal ends the reading.
 */
export async function overrideFromDetailJsonLd(
  events: readonly ScraperEvent[],
  { source, url, within, pauseMs, maxUnanswered, cutShort, onPage }: EventPages,
  fetchFn?: typeof fetch,
): Promise<{ asked: number; failed: number; corrected: number }> {
  const listed = events.flatMap((ev) => (ev.source_url ? [{ ev, page: ev.source_url }] : []));
  const toRead = within(listed);
  const asked: string[] = [];
  const failed: Array<Omit<FetchFailure, "count">> = [];
  let corrected = 0;
  let unanswered = 0;
  let stopped: string | null = null;
  for (const { ev, page } of toRead) {
    if (asked.length > 0) await pauseBetweenPages(pauseMs);
    asked.push(page);
    const answer = await fetchTextRecorded(
      source,
      page,
      {
        headers: { Accept: ACCEPT },
        timeoutMs: TIMEOUT_MS,
        record: (failure) => failed.push(failure),
      },
      fetchFn,
    );
    if (answer.ok) {
      unanswered = 0;
      try {
        const ld = extractEventJsonLd(answer.body);
        onPage?.(ev, ld, answer.body);
        if (takeTimes(ev, ld)) corrected++;
      } catch {
        // Best-effort: skip a page whose JSON-LD will not parse.
      }
      continue;
    }
    unanswered = answer.status === undefined ? unanswered + 1 : 0;
    if (isRefusal(answer.status)) stopped = "the site refused one";
    else if (unanswered === maxUnanswered) stopped = `${unanswered} in a row got no answer`;
    if (stopped) break;
  }
  recordSweepFailures(failed, new Set(asked).size, { fewEscalate: stopped !== null });
  if (stopped) {
    const read = `${asked.length - failed.length} of ${toRead.length}`;
    reportCutShort({ source, ...cutShort(read, stopped), url });
  }
  return { asked: asked.length, failed: failed.length, corrected };
}

/** Whether the page gives `ev` another start, which it then has. */
function takeTimes(ev: ScraperEvent, ld: JsonLdEvent | null): boolean {
  if (!ld?.startDate) return false;
  const start = new Date(String(ld.startDate));
  const minutesOff = Math.abs(start.getTime() - new Date(ev.start_time).getTime()) / 60_000;
  if (Number.isNaN(minutesOff) || minutesOff < OVERRIDE_THRESHOLD_MINUTES) return false;
  ev.start_time = start.toISOString();
  if (ld.endDate) {
    const end = new Date(String(ld.endDate));
    if (!Number.isNaN(end.getTime())) ev.end_time = end.toISOString();
  }
  return true;
}
