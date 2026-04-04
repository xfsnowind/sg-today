import { categorizeEvent } from "../lib/categorize.js";
import { upsertEvents } from "../lib/upsert.js";
import type { EventInsert } from "@sg-today/types";

const BASE_URL = "https://www.nparks.gov.sg";
const API_URL = `${BASE_URL}/visit/events/EventList/`;
const MAX_PAGES = 5;

const MONTH_MAP: Record<string, number> = {
  jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5,
  jul: 6, aug: 7, sep: 8, oct: 9, nov: 10, dec: 11,
};

function parseDateRange(raw: string): [string, string | null] {
  const now = new Date().toISOString();
  // Format: "Sat, 19 Jul 2025 - Mon, 01 Jun 2026"
  const rangeMatch = raw.match(
    /(\d{1,2})\s+([A-Za-z]{3})\s+(\d{4})\s*[-\u2013]\s*(?:\w+,\s*)?(\d{1,2})\s+([A-Za-z]{3})\s+(\d{4})/,
  );
  if (rangeMatch) {
    const [, startDay, startMonStr, startYear, endDay, endMonStr, endYear] = rangeMatch;
    const startMon = MONTH_MAP[startMonStr.toLowerCase()];
    const endMon = MONTH_MAP[endMonStr.toLowerCase()];
    if (startMon !== undefined && endMon !== undefined) {
      const start = new Date(Date.UTC(parseInt(startYear, 10), startMon, parseInt(startDay, 10)));
      const end = new Date(Date.UTC(parseInt(endYear, 10), endMon, parseInt(endDay, 10)));
      if (!isNaN(start.getTime()) && !isNaN(end.getTime())) {
        return [start.toISOString(), end.toISOString()];
      }
    }
  }

  // Single date: "Sat, 19 Jul 2025"
  const singleMatch = raw.match(/(\d{1,2})\s+([A-Za-z]{3})\s+(\d{4})/);
  if (singleMatch) {
    const [, day, monStr, year] = singleMatch;
    const mon = MONTH_MAP[monStr.toLowerCase()];
    if (mon !== undefined) {
      const d = new Date(Date.UTC(parseInt(year, 10), mon, parseInt(day, 10)));
      if (!isNaN(d.getTime())) return [d.toISOString(), null];
    }
  }

  return [now, null];
}

function extractText(html: string): string {
  return html
    .replace(/<[^>]+>/g, " ")
    .replace(/\s{2,}/g, " ")
    .trim();
}

function slugFromPath(href: string, title: string): string {
  try {
    const parts = href.split("/").filter(Boolean);
    const last = parts.pop();
    if (last && last.length > 2) return last.slice(0, 120);
  } catch {
    // ignore
  }
  return title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 120);
}

async function fetchPage(page: number): Promise<string> {
  const body = new URLSearchParams({
    searchQuery: "",
    DateFrom: "",
    DateTo: "",
    DateType: "upcoming",
    FreePrice: "false",
    SelectedOpenRegistration: "false",
    currentPage: String(page),
  });

  const res = await fetch(API_URL, {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      "X-SF-ANTIFORGERY-REQUEST": "1",
      "User-Agent":
        "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36",
      Accept: "text/html, */*",
      Referer: `${BASE_URL}/visit/events`,
    },
    body: body.toString(),
  });

  if (!res.ok) {
    throw new Error(`HTTP ${res.status}`);
  }
  return res.text();
}

function parseEventCards(html: string): EventInsert[] {
  const inserts: EventInsert[] = [];

  // Match each event-card block
  const cardRegex = /<div[^>]*class="[^"]*event-card[^"]*"[^>]*>([\s\S]*?)(?=<div[^>]*class="[^"]*event-card[^"]*"|$)/gi;
  let cardMatch: RegExpExecArray | null;

  while ((cardMatch = cardRegex.exec(html)) !== null) {
    const card = cardMatch[1];

    // Title and link: <a ... class="event-card-title" ... href="..." title="...">Title</a>
    const linkMatch = card.match(
      /<a[^>]+class="[^"]*event-card-title[^"]*"[^>]+href="([^"]+)"[^>]*(?:title="([^"]*)")?[^>]*>([\s\S]*?)<\/a>/i,
    );
    if (!linkMatch) continue;

    const href = linkMatch[1];
    const titleAttr = linkMatch[2] ?? "";
    const titleInner = extractText(linkMatch[3]);
    const title = (titleAttr || titleInner).trim();
    if (!title) continue;

    const sourceUrl = href.startsWith("http") ? href : `${BASE_URL}${href.startsWith("/") ? "" : "/"}${href}`;
    const sourceId = slugFromPath(href, title);

    // Image: anywhere in card
    const imgMatch = card.match(/<img[^>]+src="([^"]+)"/i);
    const rawSrc = imgMatch ? imgMatch[1] : "";
    const imageUrl = rawSrc
      ? rawSrc.startsWith("http")
        ? rawSrc
        : `${BASE_URL}${rawSrc.startsWith("/") ? "" : "/"}${rawSrc}`
      : null;

    // Date: event-card-particular div
    const dateMatch = card.match(
      /<div[^>]*class="[^"]*event-card-particular[^"]*"[^>]*>([\s\S]*?)<\/div>/i,
    );
    const dateText = dateMatch ? extractText(dateMatch[1]) : "";
    const [startTime, endTime] = dateText ? parseDateRange(dateText) : [new Date().toISOString(), null];

    // Price: check for "Free" span in event-card-type-cost
    const costMatch = card.match(
      /<div[^>]*class="[^"]*event-card-type-cost[^"]*"[^>]*>([\s\S]*?)<\/div>/i,
    );
    const costHtml = costMatch ? costMatch[1] : "";
    const isFree = /<span[^>]*>\s*Free\s*<\/span>/i.test(costHtml);

    // Category hint: text before the span in event-card-type-cost
    const costText = extractText(costHtml.replace(/<span[^>]*>[\s\S]*?<\/span>/gi, "")).trim();

    inserts.push({
      title,
      description: null,
      start_time: startTime,
      end_time: endTime,
      category: categorizeEvent(title, costText),
      is_free: isFree,
      is_sold_out: false,
      ticket_url: sourceUrl,
      image_url: imageUrl,
      source: "nparks",
      source_id: sourceId,
      source_url: sourceUrl,
    } satisfies EventInsert);
  }

  return inserts;
}

export async function scrapeNParks(): Promise<{ found: number; created: number; updated: number }> {
  const allInserts: EventInsert[] = [];
  const seen = new Set<string>();

  for (let page = 1; page <= MAX_PAGES; page++) {
    let html: string;

    try {
      html = await fetchPage(page);
    } catch (err) {
      console.error(`[nparks] Fetch error on page ${page}: ${err}`);
      break;
    }

    // Stop if no event cards in response
    if (!/<div[^>]*class="[^"]*event-card[^"]*"/i.test(html)) {
      console.log(`[nparks] No event cards on page ${page}, stopping`);
      break;
    }

    const cards = parseEventCards(html);
    console.log(`[nparks] Page ${page}: ${cards.length} events`);

    if (cards.length === 0) break;

    for (const card of cards) {
      if (!card.source_id || seen.has(card.source_id)) continue;
      seen.add(card.source_id);
      allInserts.push(card);
    }
  }

  console.log(`[nparks] Total events collected: ${allInserts.length}`);

  if (allInserts.length === 0) {
    return { found: 0, created: 0, updated: 0 };
  }

  const { created, updated } = await upsertEvents(allInserts);
  return { found: allInserts.length, created, updated };
}
