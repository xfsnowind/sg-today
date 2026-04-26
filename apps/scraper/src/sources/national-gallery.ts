/**
 * National Gallery Singapore scraper — sitemap + JSON-LD pipeline.
 *
 * Replaces the previous /content/nationalgallerysg/.../listing.ngs.json scraper
 * which hit a robots.txt-disallowed path. The new pipeline:
 *
 *   1. Fetch sitemap.xml (publicly advertised in NatGallery's robots.txt)
 *   2. Filter to /sg/en/(exhibitions|talks|workshops|festivals|guided-tours)/[slug].html
 *   3. For each URL, fetch the public HTML detail page and parse the
 *      schema.org Event JSON-LD block
 *   4. Map the structured fields directly to EventInsert
 *
 * See docs/legal-compliance-audit.md for context.
 */

import { categorizeEvent } from "../lib/categorize.js";
import { upsertEvents } from "../lib/upsert.js";
import { SGTODAY_UA } from "../lib/fetch.js";
import { parseSitemapXml, filterNatGalleryEventUrls } from "../lib/sitemap-parser.js";
import { extractEventJsonLd } from "../lib/jsonld-extractor.js";
import type { EventInsert } from "@sg-today/types";

const BASE_URL = "https://www.nationalgallery.sg";
const SITEMAP_URL = `${BASE_URL}/sitemap.xml`;
const FETCH_CONCURRENCY = 5;
const REQUEST_TIMEOUT_MS = 15_000;

/** Derive a source_id slug from the page URL. Preserves case. */
export function slugFromUrl(url: string): string {
  if (!url) return "";
  try {
    const pathname = new URL(url).pathname;
    const last = pathname.split("/").filter(Boolean).pop() ?? "";
    return last.replace(/\.html$/i, "").slice(0, 120);
  } catch {
    return "";
  }
}

async function fetchText(url: string): Promise<{ text: string; finalUrl: string } | null> {
  try {
    const res = await fetch(url, {
      headers: { "User-Agent": SGTODAY_UA, Accept: "text/html,application/xml;q=0.9" },
      redirect: "follow",
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    if (!res.ok) return null;
    return { text: await res.text(), finalUrl: res.url || url };
  } catch {
    return null;
  }
}

async function processBatch(urls: string[]): Promise<EventInsert[]> {
  const results: EventInsert[] = [];
  for (let i = 0; i < urls.length; i += FETCH_CONCURRENCY) {
    const batch = urls.slice(i, i + FETCH_CONCURRENCY);
    const settled = await Promise.allSettled(batch.map((url) => fetchAndExtract(url)));
    for (const s of settled) {
      if (s.status === "fulfilled" && s.value) results.push(s.value);
    }
  }
  return results;
}

async function fetchAndExtract(url: string): Promise<EventInsert | null> {
  const fetched = await fetchText(url);
  if (!fetched) return null;

  const ev = extractEventJsonLd(fetched.text);
  if (!ev || !ev.name || !ev.startDate || !ev.endDate) return null;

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
  const venueLabel = ev.location?.name?.trim() || null;
  const categoryHint = `${title} ${venueLabel ?? ""}`;

  return {
    title,
    description,
    start_time: ev.startDate,
    end_time: ev.endDate,
    category: categorizeEvent(categoryHint, description, false, "natgallery"),
    is_free: /\bfree\b|\bcomplimentary\b|\bno charge\b/i.test(`${title} ${description ?? ""}`),
    is_sold_out: false,
    ticket_url: finalUrl,
    image_url: imageUrl,
    source: "natgallery",
    raw_date_text: ev.startDate,
    source_id: sourceId,
    source_url: finalUrl,
  } satisfies EventInsert;
}

export async function scrapeNatGallery(): Promise<{
  found: number;
  created: number;
  updated: number;
}> {
  const sitemap = await fetchText(SITEMAP_URL);
  if (!sitemap) {
    console.warn("[natgallery] Could not fetch sitemap");
    return { found: 0, created: 0, updated: 0 };
  }

  const allUrls = parseSitemapXml(sitemap.text);
  const eventUrls = filterNatGalleryEventUrls(allUrls);
  console.log(
    `[natgallery] Sitemap: ${allUrls.length} total URLs, ${eventUrls.length} event URLs after filter`,
  );

  if (eventUrls.length === 0) return { found: 0, created: 0, updated: 0 };

  const events = await processBatch(eventUrls);
  console.log(`[natgallery] Parsed ${events.length} events from ${eventUrls.length} pages`);

  // Dedup by source_id (in case sitemap contains redirect duplicates)
  const seen = new Set<string>();
  const unique = events.filter((e) => {
    if (seen.has(e.source_id)) return false;
    seen.add(e.source_id);
    return true;
  });

  if (unique.length === 0) return { found: 0, created: 0, updated: 0 };

  const { created, updated } = await upsertEvents(unique);
  return { found: unique.length, created, updated };
}
