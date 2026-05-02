import { categorizeEvent } from "../lib/categorize.js";
import { upsertEvents, upsertOccurrences } from "../lib/upsert.js";
import { parseRecurringSchedule, parseMultiSessionNotes } from "../lib/schedule-parser.js";
import { parseOccurrenceText } from "../lib/occurrence-text-parser.js";
import { generateOccurrences, extractTimeFromISO } from "../lib/occurrence-generator.js";
import { shouldGenerateOccurrences } from "../lib/occurrence-classifier.js";
import { supabase } from "../lib/supabase.js";
import type { ScraperEvent } from "@sg-today/types";

const API_KEY = process.env.EVENTBRITE_API_KEY;
const SEARCH_URL = "https://www.eventbriteapi.com/v3/destination/search/";
const MEDIA_URL = "https://www.eventbriteapi.com/v3/media";
const EVENT_URL = "https://www.eventbriteapi.com/v3/events";

// Max events to enrich via description API (avoid rate limits)
const MAX_DESC_FETCHES = 20;
// Max paid events to enrich via per-event API for price recovery. The
// destination/search response often omits ticket_availability even when
// expand is requested, so we fall back to /v3/events/{id}/?expand=...
const MAX_PRICE_FETCHES = 250;
const PRICE_FETCH_BATCH = 5;

export async function fetchImageUrl(imageId: string | number): Promise<string | null> {
  try {
    const res = await fetch(`${MEDIA_URL}/${imageId}/?token=${API_KEY}`);
    if (!res.ok) return null;
    const data = await res.json();
    // Prefer the pre-signed `large` (w=1024) variant. The bare `url` field is
    // the full-resolution original (e.g. 8028×4014, ~6 MB) which blows the
    // image-proxy Photon decoder. imgix signatures cover all params, so we
    // can't downscale `url` ourselves — pick a smaller pre-signed variant.
    return (
      data.image_sizes?.large ??
      data.image_sizes?.medium ??
      data.image_sizes?.small ??
      data.url ??
      null
    );
  } catch {
    return null;
  }
}

/**
 * Fetch the full plain-text description for an Eventbrite event.
 * Returns null on failure.
 */
export async function fetchEventbriteDescription(id: string): Promise<string | null> {
  if (!API_KEY) return null;
  try {
    const res = await fetch(`${EVENT_URL}/${id}/?token=${API_KEY}`, {
      headers: { Accept: "application/json" },
    });
    if (!res.ok) return null;
    const data = await res.json();
    return data.description?.text ?? null;
  } catch {
    return null;
  }
}

/**
 * Fetch ticket_availability (price + currency) for a single Eventbrite event.
 * Used as a fallback when destination/search omits the field, which is the
 * common case for paid events even with expand requested. Returns null on
 * failure or when no price is available.
 */
export async function fetchEventbritePrice(
  id: string,
): Promise<{ min: number; max: number; currency: string; isFree: boolean } | null> {
  if (!API_KEY) return null;
  try {
    const res = await fetch(`${EVENT_URL}/${id}/?token=${API_KEY}&expand=ticket_availability`, {
      headers: { Accept: "application/json" },
    });
    if (!res.ok) return null;
    const data = await res.json();
    const ta = data.ticket_availability;
    // Per-event API surfaces a top-level `is_free` that the search endpoint
    // sometimes omits (audit 2026-05-02 found 53 events flagged paid in the
    // search response but free per the canonical per-event API).
    const apiIsFree = data.is_free === true;
    if (!ta) {
      // No ticket_availability: still useful if API explicitly says free.
      return apiIsFree ? { min: 0, max: 0, currency: "SGD", isFree: true } : null;
    }
    const minRaw = ta.minimum_ticket_price?.major_value;
    const maxRaw = ta.maximum_ticket_price?.major_value;
    const min = minRaw != null ? Number.parseFloat(minRaw) : NaN;
    const max = maxRaw != null ? Number.parseFloat(maxRaw) : NaN;
    if (!Number.isFinite(min) && !Number.isFinite(max)) {
      return apiIsFree ? { min: 0, max: 0, currency: "SGD", isFree: true } : null;
    }
    const currency =
      ta.minimum_ticket_price?.currency ?? ta.maximum_ticket_price?.currency ?? "SGD";
    const resolvedMin = Number.isFinite(min) ? min : max;
    const resolvedMax = Number.isFinite(max) ? max : min;
    // Treat min=max=0 as free even if the API didn't explicitly say so.
    const isFree = apiIsFree || (resolvedMin === 0 && resolvedMax === 0);
    return { min: resolvedMin, max: resolvedMax, currency, isFree };
  } catch {
    return null;
  }
}

export function toISOTimestamp(date: string, time: string, timezone?: string): string {
  const tz = timezone && timezone !== "" ? timezone : "Asia/Singapore";
  if (tz === "Asia/Singapore") {
    return new Date(`${date}T${time}:00+08:00`).toISOString();
  }
  const utcGuess = new Date(`${date}T${time}:00Z`);
  const fmt = new Intl.DateTimeFormat("en-US", {
    timeZone: tz,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  });
  const parts = fmt.formatToParts(utcGuess);
  const get = (t: string): string => parts.find((p) => p.type === t)?.value ?? "00";
  const tzAsIfUtc = Date.UTC(
    Number(get("year")),
    Number(get("month")) - 1,
    Number(get("day")),
    Number(get("hour")) % 24,
    Number(get("minute")),
    Number(get("second")),
  );
  const offsetMs = tzAsIfUtc - utcGuess.getTime();
  return new Date(utcGuess.getTime() - offsetMs).toISOString();
}

export function isMidnightUTC(iso: string): boolean {
  return iso.endsWith("T00:00:00.000Z");
}

export async function scrapeEventbrite(): Promise<{
  found: number;
  created: number;
  updated: number;
}> {
  if (!API_KEY) throw new Error("EVENTBRITE_API_KEY is required");

  const rawEvents: { eb: any; insert: ScraperEvent }[] = [];
  let continuation: string | null = null;
  let page = 0;
  const MAX_PAGES = 3;

  while (page < MAX_PAGES) {
    const body: Record<string, unknown> = {
      event_search: {
        dates: "current_future",
        page_size: 50,
        q: "Singapore",
        ...(continuation ? { continuation } : {}),
      },
    };

    const res = await fetch(`${SEARCH_URL}?token=${API_KEY}&expand=ticket_availability`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });

    if (!res.ok) throw new Error(`Eventbrite API error: ${res.status}`);

    const data = await res.json();
    const results: any[] = data.events?.results ?? [];
    const pagination = data.events?.pagination ?? {};

    for (const eb of results) {
      const startTime = toISOTimestamp(eb.start_date ?? "", eb.start_time ?? "00:00", eb.timezone);
      let endTime = eb.end_date
        ? toISOTimestamp(eb.end_date, eb.end_time ?? "00:00", eb.timezone)
        : null;

      // Fix: when API collapses end_date to start_date for multi-day events,
      // try extracting the actual end date from the title (e.g., "22-25 June 2026")
      const MONTH_NAMES: Record<string, string> = {
        jan: "01",
        feb: "02",
        mar: "03",
        apr: "04",
        may: "05",
        jun: "06",
        jul: "07",
        aug: "08",
        sep: "09",
        oct: "10",
        nov: "11",
        dec: "12",
        january: "01",
        february: "02",
        march: "03",
        april: "04",
        june: "06",
        july: "07",
        august: "08",
        september: "09",
        october: "10",
        november: "11",
        december: "12",
      };
      if (eb.end_date && eb.end_date === eb.start_date) {
        const titleRange = (eb.name ?? "").match(
          /(\d{1,2})\s*[-–]\s*(\d{1,2})\s+([A-Za-z]+)\s+(\d{4})/,
        );
        if (titleRange) {
          const mm = MONTH_NAMES[titleRange[3].toLowerCase()];
          if (mm) {
            const endDateStr = `${titleRange[4]}-${mm}-${titleRange[2].padStart(2, "0")}`;
            endTime = toISOTimestamp(endDateStr, eb.end_time ?? "23:59", eb.timezone);
          }
        }
      }

      // Extract price from ticket_availability. The search API doesn't
      // always populate this even with expand requested — paid events with
      // null price get a per-event API fallback below.
      const minPriceRaw = eb.ticket_availability?.minimum_ticket_price?.major_value;
      const maxPriceRaw = eb.ticket_availability?.maximum_ticket_price?.major_value;
      const priceMin = minPriceRaw != null ? parseFloat(minPriceRaw) || null : null;
      const priceMax = maxPriceRaw != null ? parseFloat(maxPriceRaw) || null : null;
      const currency =
        eb.ticket_availability?.minimum_ticket_price?.currency ??
        eb.ticket_availability?.maximum_ticket_price?.currency ??
        undefined;

      rawEvents.push({
        eb,
        insert: {
          title: eb.name ?? "Untitled",
          description: eb.summary?.slice(0, 500) ?? null,
          start_time: startTime,
          end_time: endTime,
          category: categorizeEvent(eb.name ?? "", eb.summary ?? "", eb.is_free),
          price_min: priceMin,
          price_max: priceMax,
          ...(currency ? { currency } : {}),
          is_free: eb.is_free ?? false,
          is_sold_out: eb.ticket_availability?.is_sold_out ?? false,
          ticket_url: `https://www.eventbrite.sg/e/${eb.id}`,
          image_url: eb.image?.url ?? null,
          source: "eventbrite",
          source_id: String(eb.id),
          source_url: `https://www.eventbrite.sg/e/${eb.id}`,
          raw_date_text: `${eb.start_date ?? ""} ${eb.start_time ?? ""}`.trim() || null,
        },
      });
    }

    continuation = pagination.continuation ?? null;
    page++;

    if (!continuation || results.length === 0) break;
  }

  // Batch fetch images for events missing image_url but having image_id
  const needsImage = rawEvents.filter(({ eb, insert }) => !insert.image_url && eb.image_id);
  if (needsImage.length > 0) {
    console.log(`[eventbrite] Fetching ${needsImage.length} images...`);
    for (let i = 0; i < needsImage.length; i += 10) {
      const batch = needsImage.slice(i, i + 10);
      const results = await Promise.allSettled(batch.map(({ eb }) => fetchImageUrl(eb.image_id)));
      results.forEach((result, idx) => {
        if (result.status === "fulfilled" && result.value) {
          batch[idx].insert.image_url = result.value;
        }
      });
    }
  }

  // Per-event price enrichment: search API silently drops ticket_availability
  // even with expand requested, leaving price_min/max null on most paid
  // events. Refetch each paid event with null price via /v3/events/{id}.
  const allNeedsPrice = rawEvents.filter(
    ({ insert }) => !insert.is_free && insert.price_min == null,
  );
  if (allNeedsPrice.length > MAX_PRICE_FETCHES) {
    console.warn(
      `[eventbrite] ${allNeedsPrice.length} paid events need price enrichment but cap is ${MAX_PRICE_FETCHES}; ${allNeedsPrice.length - MAX_PRICE_FETCHES} will be left null`,
    );
  }
  const needsPrice = allNeedsPrice.slice(0, MAX_PRICE_FETCHES);
  if (needsPrice.length > 0) {
    console.log(`[eventbrite] Enriching prices for ${needsPrice.length} paid events...`);
    for (let i = 0; i < needsPrice.length; i += PRICE_FETCH_BATCH) {
      const batch = needsPrice.slice(i, i + PRICE_FETCH_BATCH);
      const results = await Promise.allSettled(
        batch.map(({ eb }) => fetchEventbritePrice(String(eb.id))),
      );
      results.forEach((result, idx) => {
        if (result.status === "fulfilled" && result.value) {
          const v = result.value;
          if (v.isFree) {
            // Per-event API canonical answer overrides search-API miss.
            batch[idx].insert.is_free = true;
            batch[idx].insert.price_min = null;
            batch[idx].insert.price_max = null;
          } else {
            batch[idx].insert.price_min = v.min;
            batch[idx].insert.price_max = v.max;
            batch[idx].insert.currency = v.currency;
          }
        }
      });
    }
  }

  const allEvents = rawEvents.map(({ insert }) => insert);

  // ── Description-based enrichment ────────────────────────────────────────────
  // For two types of events that need richer date/time context:
  //   1. Midnight start time — API provided no specific time; description may have it
  //   2. Multi-day span (>2 days) with recurring title keywords — description has
  //      the actual weekly/daily schedule (e.g. "every Tuesday and Friday, 12:30–1pm")
  const RECURRING_PATTERN =
    /every|weekly|tuesday|wednesday|thursday|friday|saturday|sunday|monthly/i;
  const MONTH_IN_TITLE = /\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)\s+\d{4}\b/i;

  const candidates = rawEvents
    .map(({ eb, insert }, idx) => {
      const midnight = isMidnightUTC(insert.start_time);
      const daysDiff = insert.end_time
        ? (new Date(insert.end_time).getTime() - new Date(insert.start_time).getTime()) /
          (86400 * 1000)
        : 0;
      const isMultiDayRecurring =
        daysDiff > 2 &&
        (RECURRING_PATTERN.test(insert.title) ||
          MONTH_IN_TITLE.test(insert.title) ||
          RECURRING_PATTERN.test(insert.description ?? ""));
      if (!midnight && !isMultiDayRecurring) return null;
      return { idx, id: String(eb.id), reason: midnight ? "midnight" : "multi-day" };
    })
    .filter(Boolean) as { idx: number; id: string; reason: string }[];

  if (candidates.length > 0) {
    console.log(
      `[eventbrite] Fetching descriptions for ${Math.min(candidates.length, MAX_DESC_FETCHES)} events (${candidates.filter((c) => c.reason === "midnight").length} midnight, ${candidates.filter((c) => c.reason === "multi-day").length} multi-day)`,
    );

    const { callDeepSeek } = process.env.DEEPSEEK_API_KEY
      ? await import("../lib/deepseek.js")
      : { callDeepSeek: null };

    for (const { idx, id, reason } of candidates.slice(0, MAX_DESC_FETCHES)) {
      const event = allEvents[idx];
      const fullDesc = await fetchEventbriteDescription(id);
      if (!fullDesc || fullDesc.trim().length < 20) {
        // Issue #4 Strategy 2 — flag the event so DeepSeek-via-cron retries it
        // later. The description was unfetchable now but may be available at
        // 5 AM SGT.
        event.review_status = "occurrence_picked";
        continue;
      }

      // 1. Try schedule parsers first (fast, no API cost)
      const parsedSchedule = parseRecurringSchedule(fullDesc) ?? parseMultiSessionNotes(fullDesc);

      if (parsedSchedule?.start) {
        const apiDate = rawEvents[idx].eb.start_date;
        let baseDate = parsedSchedule.date ?? event.start_time.slice(0, 10);
        if (apiDate && baseDate < apiDate) {
          baseDate = apiDate; // Don't go before the series start
        }
        const newStart = `${baseDate}T${parsedSchedule.start}:00+08:00`;
        event.start_time = new Date(newStart).toISOString();
        if (parsedSchedule.end) {
          const endDate = parsedSchedule.endDate ?? baseDate;
          event.end_time = new Date(`${endDate}T${parsedSchedule.end}:00+08:00`).toISOString();
        }
        // Append description excerpt to raw_date_text for audit trail
        const excerpt = fullDesc.slice(0, 120).replace(/\s+/g, " ");
        event.raw_date_text = `${event.raw_date_text ?? ""} | desc: ${excerpt}`.trim();
        console.log(
          `[eventbrite] Parser enriched "${event.title.slice(0, 40)}" (${reason}) → ${event.start_time}`,
        );
        continue;
      }

      // 2. Fall back to DeepSeek with full description
      if (!callDeepSeek) {
        // Issue #4 Strategy 2 — DeepSeek not configured but we identified this
        // event as needing enrichment (multi-day recurring or midnight). Flag
        // so the next cron with DEEPSEEK_API_KEY set picks it up.
        event.review_status = "occurrence_picked";
        continue;
      }
      try {
        const rawText = `${event.title}. Start: ${event.start_time}, End: ${event.end_time ?? "unknown"}. ${fullDesc.slice(0, 800)}`;
        const ds = await callDeepSeek("eventbrite", rawText);
        if (ds && ds.confidence >= 80 && ds.extracted.start_date) {
          const newStart = ds.extracted.start_time
            ? `${ds.extracted.start_date}T${ds.extracted.start_time}:00+08:00`
            : event.start_time;
          event.start_time = new Date(newStart).toISOString();
          if (ds.extracted.end_time && ds.extracted.end_date) {
            event.end_time = new Date(
              `${ds.extracted.end_date}T${ds.extracted.end_time}:00+08:00`,
            ).toISOString();
          }
          event.review_status = "auto_resolved";
          event.deepseek_response = ds as unknown as Record<string, unknown>;
          const excerpt = fullDesc.slice(0, 120).replace(/\s+/g, " ");
          event.raw_date_text = `${event.raw_date_text ?? ""} | desc: ${excerpt}`.trim();
          console.log(
            `[eventbrite] DeepSeek enriched "${event.title.slice(0, 40)}" (${reason}) → ${event.start_time}`,
          );
        } else {
          // DeepSeek returned but confidence too low or missing fields — flag
          // so runValidationAndAutoFix retries with a fresh attempt.
          event.review_status = "occurrence_picked";
        }
      } catch {
        // network / timeout — flag for retry.
        event.review_status = "occurrence_picked";
      }
    }
  }

  // Generate occurrences for recurring events
  for (const event of allEvents) {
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

  const { created, updated } = await upsertEvents(allEvents);

  // Persist occurrences for recurring events
  for (const ev of allEvents) {
    const pending = ev._pendingOccurrences;
    if (pending?.length && ev.source_id) {
      const { data } = await supabase
        .from("events")
        .select("id")
        .eq("source", "eventbrite")
        .eq("source_id", ev.source_id)
        .single();
      if (data?.id) {
        await upsertOccurrences(data.id, pending);
      }
    }
  }

  return { found: allEvents.length, created, updated };
}
