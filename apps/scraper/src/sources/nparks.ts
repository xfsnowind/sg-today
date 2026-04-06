import { categorizeEvent } from "../lib/categorize.js";
import { upsertEvents } from "../lib/upsert.js";
import { MONTH_MAP } from "../lib/date-utils.js";
import type { EventInsert } from "@sg-today/types";

const BASE_URL = "https://www.nparks.gov.sg";
const API_URL = `${BASE_URL}/visit/events/EventList/`;
const MAX_PAGES = 5;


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
  return title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 120);
}

async function fetchPage(page: number): Promise<string> {
  const body = new URLSearchParams({
    searchQuery: "",
    DateFrom: "",
    DateTo: "",
    DateType: "time-anytime",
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
  const raw = await res.text();
  // Response may be JSON-encoded HTML string — unescape it
  try {
    const parsed = JSON.parse(raw);
    if (typeof parsed === "string") return parsed;
    return raw;
  } catch {
    return raw;
  }
}

function parseEventCards(html: string): EventInsert[] {
  const inserts: EventInsert[] = [];
  const wrapperCount = (html.match(/card-wrapper/gi) || []).length;
  const titleCount = (html.match(/event-card-title/gi) || []).length;
  console.log(
    `[nparks] HTML length: ${html.length}, wrappers: ${wrapperCount}, titles: ${titleCount}`,
  );
  // Debug: show first title match area
  const firstTitle = html.indexOf("event-card-title");
  if (firstTitle > -1) {
    console.log(`[nparks] First title context: ${html.slice(firstTitle, firstTitle + 200)}`);
  }

  // Find all event-card-title links — each represents one event
  const titleRegex = /event-card-title[^>]*href="([^"]+)"[^>]*title="([^"]*)"[^>]*>/gi;
  const dateRegex = /event-card-particular[^>]*>([^<]+(?:<br\s*\/?>([^<]+))?)/gi;
  const imgRegex = /event-card[^>]*>[\s\S]*?<img[^>]*src="([^"]+)"/gi;
  const freeRegex = /<span[^>]*>Free<\/span>/gi;

  // Check for non-ASCII quotes
  const q = html.charAt(html.indexOf("event-card-title") - 1);
  console.log(`[nparks] Quote before event-card-title: charCode=${q.charCodeAt(0)} char='${q}'`);

  // Replace curly/special quotes with straight quotes
  const cleanHtml = html
    .replace(/[\u201C\u201D\u201E\u201F\u2033\u2036]/g, '"')
    .replace(/[\u2018\u2019\u201A\u201B\u2032\u2035]/g, "'");

  // Use indexOf to find all event cards
  const links: { href: string; title: string; context: string }[] = [];
  let searchFrom = 0;
  while (true) {
    const idx = cleanHtml.indexOf("event-card-title", searchFrom);
    if (idx === -1) break;
    searchFrom = idx + 20;

    const start = Math.max(0, idx - 1200); // image is ~913 chars before title in NParks cards
    const end = Math.min(cleanHtml.length, idx + 500);
    const context = cleanHtml.slice(start, end);

    // Use a very loose match
    const hrefMatch = context.match(/href=.([^"'\s>]+)/);
    const titleMatch = context.match(/title=.([^"'>]+)/);
    if (hrefMatch && titleMatch && titleMatch[1].length > 3) {
      links.push({ href: hrefMatch[1], title: titleMatch[1], context });
    } else {
      console.log(`[nparks] Failed to match in context: href=${!!hrefMatch} title=${!!titleMatch}`);
      if (!hrefMatch) console.log(`[nparks] No href near: ${context.slice(0, 100)}`);
    }
  }
  console.log(`[nparks] Found ${links.length} events via indexOf`);

  for (const link of links) {
    const wrapper = link.context;
    const href = link.href;
    const title = link.title.trim();
    if (!title) continue;

    const sourceUrl = href.startsWith("http")
      ? href
      : `${BASE_URL}${href.startsWith("/") ? "" : "/"}${href}`;
    const sourceId = slugFromPath(href, title);

    // Image
    const imgMatch = wrapper.match(/<img[^>]+src="([^"]+)"/i);
    const rawSrc = imgMatch ? imgMatch[1] : "";
    const imageUrl = rawSrc
      ? rawSrc.startsWith("http")
        ? rawSrc
        : `${BASE_URL}${rawSrc.startsWith("/") ? "" : "/"}${rawSrc}`
      : null;

    // Date: event-card-particular — the element may contain date + time on separate lines:
    //   "Sat, 04 Apr 2026\n09:00AM - 10:00AM"
    const dateBlockMatch = wrapper.match(/event-card-particular[^>]*>([\s\S]*?)(?:<\/|$)/i);
    const dateBlockRaw = dateBlockMatch ? dateBlockMatch[1] : "";
    // Strip inner tags and normalise whitespace to a single string we can search
    const dateBlockText = dateBlockRaw
      .replace(/<[^>]+>/g, " ")
      .replace(/\s+/g, " ")
      .trim();

    // Extract just the date portion (first part, before any time)
    const dateText = dateBlockText.split(/\s{2,}|\n/)[0].trim() || dateBlockText;
    const [startTime, endTime] = dateText
      ? parseDateRange(dateText)
      : [new Date().toISOString(), null];

    // Extract daily opening/closing times from "09:00AM - 06:00PM"
    const timeRangeMatch = dateBlockText.match(/(\d{1,2}:\d{2})\s*(AM|PM)\s*[-–]\s*(\d{1,2}:\d{2})\s*(AM|PM)/i);
    const singleTimeMatch = !timeRangeMatch ? dateBlockText.match(/(\d{1,2}:\d{2})\s*(AM|PM)/i) : null;

    let resolvedStartTime = startTime;
    let resolvedEndTime = endTime;

    if (timeRangeMatch && startTime) {
      // Parse opening time
      const [, openHHMM, openMer, closeHHMM, closeMer] = timeRangeMatch;
      const parseTime = (hhmm: string, mer: string) => {
        const [hh, mm] = hhmm.split(":").map(Number);
        let h = hh;
        if (mer.toUpperCase() === "PM" && h !== 12) h += 12;
        if (mer.toUpperCase() === "AM" && h === 12) h = 0;
        return { h, m: mm };
      };
      const open = parseTime(openHHMM, openMer);
      const close = parseTime(closeHHMM, closeMer);

      // Start: series start DATE + daily opening TIME
      const sObj = new Date(startTime);
      resolvedStartTime = `${sObj.getUTCFullYear()}-${String(sObj.getUTCMonth() + 1).padStart(2, "0")}-${String(sObj.getUTCDate()).padStart(2, "0")}T${String(open.h).padStart(2, "0")}:${String(open.m).padStart(2, "0")}:00+08:00`;

      // End: series end DATE + daily closing TIME (if endTime exists)
      if (endTime) {
        const eObj = new Date(endTime);
        resolvedEndTime = `${eObj.getUTCFullYear()}-${String(eObj.getUTCMonth() + 1).padStart(2, "0")}-${String(eObj.getUTCDate()).padStart(2, "0")}T${String(close.h).padStart(2, "0")}:${String(close.m).padStart(2, "0")}:00+08:00`;
      }
    } else if (singleTimeMatch && startTime) {
      // Single opening time, no closing
      const [, hhmm, meridiem] = singleTimeMatch;
      const [hhStr, mmStr] = hhmm.split(":");
      let hours = parseInt(hhStr, 10);
      const minutes = parseInt(mmStr, 10);
      if (meridiem.toUpperCase() === "PM" && hours !== 12) hours += 12;
      if (meridiem.toUpperCase() === "AM" && hours === 12) hours = 0;
      const dateObj = new Date(startTime);
      resolvedStartTime = `${dateObj.getUTCFullYear()}-${String(dateObj.getUTCMonth() + 1).padStart(2, "0")}-${String(dateObj.getUTCDate()).padStart(2, "0")}T${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}:00+08:00`;
    }

    // Free
    const isFree = />\s*Free\s*</i.test(wrapper);

    inserts.push({
      title,
      description: null,
      start_time: resolvedStartTime,
      end_time: resolvedEndTime,
      category: categorizeEvent(title, costText),
      is_free: isFree,
      is_sold_out: false,
      ticket_url: sourceUrl,
      image_url: imageUrl,
      source: "nparks",
      raw_date_text: dateBlockText || null,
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
