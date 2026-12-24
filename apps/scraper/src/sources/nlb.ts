import { fetchJsonRecorded } from "../lib/fetch/fetch-recorded.js";
import { pauseBetweenPages } from "../lib/fetch/page-pause.js";
import { reportPageCap, reportPageFailed } from "../lib/health/budget-cap.js";
import { recordListingFailure } from "../lib/health/listing-failure.js";
import { reportMissingFields } from "../lib/health/missing-fields.js";
import { recordStructureWarning } from "../lib/health/structure-warnings.js";
import { defineSource, type PartlyCollected } from "../lib/run/source-run.js";
import { htmlToText } from "../lib/fetch/html-utils.js";
import type { ScraperEvent } from "@sg-today/types";

const API_URL = "https://www.nlb.gov.sg/main/api/Event/EventFilter";
const PAGE_SIZE = 20;
/**
 * Of one month. A guard, not a sample: January 2027 had 291 events, 15 pages, on 2026-12-22, and
 * the 10 pages read until then ended at 22 January (#262).
 */
const MAX_PAGES = 40;

interface NLBEventType {
  code?: string;
  name?: string;
}

interface NLBLocation {
  venue?: string;
  address?: string;
}

interface NLBEventDate {
  startDateTime?: string;
  endDateTime?: string;
}

interface NLBResult {
  eventId?: string;
  link?: string;
  title?: string;
  summary?: string;
  description?: string;
  bannerImageUrl?: string;
  isFree?: boolean;
  isOnline?: boolean;
  branchName?: string;
  location?: NLBLocation;
  nlbEventType?: NLBEventType;
  eventDate?: NLBEventDate;
}

interface NLBResponse {
  Total?: number;
  Offset?: number;
  hasNextPage?: boolean;
  Results?: NLBResult[];
  /** How the call went. */
  Message?: string | null;
}

/** Append +08:00 to a naive datetime string like "2026-04-04T11:10:00" */
export function toSGT(dateTimeStr: string): string {
  // If it already has a timezone offset or Z, return as-is
  if (/[Zz]$|[+-]\d{2}:\d{2}$/.test(dateTimeStr)) return dateTimeStr;
  return `${dateTimeStr}+08:00`;
}

async function fetchPage(
  fromDate: string,
  toDate: string,
  offset: number,
): Promise<NLBResponse | null> {
  const page = await fetchJsonRecorded<NLBResponse>("nlb", API_URL, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json",
    },
    body: JSON.stringify({
      offset,
      pageSize: PAGE_SIZE,
      ascending: true,
      isOnline: false,
      filter: {
        Persona: "",
        FromDate: fromDate,
        ToDate: toDate,
      },
    }),
    record: recordListingFailure,
    notJson: {
      selector: "events API JSON",
      detail: "listing answered 200 with a body that is not JSON",
    },
  });
  if (page.ok) {
    const { Results, Total, Message } = page.body ?? {};
    const isList = Array.isArray(Results);
    if (isList && Results.length > 0) return page.body;
    // Both recorded answers carry this message. A failed call may leave its total
    // at zero as well, so without events any other message counts as a failure.
    const succeeded = Message == null || Message === "API call success";
    if ((isList || Total === 0) && succeeded) return page.body;
    const detail = "listing answered 200 without Results";
    const sample = `offset=${offset} (${fromDate}–${toDate})${Message ? `: ${Message}` : ""}`;
    console.error(`[nlb] ${detail}: ${sample}`);
    recordStructureWarning({ source: "nlb", selector: "Results", detail, url: API_URL, sample });
    return null;
  }
  if (page.status) {
    console.warn(`[nlb] HTTP ${page.status} for offset=${offset} (${fromDate}–${toDate})`);
  } else if (page.notJson) {
    console.error(
      `[nlb] offset=${offset} answered 200 with a body that is not JSON: ${page.error}`,
    );
  } else {
    console.error(`[nlb] Fetch error at offset=${offset}: ${page.error}`);
  }
  return null;
}

export function getMonthRange(year: number, month: number): { fromDate: string; toDate: string } {
  const fromDate = `${year}-${String(month).padStart(2, "0")}-01`;
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const toDate = `${year}-${String(month).padStart(2, "0")}-${String(lastDay).padStart(2, "0")}`;
  return { fromDate, toDate };
}

async function scrapeMonth(
  fromDate: string,
  toDate: string,
  listed: NLBResult[],
  seen: Set<string>,
  inserts: ScraperEvent[],
): Promise<void> {
  console.log(`[nlb] Fetching ${fromDate} to ${toDate}`);
  const month = { source: "nlb", url: API_URL, of: fromDate.slice(0, 7) };
  let total: number | null = null;

  for (let page = 0; ; page++) {
    const offset = page * PAGE_SIZE;
    const data = await fetchPage(fromDate, toDate, offset);

    if (!data) {
      reportPageFailed({ ...month, read: page, total });
      break;
    }
    if (!Array.isArray(data.Results)) break;
    total = data.Total === undefined ? null : Math.ceil(data.Total / PAGE_SIZE);

    const results = data.Results;
    console.log(`[nlb] offset=${offset}: ${results.length} events (total=${data.Total ?? "?"})`);

    listed.push(...results);
    for (const item of results) {
      const eventId = item.eventId;
      const start = item.eventDate?.startDateTime;
      if (!eventId || !item.title || !start) continue; // `reportMissingFields` names it.
      if (seen.has(eventId)) continue;
      seen.add(eventId);

      const title = item.title.trim();

      const rawDescription = item.description
        ? htmlToText(item.description).slice(0, 500)
        : item.summary
          ? htmlToText(item.summary).slice(0, 500)
          : null;

      const endTime = item.eventDate?.endDateTime ? toSGT(item.eventDate.endDateTime) : null;

      const imageUrl = item.bannerImageUrl || null;
      const sourceUrl = item.link || null;

      const typeHint = item.nlbEventType?.name ?? "";
      const venueHint = item.branchName ?? item.location?.venue ?? "";

      // Prepend venue info to description so it shows on the card
      const venueDesc = venueHint
        ? `📍 ${venueHint}${rawDescription ? ` — ${rawDescription}` : ""}`
        : rawDescription;

      inserts.push({
        title,
        description: venueDesc,
        start_time: toSGT(start),
        end_time: endTime,
        _categoryHint: `${typeHint} ${venueHint}`,
        is_free: item.isFree ?? true,
        is_sold_out: false,
        ticket_url: sourceUrl,
        image_url: imageUrl,
        source: "nlb",
        raw_date_text: start,
        source_id: eventId,
        source_url: sourceUrl,
      } satisfies ScraperEvent);
    }

    const saysMore = data.Total === undefined || data.Total > offset + results.length;
    if (data.hasNextPage == null && saysMore) {
      const detail =
        "a page has no usable hasNextPage, so the run cannot tell whether the month has " +
        "more and stopped there";
      const sample = `offset=${offset} of ${data.Total ?? "?"} (${fromDate}–${toDate})`;
      console.error(`[nlb] ${detail}: ${sample}`);
      recordStructureWarning({
        source: "nlb",
        selector: "hasNextPage",
        detail,
        url: API_URL,
        sample,
      });
    }
    if (!data.hasNextPage) break;
    const read = page + 1;
    if (read === MAX_PAGES) {
      // The page itself says that there is more, whatever its total says.
      reportPageCap({ ...month, read, total: total !== null && total > read ? total : null });
      break;
    }
    await pauseBetweenPages();
  }
}

export const scrapeNLB = defineSource({
  source: "nlb",
  listing: "partial",
  collect: collectNLB,
});

async function collectNLB(): Promise<PartlyCollected | null> {
  const listed: NLBResult[] = [];
  const seen = new Set<string>();
  const inserts: ScraperEvent[] = [];

  const now = new Date();
  const currentYear = now.getUTCFullYear();
  const currentMonth = now.getUTCMonth() + 1; // 1-based

  // Fetch current month
  const current = getMonthRange(currentYear, currentMonth);
  await scrapeMonth(current.fromDate, current.toDate, listed, seen, inserts);

  // Fetch next month for coverage
  const nextMonth = currentMonth === 12 ? 1 : currentMonth + 1;
  const nextYear = currentMonth === 12 ? currentYear + 1 : currentYear;
  const next = getMonthRange(nextYear, nextMonth);
  await scrapeMonth(next.fromDate, next.toDate, listed, seen, inserts);

  console.log(`[nlb] Total unique events collected: ${inserts.length}`);
  reportMissingFields({
    source: "nlb",
    list: "Results",
    url: API_URL,
    events: listed,
    fields: {
      eventId: (e) => e.eventId,
      title: (e) => e.title,
      "eventDate.startDateTime": (e) => e.eventDate?.startDateTime,
    },
    nameOf: (e) => e.title ?? e.eventId,
  });

  if (inserts.length === 0) {
    return null;
  }

  return { events: inserts };
}
