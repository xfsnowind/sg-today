import { categorizeEvent } from "../lib/categorize.js";
import { politeFetch } from "../lib/fetch.js";
import { upsertEvents } from "../lib/upsert.js";
import { persistPendingOccurrences } from "../lib/persist-occurrences.js";
import { stripHtmlTags, resolveUrl as resolveHref, slugFromUrl } from "../lib/html-utils.js";
import { extractDateTime, scheduleToISO } from "../lib/date-handler.js";
import {
  parseDateString,
  extractKallangDate,
  extractKallangJsonLdInstant,
  needsTimeEnrichment,
} from "../lib/handlers/sportshub.js";
import { extractKallangPrice } from "../lib/handlers/sportshub-price.js";
import { parseOccurrenceText } from "../lib/occurrence-text-parser.js";
import { generateOccurrences, extractTimeFromISO } from "../lib/occurrence-generator.js";
import { shouldGenerateOccurrences } from "../lib/occurrence-classifier.js";
import { applyDateAutoFix } from "../lib/inline-autofix.js";
import { mapWithConcurrency, DEEPSEEK_CONCURRENCY } from "../lib/map-with-concurrency.js";
import { DateTime } from "luxon";
import { fromISO, SGT, sgtDateParts } from "../lib/sgt-time.js";
import { SGTODAY_UA } from "../lib/fetch.js";
import type { EventInsert, ScraperEvent } from "@sg-today/types";

const BASE_URL = "https://www.thekallang.com.sg";
const EVENTS_URL = `${BASE_URL}/events`;
const MAX_PAGES = 3;
// Cap how many detail pages we fetch per scraper run (price + time).
const MAX_DETAIL_FETCHES = 100;
const DETAIL_BATCH_SIZE = 5;

// parseDateString imported from lib/handlers/sportshub.ts

export function resolveUrl(href: string): string {
  return resolveHref(href, BASE_URL);
}

export function slugFromHref(href: string, title: string): string {
  return slugFromUrl(resolveUrl(href), title);
}

const stripTags = stripHtmlTags;

/**
 * Parse all event cards from Kallang/Sports Hub HTML.
 * Card structure:
 *   <div class="event-card col-lg-4">
 *     <div class="event-card__banner">
 *       <span class="tags__item events">Category</span>
 *       <a class="event-card__link" href="/events/slug">
 *         <img class="event-card__img" src="..." alt="...">
 *       </a>
 *     </div>
 *     <div class="event-card__body">
 *       <a class="event-card__title" href="/events/...">TITLE</a>
 *       <div class="event-card__location">Venue</div>
 *       <div class="event-card__time">date range</div>
 *       <div class="event-card__desc">Description</div>
 *     </div>
 *   </div>
 */
export function parseEventCards(html: string): EventInsert[] {
  const cards: EventInsert[] = [];

  // Match each top-level event card div (class="event-card col-lg-4" etc, NOT inner event-card__banner)
  const cardRegex =
    /<div[^>]+class="event-card col[^"]*"[^>]*>([\s\S]*?)(?=<div[^>]+class="event-card col|$)/gi;
  let m: RegExpExecArray | null;

  while ((m = cardRegex.exec(html)) !== null) {
    const card = m[1];

    // Title and link from event-card__title anchor
    const titleAnchorMatch = card.match(
      /<a[^>]+class="[^"]*event-card__title[^"]*"[^>]+href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/i,
    );
    // Fallback to event-card__link
    const linkMatch =
      titleAnchorMatch ||
      card.match(/<a[^>]+class="[^"]*event-card__link[^"]*"[^>]+href="([^"]+)"[^>]*>/i);

    const rawHref = linkMatch ? linkMatch[1] : "";
    const rawTitle = titleAnchorMatch ? stripTags(titleAnchorMatch[2]) : "";

    if (!rawTitle || rawTitle.length < 2) continue;

    // Image — find any img src in the card (usually /sites/default/files/...)
    const imgMatch = card.match(/src="(\/sites\/[^"]+)"/i) || card.match(/<img[^>]+src="([^"]+)"/i);
    const rawImg = imgMatch ? imgMatch[1] : "";
    const imageUrl = rawImg ? resolveUrl(rawImg) : null;

    // Date / time — skip events with no parseable date (don't default to today)
    const timeMatch = card.match(
      /<div[^>]+class="[^"]*event-card__time[^"]*"[^>]*>([\s\S]*?)<\/div>/i,
    );
    const rawTime = timeMatch ? stripTags(timeMatch[1]) : "";
    if (!rawTime) continue; // No date text found — skip event
    const [startTime, endTime] = parseDateString(rawTime);
    if (!startTime) continue; // Date parse failed — skip event

    // Venue / location
    const locMatch = card.match(
      /<div[^>]+class="[^"]*event-card__location[^"]*"[^>]*>([\s\S]*?)<\/div>/i,
    );
    const venue = locMatch ? stripTags(locMatch[1]) : "";

    // Description
    const descMatch = card.match(
      /<div[^>]+class="[^"]*event-card__desc[^"]*"[^>]*>([\s\S]*?)<\/div>/i,
    );
    const rawDesc = descMatch ? stripTags(descMatch[1]) : "";
    const description = rawDesc
      ? (venue ? `${rawDesc} (${venue})` : rawDesc).slice(0, 500)
      : venue || null;

    // Category tag
    const tagMatch = card.match(/<span[^>]+class="[^"]*tags__item[^"]*"[^>]*>([\s\S]*?)<\/span>/i);
    const categoryHint = tagMatch ? stripTags(tagMatch[1]) : "";

    const sourceUrl = rawHref ? resolveUrl(rawHref) : null;
    const sourceId = slugFromHref(rawHref, rawTitle);

    cards.push({
      title: rawTitle,
      description,
      start_time: startTime,
      end_time: endTime,
      category: categorizeEvent(`${categoryHint} ${rawTitle}`, description, false, "sportshub"),
      is_free: false,
      is_sold_out: false,
      ticket_url: sourceUrl,
      image_url: imageUrl,
      source: "sportshub",
      raw_date_text: rawTime || null,
      source_id: sourceId,
      source_url: sourceUrl,
    } satisfies EventInsert);
  }

  return cards;
}

export async function scrapeSportsHub(): Promise<{
  found: number;
  created: number;
  updated: number;
}> {
  const inserts: ScraperEvent[] = [];
  const seen = new Set<string>();

  for (let page = 0; page < MAX_PAGES; page++) {
    const url = page === 0 ? EVENTS_URL : `${EVENTS_URL}?page=${page}`;

    let html: string;
    try {
      const res = await politeFetch(url, {
        headers: {
          "User-Agent": SGTODAY_UA,
          Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
          "Accept-Language": "en-US,en;q=0.9",
        },
      });
      if (!res.ok) {
        console.warn(`[sportshub] HTTP ${res.status} on page ${page}`);
        break;
      }
      html = await res.text();
    } catch (err) {
      console.error(`[sportshub] Fetch error on page ${page}: ${err}`);
      break;
    }

    const cards = parseEventCards(html);
    console.log(`[sportshub] Page ${page}: ${cards.length} event cards`);

    if (cards.length === 0) break;

    for (const card of cards) {
      if (seen.has(card.source_id)) continue;
      seen.add(card.source_id);
      inserts.push(card);
    }
  }

  console.log(`[sportshub] Total events collected: ${inserts.length}`);

  if (inserts.length === 0) {
    return { found: 0, created: 0, updated: 0 };
  }

  // Try extractDateTime pipeline (DB rules → shared parsers → source handler).
  // PR 4 of inline-autofix-removal: when the pipeline returns null we hand
  // the event over to applyDateAutoFix directly. applyDateAutoFix runs
  // inline before upsertEvents (in lib/inline-autofix.ts) — DeepSeek runs
  // during the scrape, subject to throttle + scrape-session dedup, so the
  // row lands in DB with its corrected start_time/end_time on the same
  // scrape tick.
  // Events with no raw_date_text have nothing to feed DeepSeek; leave
  // review_status null.
  //
  // Run ONLY the deterministic extractDateTime pipeline here. The DeepSeek
  // `applyDateAutoFix` fallback is deferred until AFTER detail enrichment
  // (below) — for sportshub the card prose carries only a date (no clock
  // time), so feeding it to DeepSeek pre-enrichment just produced a midnight
  // answer + a midnight rule that I8 rightly rejected, while the detail-page
  // JSON-LD supplies the authoritative time anyway (audit 2026-06-23). Autofix
  // now fires only as a genuine last resort for events the detail page can't
  // resolve.
  for (const event of inserts) {
    if (!event.raw_date_text) continue;
    const extracted = await extractDateTime(event.raw_date_text, "sportshub");
    const fromPipeline = extracted ? scheduleToISO(extracted) : null;
    if (fromPipeline && extracted?.start) {
      [event.start_time, event.end_time] = [fromPipeline[0], fromPipeline[1]];
    }
  }

  // Detail-page enrichment — fetch every event with a non-null source_url.
  // Two extractions per page:
  //   1. Price (always)  — Kallang detail pages render a "Price S$NN - S$MM"
  //      panel. extractKallangPrice ignores body $ amounts (which leak the
  //      Stadium's standard non-refundable S$10 fee, audit 2026-04-29).
  //   2. Show time (only when start_time is midnight UTC, i.e. card had no
  //      time and the date pipeline left it at 00:00). Same 4-strategy logic
  //      as before.
  // `needsTime`: an event lacks a real clock time when its start_time is a
  // date-only midnight placeholder. Delegates to the exported, unit-tested
  // `needsTimeEnrichment` which recognises all three serialised midnight
  // forms — UTC-literal `…T00:00:00Z`, SGT-literal `…T00:00:00+08:00`, AND
  // the SGT-midnight-as-UTC `…T16:00:00+00:00` form that the old native-hour
  // check mis-read as a real 16:00 (audit 2026-06-22 — concerts stuck at
  // midnight despite detail JSON-LD carrying 20:00).
  const needsTime = (e: ScraperEvent): boolean => needsTimeEnrichment(e.start_time);

  // `mergeDateWithTime`: swap the date portion of `existingISO` to
  // `newDate` while preserving its clock time. There are three input
  // shapes to handle, mirroring the pre-Luxon implementation:
  //   1. null existingISO → `newDate` at UTC midnight (`Z` suffix).
  //   2. SGT-midnight literal (`…T00:00:00+08:00`, set by applyDateAutoFix)
  //      → preserve the `+08:00` shape so the SGT-midnight sentinel
  //      identity propagates (used by needsTime/sgtDateComponents).
  //   3. Anything else → carry the existing native-zone clock time onto
  //      `newDate`, output in the same `Z` shape as before.
  const mergeDateWithTime = (existingISO: string | null, newDate: string): string => {
    if (!existingISO) {
      return `${newDate}T00:00:00.000Z`;
    }
    const native = fromISO(existingISO);
    // SGT-midnight literal preservation — matches the pre-Luxon regex.
    if (
      native.zone.name === SGT &&
      native.hour === 0 &&
      native.minute === 0 &&
      native.second === 0
    ) {
      return `${newDate}T00:00:00+08:00`;
    }
    // Carry the existing native-zone clock time onto the new date.
    // .toUTC() then emits the same `Z` shape as the pre-Luxon path.
    const merged = native.set({
      year: parseInt(newDate.slice(0, 4), 10),
      month: parseInt(newDate.slice(5, 7), 10),
      day: parseInt(newDate.slice(8, 10), 10),
    });
    return merged.toUTC().toISO()!;
  };

  // Extract SGT calendar date components from an event.start_time. The
  // previous implementation maintained two branches (regex-match the
  // `+08:00` literal vs. Intl.DateTimeFormat for everything else) because
  // a naive `getUTCDate()` shifts the day back when the input is an
  // SGT-midnight literal (P0a follow-up, audit 2026-06-21). Luxon eats
  // both forms via `setZone(SGT)` — one path, one bug class eliminated
  // by construction.
  const sgtDateComponents = (iso: string): { yyyy: string; mm: string; dd: string } => {
    return sgtDateParts(fromISO(iso));
  };

  const toEnrich = inserts.filter((e) => e.source_url != null).slice(0, MAX_DETAIL_FETCHES);

  if (toEnrich.length > 0) {
    console.log(`[sportshub] Fetching detail pages for ${toEnrich.length} events...`);
    for (let i = 0; i < toEnrich.length; i += DETAIL_BATCH_SIZE) {
      const batch = toEnrich.slice(i, i + DETAIL_BATCH_SIZE);
      await Promise.allSettled(
        batch.map(async (event) => {
          if (!event.source_url) return;
          try {
            const res = await politeFetch(event.source_url, {
              headers: { "User-Agent": SGTODAY_UA },
            });
            if (!res.ok) return;
            const html = await res.text();

            // 1. Date enrichment (always). The card date sometimes drifts
            //    from the actual schedule (audit 2026-05-01: Dragon Boat
            //    Sprint off by 1 day, PGL Major off by 3 days). When the
            //    detail page provides clear evidence (JSON-LD or labelled
            //    "Date:" prose) and the date differs from the card by at
            //    least 1 day, replace it. Time component of start_time is
            //    preserved so subsequent time enrichment still has a valid
            //    base.
            const detailDate = extractKallangDate(html);
            if (detailDate) {
              // Compare day-level dates between the listing card and the
              // detail page. The card may be an SGT-offset literal at
              // midnight, in which case the previous `getUTCDate()` path
              // shifted to the previous calendar day; Luxon's `setZone`
              // keeps the comparison in SGT regardless.
              const cardSgt = fromISO(event.start_time).setZone(SGT).startOf("day");
              const detailSgt = DateTime.fromISO(detailDate.start, { zone: SGT }).startOf("day");
              const dayDiff = Math.abs(detailSgt.diff(cardSgt, "days").days);
              if (dayDiff >= 1) {
                event.start_time = mergeDateWithTime(event.start_time, detailDate.start);
                event.end_time = detailDate.end
                  ? mergeDateWithTime(event.end_time ?? event.start_time, detailDate.end)
                  : null;
                console.log(
                  `[sportshub] Date corrected for "${event.title?.slice(0, 40)}" → ${event.start_time}`,
                );
              }
            }

            // 2. Price extraction (always).
            const price = extractKallangPrice(html);
            if (price) {
              event.price_min = price.min;
              event.price_max = price.max;
              event.currency = price.currency;
            }

            // 3. Time enrichment (only when start_time has no time component).
            if (!needsTime(event)) return;

            // Strategy -1: JSON-LD startDate (full ISO instant). Coh CMS
            // always emits a structured Event/MusicEvent/SportsEvent node
            // with the canonical schedule; the visible "Event time:" label
            // is editor-typed and occasionally drifts (G.E.M. audit
            // 2026-05-21 — JSON-LD said 20:00, page label said 19:30, real
            // ticket schedule was 20:00). Prefer JSON-LD when it provides
            // a time component; fall through to prose strategies otherwise.
            const jsonLdInstant = extractKallangJsonLdInstant(html);
            if (jsonLdInstant) {
              event.start_time = jsonLdInstant.start;
              if (jsonLdInstant.end) event.end_time = jsonLdInstant.end;
              console.log(
                `[sportshub] Enriched from JSON-LD "${event.title?.slice(0, 40)}" → ${event.start_time}`,
              );
              return;
            }

            const text = html.replace(/<[^>]+>/g, " ");

            // Strategy 0: "Event Time: XPM" or "Show Time: XPM"
            const eventTimeMatch = text.match(
              /(?:event|show)\s+time[:\s]+(\d{1,2}(?:[.:]\d{2})?)\s*(AM|PM)/i,
            );
            if (eventTimeMatch) {
              let h = parseInt(eventTimeMatch[1], 10);
              const minMatch = eventTimeMatch[1].match(/[.:](\d{2})/);
              const min = minMatch ? parseInt(minMatch[1], 10) : 0;
              const pm = eventTimeMatch[2].toUpperCase() === "PM";
              if (pm && h !== 12) h += 12;
              if (!pm && h === 12) h = 0;
              if (h <= 23 && min <= 59) {
                const { yyyy, mm, dd } = sgtDateComponents(event.start_time);
                event.start_time = `${yyyy}-${mm}-${dd}T${String(h).padStart(2, "0")}:${String(min).padStart(2, "0")}:00+08:00`;
                console.log(
                  `[sportshub] Enriched "${event.title?.slice(0, 40)}" → ${event.start_time}`,
                );
                return;
              }
            }

            // Strategy 1: Look for "DOORS OPEN TIME" section — the SECOND time after it is show time
            // TODO: Known issue — when a detail page lists multiple shows (e.g. Xinyao concerts),
            // Strategy 1 picks up the first show's time and applies it to all events. Fixing this
            // requires matching the specific event title within the detail page's show listing.
            const doorSection = text.match(/DOORS?\s+OPEN\s+TIME[\s\S]{0,200}/i);
            if (doorSection) {
              const times = doorSection[0].match(/(\d{1,2}(?:[.:]\d{2})?)\s*(AM|PM)/gi);
              // Second time is typically the show start (first is doors)
              const showTime = times && times.length >= 2 ? times[1] : times?.[0];
              if (showTime) {
                const m = showTime.match(/(\d{1,2})(?:[.:](\d{2}))?\s*(AM|PM)/i);
                if (m) {
                  let h = parseInt(m[1], 10);
                  const min = m[2] ? parseInt(m[2], 10) : 0;
                  const pm = m[3]?.toUpperCase() === "PM";
                  if (pm && h !== 12) h += 12;
                  if (!pm && h === 12) h = 0;
                  if (h > 23 || min > 59) return; // invalid time, skip
                  const { yyyy, mm, dd } = sgtDateComponents(event.start_time);
                  event.start_time = `${yyyy}-${mm}-${dd}T${String(h).padStart(2, "0")}:${String(min).padStart(2, "0")}:00+08:00`;
                  console.log(
                    `[sportshub] Enriched "${event.title?.slice(0, 40)}" → ${event.start_time}`,
                  );
                  return;
                }
              }
            }

            // Strategy 2: Look for daily operating hours like "11:00AM - 10:00PM"
            const hoursMatch = text.match(
              /(\d{1,2}(?:[.:]\d{2})?)\s*(AM|PM)\s*[-–]\s*(\d{1,2}(?:[.:]\d{2})?)\s*(AM|PM)/i,
            );
            if (hoursMatch) {
              const parseHM = (raw: string, mer: string) => {
                const parts = raw.split(/[.:]/);
                let h = parseInt(parts[0], 10);
                const min = parts[1] ? parseInt(parts[1], 10) : 0;
                if (mer.toUpperCase() === "PM" && h !== 12) h += 12;
                if (mer.toUpperCase() === "AM" && h === 12) h = 0;
                return { h, min };
              };
              const open = parseHM(hoursMatch[1], hoursMatch[2]);
              const close = parseHM(hoursMatch[3], hoursMatch[4]);
              if (open.h <= 23 && close.h <= 23) {
                const { yyyy, mm, dd } = sgtDateComponents(event.start_time);
                event.start_time = `${yyyy}-${mm}-${dd}T${String(open.h).padStart(2, "0")}:${String(open.min).padStart(2, "0")}:00+08:00`;
                // Set end_time = series end date + daily closing time
                if (event.end_time) {
                  const { yyyy: eYyyy, mm: eMm, dd: eDd } = sgtDateComponents(event.end_time);
                  event.end_time = `${eYyyy}-${eMm}-${eDd}T${String(close.h).padStart(2, "0")}:${String(close.min).padStart(2, "0")}:00+08:00`;
                }
                console.log(
                  `[sportshub] Enriched "${event.title?.slice(0, 40)}" → ${event.start_time}`,
                );
                return;
              }
            }

            // Strategy 3: Look for "at Xpm" in event description
            const descMatch = text.match(
              /(?:held|scheduled|happening)\s+(?:at|on)\s+\w[^.]*?at\s+(\d{1,2}(?:[.:]\d{2})?)\s*(am|pm)/i,
            );
            if (descMatch) {
              let h = parseInt(descMatch[1], 10);
              const pm = descMatch[2].toLowerCase() === "pm";
              if (pm && h !== 12) h += 12;
              if (!pm && h === 12) h = 0;
              const { yyyy, mm, dd } = sgtDateComponents(event.start_time);
              event.start_time = `${yyyy}-${mm}-${dd}T${String(h).padStart(2, "0")}:00:00+08:00`;
              console.log(
                `[sportshub] Enriched "${event.title?.slice(0, 40)}" → ${event.start_time}`,
              );
            }
          } catch {
            // ignore individual fetch failures
          }
        }),
      );
    }
  }

  // Deferred DeepSeek fallback (audit 2026-06-23). Detail enrichment above is
  // the authoritative time source for sportshub; only events it could NOT
  // resolve — still at a date-only midnight placeholder — fall through to
  // applyDateAutoFix. This is what keeps the daily digest free of midnight
  // snapshots + I8 rule-rejection noise for concerts whose real time the
  // detail JSON-LD already supplied.
  // Bounded parallelism: independent per event, and a `for await` here let one
  // 5-minute DeepSeek timeout stall every remaining unresolved concert.
  const autoFixTargets = inserts.filter(
    (event) => event.raw_date_text && needsTimeEnrichment(event.start_time),
  );
  await mapWithConcurrency(autoFixTargets, DEEPSEEK_CONCURRENCY, (event) =>
    applyDateAutoFix(event, "sportshub"),
  );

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
        // Use the UTC calendar date of the event.start_time as the
        // weekday-expansion range bound (preserves the pre-Luxon behaviour
        // which sliced the UTC-ISO prefix). Luxon's fromISO + toFormat
        // makes the zone explicit so the slicing is no longer
        // implementation-dependent on the input string shape.
        const startDate =
          parsed.startDate ?? fromISO(event.start_time).toUTC().toFormat("yyyy-MM-dd");
        const endDate =
          parsed.endDate ??
          (event.end_time ? fromISO(event.end_time).toUTC().toFormat("yyyy-MM-dd") : startDate);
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

  // Persist occurrences for recurring events (fault-tolerant per event — H5).
  await persistPendingOccurrences("sportshub", inserts);

  return { found: inserts.length, created, updated };
}
