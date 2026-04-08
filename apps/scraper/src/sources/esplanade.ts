import { categorizeEvent } from "../lib/categorize.js";
import { upsertEvents } from "../lib/upsert.js";
import { parseDateRangeString } from "../lib/date-utils.js";
import { stripHtmlTags, resolveUrl as resolveHref, slugFromUrl } from "../lib/html-utils.js";
import type { EventInsert } from "@sg-today/types";

const BASE_URL = "https://www.esplanade.com";
const WHATS_ON_URL = `${BASE_URL}/whats-on`;
const UA =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36";

function resolveUrl(href: string): string {
  return resolveHref(href, BASE_URL);
}

function slugFromHref(href: string, title: string): string {
  return slugFromUrl(resolveUrl(href), title);
}

const stripTags = stripHtmlTags;

/** Try to extract events from embedded JSON blobs (AEM sling model data, etc.) */
function extractFromJson(html: string): EventInsert[] {
  const results: EventInsert[] = [];
  const seen = new Set<string>();

  // Look for JSON objects embedded in script tags or data attributes
  const jsonScriptRegex =
    /<script[^>]+(?:type="application\/json"|data-component)[^>]*>([\s\S]*?)<\/script>/gi;
  let m: RegExpExecArray | null;

  while ((m = jsonScriptRegex.exec(html)) !== null) {
    try {
      const data = JSON.parse(m[1]);
      const evs = extractEventObjects(data);
      for (const ev of evs) {
        const title = (ev["title"] as string) || (ev["name"] as string) || "";
        if (!title || title.length < 2) continue;

        const rawDate =
          (ev["date"] as string) ||
          (ev["startDate"] as string) ||
          (ev["eventDate"] as string) ||
          (ev["performanceDate"] as string) ||
          "";
        const todayFallback = new Date();
        todayFallback.setUTCHours(0, 0, 0, 0);
        const [startTime, endTime] = rawDate
          ? parseDateRangeString(rawDate)
          : [todayFallback.toISOString(), null];

        const rawImage =
          (ev["image"] as string) ||
          (ev["imageUrl"] as string) ||
          (ev["thumbnailUrl"] as string) ||
          (ev["heroImage"] as string) ||
          "";
        const imageUrl = rawImage ? resolveUrl(rawImage) : null;

        const rawHref =
          (ev["url"] as string) ||
          (ev["link"] as string) ||
          (ev["path"] as string) ||
          (ev["href"] as string) ||
          "";
        const sourceUrl = rawHref ? resolveUrl(rawHref) : null;

        const description =
          (
            (ev["description"] as string) ||
            (ev["excerpt"] as string) ||
            (ev["subtitle"] as string) ||
            ""
          ).slice(0, 500) || null;

        const genre =
          (ev["genre"] as string) || (ev["category"] as string) || (ev["type"] as string) || "";

        const sourceId = slugFromHref(rawHref, title);
        if (seen.has(sourceId)) continue;
        seen.add(sourceId);

        results.push({
          title,
          description,
          start_time: startTime,
          end_time: endTime,
          category: categorizeEvent(`${genre} ${title}`, description),
          is_free: false,
          is_sold_out: false,
          ticket_url: sourceUrl,
          image_url: imageUrl,
          source: "esplanade",
          raw_date_text: null,
          source_id: sourceId,
          source_url: sourceUrl,
        } satisfies EventInsert);
      }
    } catch {
      // Not valid JSON or not event-like
    }
  }

  return results;
}

function extractEventObjects(obj: unknown, depth = 0): Record<string, unknown>[] {
  if (depth > 8 || obj == null || typeof obj !== "object") return [];
  if (Array.isArray(obj)) {
    const evLike = (obj as unknown[]).filter(
      (item) =>
        item != null &&
        typeof item === "object" &&
        ("title" in (item as object) || "name" in (item as object)),
    ) as Record<string, unknown>[];
    if (evLike.length > 0) return evLike;
    return (obj as unknown[]).flatMap((child) => extractEventObjects(child, depth + 1));
  }
  const record = obj as Record<string, unknown>;
  for (const key of [
    "events",
    "performances",
    "items",
    "list",
    "data",
    "results",
    "shows",
    "programmes",
  ]) {
    if (Array.isArray(record[key]) && (record[key] as unknown[]).length > 0) {
      const candidates = extractEventObjects(record[key], depth + 1);
      if (candidates.length > 0) return candidates;
    }
  }
  return Object.values(record).flatMap((v) => extractEventObjects(v, depth + 1));
}

/** Parse events from standard AEM/HTML card patterns. */
function extractFromHtml(html: string): EventInsert[] {
  const results: EventInsert[] = [];
  const seen = new Set<string>();

  // AEM-style: look for articles or divs with class containing "event" or "card" or "listing" or "programme"
  const cardRegex =
    /<(?:article|div|li)[^>]+class="[^"]*(?:event|card|listing|programme|performance|show)[^"]*"[^>]*>([\s\S]*?)(?=<(?:article|div|li)[^>]+class="[^"]*(?:event|card|listing|programme|performance|show)[^"]*"|$)/gi;
  let m: RegExpExecArray | null;

  while ((m = cardRegex.exec(html)) !== null) {
    const card = m[1];

    // Look for a link to an event detail page
    const linkMatch = card.match(
      /href="([^"]*\/(?:whats-on|events?|performances?|shows?)[^"#?]*\/[^"#?]+)"/i,
    );
    const href = linkMatch ? linkMatch[1] : "";
    if (!href) continue;

    // Extract title from heading or link text
    const headingMatch = card.match(/<h[1-6][^>]*>([\s\S]*?)<\/h[1-6]>/i);
    const linkTextMatch = card.match(
      /class="[^"]*(?:title|name|heading)[^"]*"[^>]*>([\s\S]*?)<\/[a-z]+>/i,
    );
    const altMatch = card.match(/alt="([^"]{3,})"/i);
    const rawTitle = headingMatch
      ? stripTags(headingMatch[1])
      : linkTextMatch
        ? stripTags(linkTextMatch[1])
        : altMatch
          ? altMatch[1].trim()
          : "";
    if (!rawTitle || rawTitle.length < 2) continue;

    // Image
    const imgMatch = card.match(/<img[^>]+src="([^"]+)"/i);
    const imageUrl = imgMatch ? resolveUrl(imgMatch[1]) : null;

    // Date
    const dateMatch = card.match(/\d{1,2}(?:\s*[-–]\s*\d{1,2})?\s+[A-Za-z]{3,9}\s+\d{4}/);
    const dateToday = new Date();
    dateToday.setUTCHours(0, 0, 0, 0);
    const [startTime, endTime] = dateMatch
      ? parseDateRangeString(dateMatch[0])
      : [dateToday.toISOString(), null];

    // Genre / category tag
    const tagMatch = card.match(
      /<span[^>]+class="[^"]*(?:genre|tag|category|label)[^"]*"[^>]*>([\s\S]*?)<\/span>/i,
    );
    const genre = tagMatch ? stripTags(tagMatch[1]) : "";

    // Description
    const descMatch = card.match(/<p[^>]*>([\s\S]*?)<\/p>/i);
    const description = descMatch ? stripTags(descMatch[1]).slice(0, 500) || null : null;

    const sourceUrl = resolveUrl(href);
    const sourceId = slugFromHref(href, rawTitle);
    if (seen.has(sourceId)) continue;
    seen.add(sourceId);

    results.push({
      title: rawTitle,
      description,
      start_time: startTime,
      end_time: endTime,
      category: categorizeEvent(`${genre} ${rawTitle}`, description),
      is_free: false,
      is_sold_out: false,
      ticket_url: sourceUrl,
      image_url: imageUrl,
      source: "esplanade",
      raw_date_text: null,
      source_id: sourceId,
      source_url: sourceUrl,
    } satisfies EventInsert);
  }

  return results;
}

/** Last-resort: collect all whats-on detail page links + nearby titles and dates. */
function extractFromAnchors(html: string): EventInsert[] {
  const results: EventInsert[] = [];
  const seen = new Set<string>();

  const anchorRegex =
    /<a[^>]+href="([^"]*\/(?:whats-on|performances?|shows?)[^"#?]*\/[^"#?]+)"[^>]*>([\s\S]*?)<\/a>/gi;
  let m: RegExpExecArray | null;

  while ((m = anchorRegex.exec(html)) !== null) {
    const [, href, innerHtml] = m;
    if (!href) continue;

    const rawTitle = stripTags(innerHtml);
    if (!rawTitle || rawTitle.length < 3) continue;

    const sourceUrl = resolveUrl(href);

    // Skip series, festival overview, and generic category pages
    if (
      sourceUrl.includes("/festivals-and-series/") ||
      sourceUrl.includes("/sg-culture-pass") ||
      !sourceUrl.match(/\/whats-on\/20\d{2}\/[a-z]/)
    ) {
      continue;
    }

    const sourceId = slugFromHref(href, rawTitle);
    if (seen.has(sourceId)) continue;
    seen.add(sourceId);

    const anchorPos = m.index;
    const windowHtml = html.slice(Math.max(0, anchorPos - 300), anchorPos + 800);
    const dateMatch = windowHtml.match(/\d{1,2}(?:\s*[-–]\s*\d{1,2})?\s+[A-Za-z]{3,9}\s+\d{4}/);
    if (!dateMatch) continue; // Skip events with unparseable dates
    const [startTime, endTime] = parseDateRangeString(dateMatch[0]);
    if (!startTime) continue; // Date parse failed

    const imgMatch = windowHtml.match(/<img[^>]+src="([^"]+)"/i);
    const imageUrl = imgMatch ? resolveUrl(imgMatch[1]) : null;

    results.push({
      title: rawTitle,
      description: null,
      start_time: startTime,
      end_time: endTime,
      category: categorizeEvent(rawTitle, null),
      is_free: false,
      is_sold_out: false,
      ticket_url: sourceUrl,
      image_url: imageUrl,
      source: "esplanade",
      raw_date_text: null,
      source_id: sourceId,
      source_url: sourceUrl,
    } satisfies EventInsert);
  }

  return results;
}

export async function scrapeEsplanade(): Promise<{
  found: number;
  created: number;
  updated: number;
}> {
  let html: string;

  try {
    const res = await fetch(WHATS_ON_URL, {
      headers: {
        "User-Agent": UA,
        Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
        "Accept-Language": "en-US,en;q=0.9",
      },
    });
    if (!res.ok) {
      console.warn(`[esplanade] HTTP ${res.status}`);
      return { found: 0, created: 0, updated: 0 };
    }
    html = await res.text();
  } catch (err) {
    console.error(`[esplanade] Fetch error: ${err}`);
    return { found: 0, created: 0, updated: 0 };
  }

  // Strategy 1: embedded JSON blobs (AEM sling model data)
  let inserts = extractFromJson(html);
  console.log(`[esplanade] JSON extraction: ${inserts.length} events`);

  // Strategy 2: HTML card parsing
  if (inserts.length === 0) {
    inserts = extractFromHtml(html);
    console.log(`[esplanade] HTML card extraction: ${inserts.length} events`);
  }

  // Strategy 3: bare anchor scan
  if (inserts.length === 0) {
    inserts = extractFromAnchors(html);
    console.log(`[esplanade] Anchor scan extraction: ${inserts.length} events`);
  }

  console.log(`[esplanade] Total events collected: ${inserts.length}`);

  if (inserts.length === 0) {
    return { found: 0, created: 0, updated: 0 };
  }

  const { created, updated } = await upsertEvents(inserts);
  return { found: inserts.length, created, updated };
}
