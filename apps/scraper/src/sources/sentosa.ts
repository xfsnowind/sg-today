import { categorizeEvent } from "../lib/categorize.js";
import { upsertEvents } from "../lib/upsert.js";
import type { EventInsert } from "@sg-today/types";

const APIM_URL = "https://apim.sentosa.com.sg/event/v1/eventlisting";
const APIM_KEY = "26789059376f45f887c4ecea04fab146";
const BASE_URL = "https://www.sentosa.com.sg";

interface SentosaLocation {
  name: string;
}

interface SentosaCategory {
  name: string;
}

interface SentosaEvent {
  id: string;
  eventName: string;
  imageUrl: string;
  startDate: string;
  endDate: string;
  description: string;
  locations: SentosaLocation[];
  categories: SentosaCategory[];
  detailPageUrl: string;
}

interface SentosaResponse {
  code: number;
  success: boolean;
  data: {
    resultCount: number;
    events: SentosaEvent[];
  };
}

function stripHtml(html: string): string {
  return html
    .replace(/<[^>]+>/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&nbsp;/g, " ")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\s{2,}/g, " ")
    .trim();
}

function parseSentosaDate(raw: string): string {
  // "2026-04-01T00:00:00" — treat as SGT (+08:00)
  if (!raw) return new Date().toISOString();
  try {
    const d = new Date(`${raw}+08:00`);
    if (!isNaN(d.getTime())) return d.toISOString();
  } catch {
    // ignore
  }
  return new Date().toISOString();
}

async function fetchMonthEvents(month: number): Promise<SentosaEvent[]> {
  try {
    const res = await fetch(APIM_URL, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Ocp-Apim-Subscription-Key": APIM_KEY,
      },
      body: JSON.stringify({
        pageNumber: 1,
        pageSize: 9,
        language: "en",
        month,
        featuredEventID: "",
      }),
    });

    if (!res.ok) {
      console.warn(`[sentosa] HTTP ${res.status} for month ${month}`);
      return [];
    }

    const data = (await res.json()) as SentosaResponse;
    if (!data.success || !data.data?.events) {
      console.warn(`[sentosa] Unexpected response for month ${month}:`, data.code);
      return [];
    }

    console.log(
      `[sentosa] Month ${month}: ${data.data.events.length} events (total: ${data.data.resultCount})`,
    );
    return data.data.events;
  } catch (err) {
    console.error(`[sentosa] Fetch error for month ${month}: ${err}`);
    return [];
  }
}

export async function scrapeSentosa(): Promise<{
  found: number;
  created: number;
  updated: number;
}> {
  const now = new Date();
  const currentMonth = now.getMonth() + 1; // 1-12
  const nextMonth = currentMonth === 12 ? 1 : currentMonth + 1;

  const [currentEvents, nextEvents] = await Promise.all([
    fetchMonthEvents(currentMonth),
    fetchMonthEvents(nextMonth),
  ]);

  // Deduplicate by id across both months
  const seen = new Set<string>();
  const allEvents: SentosaEvent[] = [];

  for (const ev of [...currentEvents, ...nextEvents]) {
    if (!ev.id || seen.has(ev.id)) continue;
    seen.add(ev.id);
    allEvents.push(ev);
  }

  if (allEvents.length === 0) {
    console.log("[sentosa] No events found");
    return { found: 0, created: 0, updated: 0 };
  }

  const inserts: EventInsert[] = allEvents.map((ev) => {
    const rawDescription = stripHtml(ev.description ?? "").slice(0, 500) || null;
    const descLower = (ev.description ?? "").toLowerCase();
    const isFree = descLower.includes("free") || descLower.includes("complimentary");

    const sourceUrl = ev.detailPageUrl
      ? `${BASE_URL}${ev.detailPageUrl.startsWith("/") ? "" : "/"}${ev.detailPageUrl}`
      : null;

    const venueHint = ev.locations?.[0]?.name ?? "";
    const categoryHint = ev.categories?.[0]?.name ?? "";
    const categoryText = [ev.eventName, rawDescription, venueHint, categoryHint]
      .filter(Boolean)
      .join(" ");

    return {
      title: ev.eventName,
      description: rawDescription,
      start_time: parseSentosaDate(ev.startDate),
      end_time: ev.endDate ? parseSentosaDate(ev.endDate) : null,
      category: categorizeEvent(ev.eventName, categoryText),
      is_free: isFree,
      is_sold_out: false,
      ticket_url: sourceUrl,
      image_url: ev.imageUrl || null,
      source: "sentosa",
      source_id: ev.id,
      source_url: sourceUrl,
    } satisfies EventInsert;
  });

  console.log(`[sentosa] Total events collected: ${inserts.length}`);

  const { created, updated } = await upsertEvents(inserts);
  return { found: inserts.length, created, updated };
}
