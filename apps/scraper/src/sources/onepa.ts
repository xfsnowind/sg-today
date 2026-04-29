import { categorizeEvent } from "../lib/categorize.js";
import { upsertEvents, upsertOccurrences } from "../lib/upsert.js";
import {
  parseOnePADate,
  parseOnePAEndDate,
  combineDateAndTime,
  parseRecurringWithMonthRange,
} from "../lib/handlers/onepa.js";
import { extractOnepaInlinePrices } from "../lib/handlers/onepa-price.js";
import { parseOccurrenceText } from "../lib/occurrence-text-parser.js";
import { generateOccurrences, extractTimeFromISO } from "../lib/occurrence-generator.js";
import { shouldGenerateOccurrences } from "../lib/occurrence-classifier.js";
import { supabase } from "../lib/supabase.js";
import { SGTODAY_UA } from "../lib/fetch.js";
import type { EventInsert, ScraperEvent } from "@sg-today/types";

const DETAIL_BATCH_SIZE = 5;
// Cap how many detail pages we fetch per scraper run. Covers OnePA's typical
// upcoming window (~80 events) with headroom; existing runs took ~30-60s.
const MAX_DETAIL_FETCHES = 500;

const BASE_URL = "https://www.onepa.gov.sg";
const API_URL = `${BASE_URL}/pacesapi/eventsearch/searchjson?events={KEYWORD}&aoi=&sort=new&pageSize=20&page={PAGE}`;

const KEYWORDS = ["event", "workshop", "concert", "fitness", "kids", "art"];
const MAX_PAGES_PER_KEYWORD = 3;

interface OnePAPrice {
  minPrice?: number;
  maxPrice?: number;
}

interface OnePAShare {
  image?: string;
  description?: string;
}

interface OnePAResult {
  eventId?: string;
  title?: string;
  outlet?: string;
  startDate?: string;
  sessionTime?: string;
  price?: OnePAPrice;
  productUrl?: string;
  share?: OnePAShare;
  totalVacancies?: number;
  availableVacancies?: number;
  isRegistrationOpen?: boolean;
}

interface OnePAData {
  results?: OnePAResult[];
}

interface OnePAResponse {
  success?: boolean;
  message?: string | null;
  data?: OnePAData;
}

// Date parsing functions imported from lib/handlers/onepa.ts

export async function scrapeOnePA(): Promise<{ found: number; created: number; updated: number }> {
  const seen = new Set<string>();
  const inserts: ScraperEvent[] = [];

  for (const keyword of KEYWORDS) {
    for (let page = 1; page <= MAX_PAGES_PER_KEYWORD; page++) {
      const url = API_URL.replace("{KEYWORD}", encodeURIComponent(keyword)).replace(
        "{PAGE}",
        String(page),
      );

      let data: OnePAResponse;
      try {
        const res = await fetch(url, {
          headers: {
            "User-Agent": SGTODAY_UA,
            Accept: "application/json, */*",
          },
        });
        if (!res.ok) {
          console.warn(`[onepa] HTTP ${res.status} for keyword="${keyword}" page=${page}`);
          break;
        }
        data = (await res.json()) as OnePAResponse;
      } catch (err) {
        console.error(`[onepa] Fetch error for keyword="${keyword}" page=${page}: ${err}`);
        break;
      }

      const results: OnePAResult[] = data?.data?.results ?? [];

      console.log(`[onepa] keyword="${keyword}" page=${page}: ${results.length} results`);

      if (results.length === 0) break;

      for (const item of results) {
        const eventId = item.eventId;
        if (!eventId || !item.title) continue;
        if (seen.has(eventId)) continue;
        seen.add(eventId);

        // Skip junk entries (facility rentals, test events, non-events)
        const titleLower = item.title.toLowerCase();
        if (
          titleLower.includes("not event") ||
          titleLower.includes("facility rental") ||
          titleLower.includes("facility access") ||
          titleLower.includes("test event")
        ) {
          continue;
        }

        const title = item.title;
        const venueNote = item.outlet ? ` (${item.outlet})` : "";
        const rawDescription = item.share?.description ?? null;
        const description = rawDescription
          ? (rawDescription + venueNote).slice(0, 500)
          : venueNote || null;

        // Parse start date and combine with session time
        const startDateObj = item.startDate ? parseOnePADate(item.startDate) : null;
        let startTime: string;
        if (startDateObj) {
          startTime = item.sessionTime
            ? combineDateAndTime(startDateObj, item.sessionTime)
            : startDateObj.toISOString();
        } else {
          const fallbackDay = new Date();
          fallbackDay.setUTCHours(0, 0, 0, 0);
          startTime = fallbackDay.toISOString();
        }

        // end_time: use series end date + session end time
        let endTime: string | null = null;
        const endDateObj = item.startDate ? parseOnePAEndDate(item.startDate) : null;
        if (item.sessionTime) {
          const parts = item.sessionTime.split("-");
          if (parts.length === 2) {
            const endPart = parts[1].trim();
            const endMatch = endPart.match(/^(\d{1,2}):(\d{2})\s*(AM|PM)$/i);
            if (endMatch) {
              // Use series end date (if range) for end_time, otherwise start date
              const dateForEnd = endDateObj ?? startDateObj;
              if (dateForEnd) {
                endTime = combineDateAndTime(dateForEnd, endPart);
              }
            }
          }
        } else if (endDateObj) {
          // No session time but has end date — use midnight as marker
          endTime = endDateObj.toISOString();
        }

        const imageUrl = item.share?.image ?? null;
        const sourceUrl = item.productUrl
          ? item.productUrl.startsWith("http")
            ? item.productUrl
            : `${BASE_URL}${item.productUrl}`
          : null;

        // OnePA API always returns price=0 for everything, so we can't trust it.
        // Instead, detect free from title/description keywords.
        const textForFree = `${title} ${description ?? ""}`.toLowerCase();
        const isFree =
          /\bfree\b|\bno charge\b|\bcomplimentary\b|\bfoc\b/.test(textForFree) ||
          textForFree.includes("free admission") ||
          textForFree.includes("free event");

        inserts.push({
          title,
          description,
          start_time: startTime,
          end_time: endTime,
          category: categorizeEvent(title, description, isFree, "onepa"),
          is_free: isFree,
          is_sold_out:
            ((item.totalVacancies ?? 0) > 0 && item.availableVacancies === 0) ||
            item.isRegistrationOpen === false,
          ticket_url: sourceUrl,
          image_url: imageUrl,
          source: "onepa",
          raw_date_text: `${item.startDate ?? ""} ${item.sessionTime ?? ""}`.trim() || null,
          source_id: eventId,
          source_url: sourceUrl,
        } satisfies EventInsert);
      }

      // No more pages to fetch for this keyword
      if (results.length < 20) break;
    }
  }

  if (inserts.length === 0) {
    return { found: 0, created: 0, updated: 0 };
  }

  // Detail page enrichment — fetch every event's detail page. Two extractions
  // happen per page:
  //   1. Price (always) — the SPA inlines a JSON state blob with canonical
  //      "minPrice"/"maxPrice" pairs. The list API always returns price=0 so
  //      this is the only trustworthy signal. min===0 && max===0 means free.
  //   2. Date/time (multi-day only) — events spanning > 7 days often have
  //      their real schedule in a "Date & Time:" prose field, e.g. "Every
  //      Thursday, April to June 2026 | 7:30 PM - 8:30 PM".
  const isMultiDay = (e: ScraperEvent): boolean => {
    if (!e.end_time) return false;
    const days = (new Date(e.end_time).getTime() - new Date(e.start_time).getTime()) / 86400000;
    return days > 7;
  };

  const toEnrich = inserts.filter((e) => e.source_url != null).slice(0, MAX_DETAIL_FETCHES);

  if (toEnrich.length > 0) {
    console.log(
      `[onepa] Fetching detail pages for ${toEnrich.length} events (price + multi-day date)...`,
    );

    for (let i = 0; i < toEnrich.length; i += DETAIL_BATCH_SIZE) {
      const batch = toEnrich.slice(i, i + DETAIL_BATCH_SIZE);
      await Promise.allSettled(
        batch.map(async (event) => {
          if (!event.source_url) return;
          try {
            const res = await fetch(event.source_url, {
              headers: { "User-Agent": SGTODAY_UA },
            });
            if (!res.ok) return;
            const html = await res.text();

            // 1. Price extraction (always). Inline JSON minPrice/maxPrice is
            // the source of truth — overrides the list API price=0 and the
            // title/description regex used at insert time.
            const price = extractOnepaInlinePrices(html);
            if (price) {
              event.price_min = price.min;
              event.price_max = price.max;
              event.currency = "SGD";
              event.is_free = price.min === 0 && price.max === 0;
            }

            // 2. Date/time extraction (multi-day only).
            if (isMultiDay(event)) {
              const dtMatch =
                html.match(/Date\s*&amp;\s*Time[:\s]*([^<]+)/i) ||
                html.match(/Date\s*&\s*Time[:\s]*([^<]+)/i);
              if (dtMatch) {
                const dateTimeText = dtMatch[1]
                  .replace(/Location:.*/i, "")
                  .replace(/Description:.*/i, "")
                  .trim();

                const recurring = parseRecurringWithMonthRange(dateTimeText);
                if (recurring?.start && recurring?.date) {
                  event.start_time = `${recurring.date}T${recurring.start}:00+08:00`;
                  if (recurring.end && recurring.endDate) {
                    event.end_time = `${recurring.endDate}T${recurring.end}:00+08:00`;
                  }
                  event.raw_date_text = dateTimeText;
                  console.log(
                    `[onepa] Enriched "${event.title?.slice(0, 40)}" → ${event.start_time} (${dateTimeText.slice(0, 60)})`,
                  );
                }
              }
            }
          } catch {
            // ignore individual fetch failures
          }
        }),
      );
    }
  }

  // DeepSeek fallback for remaining multi-day events that detail page didn't resolve
  if (process.env.DEEPSEEK_API_KEY) {
    const stillMultiDay = inserts.filter((e) => {
      if (!e.end_time) return false;
      const days = (new Date(e.end_time).getTime() - new Date(e.start_time).getTime()) / 86400000;
      return days > 7;
    });

    if (stillMultiDay.length > 0) {
      console.log(
        `[onepa] Checking ${stillMultiDay.length} remaining multi-day events with DeepSeek...`,
      );
      const { callDeepSeek } = await import("../lib/deepseek.js");

      for (const event of stillMultiDay.slice(0, 10)) {
        try {
          const rawText = `${event.title}. Schedule: ${event.raw_date_text ?? ""}. ${(event.description ?? "").slice(0, 200)}`;
          const ds = await callDeepSeek("onepa", rawText);
          if (ds && ds.confidence >= 80 && ds.extracted.start_date) {
            const newStart = ds.extracted.start_time
              ? `${ds.extracted.start_date}T${ds.extracted.start_time}:00+08:00`
              : event.start_time;
            event.start_time = newStart;
            console.log(`[onepa] DeepSeek: "${event.title.slice(0, 40)}" → ${newStart}`);
          }
        } catch {
          /* skip */
        }
      }
    }
  }

  // Generate occurrences for recurring events
  for (const event of inserts) {
    if (
      shouldGenerateOccurrences({
        source: event.source,
        start_time: event.start_time,
        end_time: event.end_time,
        raw_date_text: event.raw_date_text,
      })
    ) {
      const scheduleText = event.raw_date_text ?? "";
      event.is_recurring = true;
      event.recurrence_pattern = scheduleText;

      const parsed = parseOccurrenceText(scheduleText, scheduleText);
      if (parsed?.occurrences) {
        event._pendingOccurrences = parsed.occurrences;
      } else if (parsed?.weekdays) {
        const startDate = parsed.startDate ?? new Date(event.start_time).toISOString().slice(0, 10);
        const endDate =
          parsed.endDate ??
          (event.end_time ? new Date(event.end_time).toISOString().slice(0, 10) : startDate);
        const occs = generateOccurrences({
          startDate,
          endDate,
          weekdays: parsed.weekdays,
          startTime: parsed.startTime ?? extractTimeFromISO(event.start_time) ?? undefined,
          endTime: parsed.endTime ?? extractTimeFromISO(event.end_time) ?? undefined,
        });
        if (occs.length > 0) {
          event._pendingOccurrences = occs;
        }
      }
    }
  }

  const { created, updated } = await upsertEvents(inserts);

  // Persist occurrences for recurring events
  for (const ev of inserts) {
    const pending = ev._pendingOccurrences;
    if (pending?.length && ev.source_id) {
      const { data } = await supabase
        .from("events")
        .select("id")
        .eq("source", "onepa")
        .eq("source_id", ev.source_id)
        .single();
      if (data?.id) {
        await upsertOccurrences(data.id, pending);
      }
    }
  }

  return { found: inserts.length, created, updated };
}
