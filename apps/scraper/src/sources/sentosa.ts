import { categorizeEvent } from "../lib/categorize.js";
import { upsertEvents } from "../lib/upsert.js";
import type { EventInsert } from "@sg-today/types";

const BASE_URL = "https://www.sentosa.com.sg";
const EVENTS_URL = `${BASE_URL}/en/things-to-do/events/`;
const UA =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36";

const MONTH_MAP: Record<string, number> = {
  jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5,
  jul: 6, aug: 7, sep: 8, oct: 9, nov: 10, dec: 11,
};

function parseDateString(raw: string): [string, string | null] {
  const now = new Date().toISOString();
  const normalised = raw.replace(/[–—]/g, "-").replace(/\s+/g, " ").trim();

  const rangeMatch = normalised.match(
    /(\d{1,2})\s+([A-Za-z]+?)(?:\s+(\d{4}))?\s*-\s*(\d{1,2})\s+([A-Za-z]+?)\s+(\d{4})/,
  );
  if (rangeMatch) {
    const [, sDay, sMon, sYearMaybe, eDay, eMon, eYear] = rangeMatch;
    const eYearNum = parseInt(eYear, 10);
    const sYearNum = sYearMaybe ? parseInt(sYearMaybe, 10) : eYearNum;
    const sMi = MONTH_MAP[sMon.slice(0, 3).toLowerCase()];
    const eMi = MONTH_MAP[eMon.slice(0, 3).toLowerCase()];
    if (sMi !== undefined && eMi !== undefined) {
      const start = new Date(Date.UTC(sYearNum, sMi, parseInt(sDay, 10)));
      const end = new Date(Date.UTC(eYearNum, eMi, parseInt(eDay, 10)));
      if (!isNaN(start.getTime()) && !isNaN(end.getTime())) {
        return [start.toISOString(), end.toISOString()];
      }
    }
  }

  const singleMatch = normalised.match(/(\d{1,2})\s+([A-Za-z]+?)\s+(\d{4})/);
  if (singleMatch) {
    const [, day, mon, year] = singleMatch;
    const mi = MONTH_MAP[mon.slice(0, 3).toLowerCase()];
    if (mi !== undefined) {
      const d = new Date(Date.UTC(parseInt(year, 10), mi, parseInt(day, 10)));
      if (!isNaN(d.getTime())) return [d.toISOString(), null];
    }
  }

  return [now, null];
}

function slugFromUrl(url: string, title: string): string {
  try {
    const u = new URL(url.startsWith("http") ? url : `${BASE_URL}${url}`);
    const slug = u.pathname.split("/").filter(Boolean).pop();
    if (slug) return slug.slice(0, 120);
  } catch {
    // ignore
  }
  return title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 120);
}

function resolveUrl(href: string): string {
  if (!href) return "";
  return href.startsWith("http") ? href : `${BASE_URL}${href.startsWith("/") ? "" : "/"}${href}`;
}

function findEventsInJson(obj: unknown, depth = 0): Record<string, unknown>[] {
  if (depth > 10 || obj == null || typeof obj !== "object") return [];
  if (Array.isArray(obj)) {
    const eventLike = (obj as unknown[]).filter(
      (item) =>
        item != null &&
        typeof item === "object" &&
        ("title" in (item as object) || "name" in (item as object)),
    ) as Record<string, unknown>[];
    if (eventLike.length > 0) return eventLike;
    return (obj as unknown[]).flatMap((child) => findEventsInJson(child, depth + 1));
  }
  const record = obj as Record<string, unknown>;
  for (const key of ["events", "items", "list", "data", "results", "cards", "posts"]) {
    if (Array.isArray(record[key]) && (record[key] as unknown[]).length > 0) {
      const candidates = findEventsInJson(record[key], depth + 1);
      if (candidates.length > 0) return candidates;
    }
  }
  return Object.values(record).flatMap((v) => findEventsInJson(v, depth + 1));
}

export async function scrapeSentosa(): Promise<{ found: number; created: number; updated: number }> {
  let html: string;

  try {
    const res = await fetch(EVENTS_URL, {
      headers: {
        "User-Agent": UA,
        Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
        "Accept-Language": "en-US,en;q=0.9",
      },
    });
    if (!res.ok) {
      console.warn(`[sentosa] HTTP ${res.status}`);
      return { found: 0, created: 0, updated: 0 };
    }
    html = await res.text();
  } catch (err) {
    console.error(`[sentosa] Fetch error: ${err}`);
    return { found: 0, created: 0, updated: 0 };
  }

  const inserts: EventInsert[] = [];
  const seen = new Set<string>();

  // Strategy 1: embedded __NEXT_DATA__
  const nextDataMatch = html.match(/<script[^>]+id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/i);
  if (nextDataMatch) {
    try {
      const nextData = JSON.parse(nextDataMatch[1]);
      const events = findEventsInJson(nextData);
      console.log(`[sentosa] Extracted ${events.length} event-like objects from __NEXT_DATA__`);

      for (const ev of events) {
        const title =
          (ev["title"] as string) ||
          (ev["name"] as string) ||
          (ev["eventTitle"] as string) ||
          "";
        if (!title) continue;

        const rawDate =
          (ev["date"] as string) ||
          (ev["eventDate"] as string) ||
          (ev["dateRange"] as string) ||
          (ev["startDate"] as string) ||
          "";
        const [startTime, endTime] = rawDate ? parseDateString(rawDate) : [new Date().toISOString(), null];

        const rawImage =
          (ev["image"] as string) ||
          (ev["imageUrl"] as string) ||
          (ev["img"] as string) ||
          (ev["thumbnail"] as string) ||
          "";
        const imageUrl = rawImage ? resolveUrl(rawImage) : null;

        const rawLink =
          (ev["url"] as string) ||
          (ev["link"] as string) ||
          (ev["href"] as string) ||
          (ev["slug"] as string) ||
          "";
        const sourceUrl = rawLink ? resolveUrl(rawLink) : null;

        const description =
          ((ev["description"] as string) ||
            (ev["excerpt"] as string) ||
            (ev["summary"] as string) ||
            "").slice(0, 500) || null;

        const sourceId = slugFromUrl(rawLink, title);
        if (seen.has(sourceId)) continue;
        seen.add(sourceId);

        inserts.push({
          title,
          description,
          start_time: startTime,
          end_time: endTime,
          category: categorizeEvent(title, description),
          is_free: false,
          is_sold_out: false,
          ticket_url: sourceUrl,
          image_url: imageUrl,
          source: "sentosa",
          source_id: sourceId,
          source_url: sourceUrl,
        } satisfies EventInsert);
      }
    } catch (err) {
      console.warn(`[sentosa] Failed to parse __NEXT_DATA__: ${err}`);
    }
  }

  // Strategy 2: HTML card parsing
  if (inserts.length === 0) {
    console.log("[sentosa] Falling back to HTML card parsing");

    const eventCardRegex =
      /<(?:article|div|li)[^>]*class="[^"]*(?:event|card|listing)[^"]*"[^>]*>([\s\S]*?)<\/(?:article|div|li)>/gi;
    let cardMatch: RegExpExecArray | null;

    while ((cardMatch = eventCardRegex.exec(html)) !== null) {
      const card = cardMatch[1];

      const linkMatch = card.match(/href="([^"]*\/events?\/[^"]+)"/i);
      const href = linkMatch ? linkMatch[1] : "";
      if (!href) continue;

      const titleMatch =
        card.match(/<h[1-6][^>]*>([\s\S]*?)<\/h[1-6]>/i) ||
        card.match(/alt="([^"]{3,})"/i);
      const rawTitle = titleMatch
        ? titleMatch[1].replace(/<[^>]+>/g, "").trim()
        : "";
      if (!rawTitle || rawTitle.length < 3) continue;

      const imgMatch = card.match(/<img[^>]+src="([^"]+)"/i);
      const imageUrl = imgMatch ? resolveUrl(imgMatch[1]) : null;

      const dateMatch = card.match(/\d{1,2}\s+[A-Za-z]{3,9}\s+\d{4}/);
      const [startTime, endTime] = dateMatch
        ? parseDateString(dateMatch[0])
        : [new Date().toISOString(), null];

      const descMatch = card.match(/<p[^>]*>([\s\S]*?)<\/p>/i);
      const description = descMatch
        ? descMatch[1].replace(/<[^>]+>/g, "").trim().slice(0, 500) || null
        : null;

      const sourceUrl = resolveUrl(href);
      const sourceId = slugFromUrl(href, rawTitle);
      if (seen.has(sourceId)) continue;
      seen.add(sourceId);

      inserts.push({
        title: rawTitle,
        description,
        start_time: startTime,
        end_time: endTime,
        category: categorizeEvent(rawTitle, description),
        is_free: false,
        is_sold_out: false,
        ticket_url: sourceUrl,
        image_url: imageUrl,
        source: "sentosa",
        source_id: sourceId,
        source_url: sourceUrl,
      } satisfies EventInsert);
    }
  }

  // Strategy 3: bare anchor link scan
  if (inserts.length === 0) {
    console.log("[sentosa] Falling back to anchor link scan");

    const anchorRegex = /<a[^>]+href="([^"]*\/things-to-do\/events\/[^"#?]+)"[^>]*>([\s\S]*?)<\/a>/gi;
    let aMatch: RegExpExecArray | null;

    while ((aMatch = anchorRegex.exec(html)) !== null) {
      const [, href, innerHtml] = aMatch;
      if (!href || href === EVENTS_URL) continue;

      const rawTitle = innerHtml.replace(/<[^>]+>/g, "").trim();
      if (!rawTitle || rawTitle.length < 3) continue;

      const sourceUrl = resolveUrl(href);
      const sourceId = slugFromUrl(href, rawTitle);
      if (seen.has(sourceId)) continue;
      seen.add(sourceId);

      const anchorPos = aMatch.index;
      const windowHtml = html.slice(Math.max(0, anchorPos - 200), anchorPos + 600);
      const dateMatch = windowHtml.match(/\d{1,2}\s+[A-Za-z]{3,9}\s+\d{4}/);
      const [startTime, endTime] = dateMatch
        ? parseDateString(dateMatch[0])
        : [new Date().toISOString(), null];

      const imgMatch = windowHtml.match(/<img[^>]+src="([^"]+)"/i);
      const imageUrl = imgMatch ? resolveUrl(imgMatch[1]) : null;

      inserts.push({
        title: rawTitle,
        description: null,
        start_time: startTime,
        end_time: endTime,
        category: categorizeEvent(rawTitle, null),
        is_free: false,
        is_sold_out: false,
        ticket_url: sourceUrl,
        image_url: imageUrl,
        source: "sentosa",
        source_id: sourceId,
        source_url: sourceUrl,
      } satisfies EventInsert);
    }
  }

  console.log(`[sentosa] Total events collected: ${inserts.length}`);

  if (inserts.length === 0) {
    return { found: 0, created: 0, updated: 0 };
  }

  const { created, updated } = await upsertEvents(inserts);
  return { found: inserts.length, created, updated };
}
