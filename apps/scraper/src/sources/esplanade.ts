/**
 * Esplanade scraper — sitemap + per-event JSON-LD pipeline.
 *
 * Esplanade's `/whats-on` listing is fully client-rendered; server HTML
 * exposes no event data. The previous implementation tried three HTML
 * extraction strategies and produced 0 events in production (audit
 * 2026-04-29). We now follow the same pattern as NatGallery:
 *
 *   1. Fetch sitemap.xml
 *   2. Filter to `/whats-on/<year>/<slug>` and
 *      `/whats-on/festivals-and-series/<festival>/<year>/<slug>` URLs whose
 *      year is current year or later
 *   3. For each URL, fetch the detail page and parse the schema.org Event
 *      JSON-LD block (which is present on every detail page)
 *   4. Convert Esplanade's US-format startDate / endDate strings to ISO
 *      ("6/25/2026 12:00:00 AM +08:00" → "2026-06-25T00:00:00.000+08:00")
 *   5. Lift the visible "Tickets from $XX" price label from body prose
 */

import { categorizeEvent } from "../lib/categorize.js";
import { politeFetch } from "../lib/fetch.js";
import { upsertEvents, upsertOccurrences } from "../lib/upsert.js";
import { parseSitemapXml } from "../lib/sitemap-parser.js";
import { extractEventJsonLd } from "../lib/jsonld-extractor.js";
import { filterEsplanadeEventUrls, parseEsplanadeDate } from "../lib/handlers/esplanade-event.js";
import { extractEsplanadePrice } from "../lib/handlers/esplanade-price.js";
import { parseOccurrenceText } from "../lib/occurrence-text-parser.js";
import { generateOccurrences, extractTimeFromISO } from "../lib/occurrence-generator.js";
import { shouldGenerateOccurrences } from "../lib/occurrence-classifier.js";
import { supabase } from "../lib/supabase.js";
import { SGTODAY_UA } from "../lib/fetch.js";
import type { ScraperEvent } from "@sg-today/types";

const BASE_URL = "https://www.esplanade.com";
const SITEMAP_URL = `${BASE_URL}/sitemap.xml`;
const FETCH_CONCURRENCY = 5;
const FETCH_TIMEOUT_MS = 15_000;
// Cap detail-page fetches per run. Sitemap holds thousands of slugs; the
// year-based filter cuts most away, but we still want a hard ceiling.
const MAX_DETAIL_FETCHES = 200;

export function slugFromUrl(url: string): string {
  if (!url) return "";
  try {
    const pathname = new URL(url).pathname;
    return pathname
      .replace(/^\/+|\/+$/g, "")
      .split("/")
      .slice(-2)
      .join("-")
      .slice(0, 120);
  } catch {
    return "";
  }
}

async function fetchText(url: string): Promise<{ text: string; finalUrl: string } | null> {
  try {
    const res = await politeFetch(url, {
      headers: { "User-Agent": SGTODAY_UA, Accept: "text/html,application/xml;q=0.9" },
      redirect: "follow",
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });
    if (!res.ok) return null;
    return { text: await res.text(), finalUrl: res.url || url };
  } catch {
    return null;
  }
}

async function fetchAndExtract(url: string): Promise<ScraperEvent | null> {
  const fetched = await fetchText(url);
  if (!fetched) return null;

  const ev = extractEventJsonLd(fetched.text);
  if (!ev || !ev.name) return null;

  const startTime = parseEsplanadeDate(ev.startDate);
  if (!startTime) return null;

  const endTime = parseEsplanadeDate(ev.endDate);

  const finalUrl = fetched.finalUrl;
  const sourceId = slugFromUrl(finalUrl);
  if (!sourceId) return null;

  const title = ev.name.trim();
  const description = ev.description
    ? ev.description.trim().replace(/\r\n/g, "\n").slice(0, 500)
    : null;
  const imageUrl =
    Array.isArray(ev.image) && ev.image.length > 0 && ev.image[0].startsWith("http")
      ? ev.image[0]
      : null;
  const venueLabel =
    typeof ev.location === "object" && ev.location !== null
      ? ((ev.location as { name?: string }).name?.trim() ?? null)
      : null;
  const categoryHint = `${title} ${venueLabel ?? ""}`;

  const price = extractEsplanadePrice(fetched.text);

  // is_free signal:
  //   - explicit free-admission detection from extractEsplanadePrice (signal 4),
  //     OR
  //   - title/description prose mentions "free" / "complimentary" AND we found
  //     no paid price signal (legacy fallback for cards whose body prose is
  //     the only marker).
  const isFree =
    price?.isFree === true ||
    (price === null &&
      /\bfree\b|\bcomplimentary\b|\bno charge\b/i.test(`${title} ${description ?? ""}`));

  // Only forward numeric tier prices to the DB; the isFree=true case carries
  // 0/0 amounts which we don't want to persist as price_min/max.
  const paidPrice = price && !price.isFree ? price : null;

  return {
    title,
    description,
    start_time: startTime,
    end_time: endTime,
    category: categorizeEvent(categoryHint, description, isFree, "esplanade"),
    is_free: isFree,
    is_sold_out: false,
    ticket_url: finalUrl,
    image_url: imageUrl,
    source: "esplanade",
    raw_date_text: ev.startDate ?? null,
    source_id: sourceId,
    source_url: finalUrl,
    ...(paidPrice
      ? { price_min: paidPrice.min, price_max: paidPrice.max, currency: paidPrice.currency }
      : {}),
  };
}

async function processBatch(urls: string[]): Promise<ScraperEvent[]> {
  const results: ScraperEvent[] = [];
  for (let i = 0; i < urls.length; i += FETCH_CONCURRENCY) {
    const batch = urls.slice(i, i + FETCH_CONCURRENCY);
    const settled = await Promise.allSettled(batch.map((u) => fetchAndExtract(u)));
    for (const s of settled) {
      if (s.status === "fulfilled" && s.value) results.push(s.value);
    }
  }
  return results;
}

export async function scrapeEsplanade(): Promise<{
  found: number;
  created: number;
  updated: number;
}> {
  const sitemap = await fetchText(SITEMAP_URL);
  if (!sitemap) {
    console.warn("[esplanade] Could not fetch sitemap");
    return { found: 0, created: 0, updated: 0 };
  }

  const allUrls = parseSitemapXml(sitemap.text);
  const minYear = new Date().getUTCFullYear();
  const eventUrls = filterEsplanadeEventUrls(allUrls, minYear).slice(0, MAX_DETAIL_FETCHES);
  console.log(
    `[esplanade] Sitemap: ${allUrls.length} total URLs, ${eventUrls.length} event URLs after year>=${minYear} filter`,
  );

  if (eventUrls.length === 0) return { found: 0, created: 0, updated: 0 };

  const events = await processBatch(eventUrls);
  console.log(`[esplanade] Parsed ${events.length} events from ${eventUrls.length} pages`);

  // Dedup by source_id (in case the sitemap holds duplicates)
  const seen = new Set<string>();
  const unique = events.filter((e) => {
    if (seen.has(e.source_id)) return false;
    seen.add(e.source_id);
    return true;
  });

  if (unique.length === 0) return { found: 0, created: 0, updated: 0 };

  // Generate occurrences for events whose schedule looks recurring
  for (const event of unique) {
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
        if (occs.length > 0) event._pendingOccurrences = occs;
      }
    }
  }

  const { created, updated } = await upsertEvents(unique);

  for (const ev of unique) {
    const pending = ev._pendingOccurrences;
    if (!pending?.length || !ev.source_id) continue;
    const { data } = await supabase
      .from("events")
      .select("id")
      .eq("source", "esplanade")
      .eq("source_id", ev.source_id)
      .single();
    if (data?.id) await upsertOccurrences(data.id, pending);
  }

  return { found: unique.length, created, updated };
}
