import { categorizeEvent } from "../lib/category/categorize.js";
import { fetchJsonRecorded } from "../lib/fetch/fetch-recorded.js";
import { recordListingFailure } from "../lib/health/listing-failure.js";
import { recordStructureWarning } from "../lib/health/structure-warnings.js";
import { upsertEvents } from "../lib/store/upsert.js";
import { stripHtmlTags } from "../lib/fetch/html-utils.js";
import type { ScraperEvent } from "@sg-today/types";

const API_URL = "https://www.nlb.gov.sg/main/api/Event/EventFilter";
const PAGE_SIZE = 20;
const MAX_PAGES = 10;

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

const stripHtml = stripHtmlTags;

/** Append +08:00 to a naive datetime string like "2026-04-04T11:10:00" */
export function toSGT(dateTimeStr: string): string {
  if (!dateTimeStr) return new Date().toISOString();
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
  seen: Set<string>,
  inserts: ScraperEvent[],
): Promise<void> {
  console.log(`[nlb] Fetching ${fromDate} to ${toDate}`);

  for (let page = 0; page < MAX_PAGES; page++) {
    const offset = page * PAGE_SIZE;
    const data = await fetchPage(fromDate, toDate, offset);

    if (!data || !Array.isArray(data.Results)) break;

    const results = data.Results;
    console.log(`[nlb] offset=${offset}: ${results.length} events (total=${data.Total ?? "?"})`);

    for (const item of results) {
      const eventId = item.eventId;
      if (!eventId || !item.title) continue;
      if (seen.has(eventId)) continue;
      seen.add(eventId);

      const title = item.title.trim();

      const rawDescription = item.description
        ? stripHtml(item.description).slice(0, 500)
        : item.summary
          ? stripHtml(item.summary).slice(0, 500)
          : null;

      const startTime = item.eventDate?.startDateTime
        ? toSGT(item.eventDate.startDateTime)
        : new Date().toISOString();

      const endTime = item.eventDate?.endDateTime ? toSGT(item.eventDate.endDateTime) : null;

      const imageUrl = item.bannerImageUrl || null;
      const sourceUrl = item.link || null;

      // Build categorization context from event type, branch, and title
      const typeHint = item.nlbEventType?.name ?? "";
      const venueHint = item.branchName ?? item.location?.venue ?? "";
      const categoryContext = `${typeHint} ${venueHint} ${title}`;

      // Prepend venue info to description so it shows on the card
      const venueDesc = venueHint
        ? `📍 ${venueHint}${rawDescription ? ` — ${rawDescription}` : ""}`
        : rawDescription;

      inserts.push({
        title,
        description: venueDesc,
        start_time: startTime,
        end_time: endTime,
        category: categorizeEvent(categoryContext, rawDescription, item.isFree),
        _categoryHint: `${typeHint} ${venueHint}`,
        is_free: item.isFree ?? true,
        is_sold_out: false,
        ticket_url: sourceUrl,
        image_url: imageUrl,
        source: "nlb",
        raw_date_text: item.eventDate?.startDateTime ?? null,
        source_id: eventId,
        source_url: sourceUrl,
      } satisfies ScraperEvent);
    }

    if (!data.hasNextPage) break;
  }
}

export async function scrapeNLB(): Promise<{ found: number; created: number; updated: number }> {
  const seen = new Set<string>();
  const inserts: ScraperEvent[] = [];

  const now = new Date();
  const currentYear = now.getUTCFullYear();
  const currentMonth = now.getUTCMonth() + 1; // 1-based

  // Fetch current month
  const current = getMonthRange(currentYear, currentMonth);
  await scrapeMonth(current.fromDate, current.toDate, seen, inserts);

  // Fetch next month for coverage
  const nextMonth = currentMonth === 12 ? 1 : currentMonth + 1;
  const nextYear = currentMonth === 12 ? currentYear + 1 : currentYear;
  const next = getMonthRange(nextYear, nextMonth);
  await scrapeMonth(next.fromDate, next.toDate, seen, inserts);

  console.log(`[nlb] Total unique events collected: ${inserts.length}`);

  if (inserts.length === 0) {
    return { found: 0, created: 0, updated: 0 };
  }

  const { created, updated } = await upsertEvents(inserts);
  return { found: inserts.length, created, updated };
}
