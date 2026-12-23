import { categorizeEvent } from "../lib/category/categorize.js";
import { politeFetch } from "../lib/fetch/fetch.js";
import { recordFetchFailure } from "../lib/health/fetch-failure-stats.js";
import { recordListingFailure } from "../lib/health/listing-failure.js";
import { recordStructureWarning } from "../lib/health/structure-warnings.js";
import { upsertEvents } from "../lib/store/upsert.js";
import { stripHtmlTags } from "../lib/fetch/html-utils.js";
import { SGTODAY_UA } from "../lib/fetch/fetch.js";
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
  try {
    const res = await politeFetch(API_URL, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
        "User-Agent": SGTODAY_UA,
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
    });

    if (!res.ok) {
      console.warn(`[nlb] HTTP ${res.status} for offset=${offset} (${fromDate}–${toDate})`);
      recordListingFailure({ source: "nlb", url: API_URL, status: res.status });
      return null;
    }

    return (await res.json()) as NLBResponse;
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    // Body.json() throws SyntaxError only when the body arrived but is not
    // JSON (a WAF or maintenance page): a parse break, not an access failure.
    if (err instanceof SyntaxError) {
      console.error(`[nlb] offset=${offset} answered 200 with a body that is not JSON: ${message}`);
      recordStructureWarning({
        source: "nlb",
        selector: "events API JSON",
        detail: "listing answered 200 with a body that is not JSON",
        url: API_URL,
        sample: message,
      });
      return null;
    }
    console.error(`[nlb] Fetch error at offset=${offset}: ${message}`);
    recordFetchFailure({ source: "nlb", url: API_URL, error: message });
    return null;
  }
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
