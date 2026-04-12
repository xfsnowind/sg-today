import { categorizeEvent } from "../lib/categorize.js";
import { upsertEvents } from "../lib/upsert.js";
import { parseDateFromEveId } from "../lib/handlers/zouk.js";
import type { EventInsert } from "@sg-today/types";

const EVENTS_PAGE = "https://zoukgroup.com/singapore/events/";

const BROWSER_HEADERS = {
  "User-Agent":
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36",
  Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8",
  "Accept-Language": "en-US,en;q=0.9",
};

const LINK_RE = /href="(https:\/\/zoukgroup\.com\/singapore\/[^"]+\/event\/EVE[^"]+)"/g;
const IMAGE_RE = /(https:\/\/venueeventartist\.com\/imateq\/event\/[^"'\s]+)/g;

export function parseVenue(url: string): string {
  const m = url.match(/\/singapore\/([^/]+)\/event\//);
  if (!m) return "Zouk Singapore";
  const path = m[1].toLowerCase();
  if (path === "phuture") return "Zouk Phuture";
  if (path === "capital") return "Zouk Capital";
  if (path === "zoukkl") return "Zouk KL";
  return `Zouk ${m[1].charAt(0).toUpperCase()}${m[1].slice(1)}`;
}

export function parseEventName(url: string): string {
  const m = url.match(/\/event\/EVE[^/]+\/([^/]+)\/?$/);
  if (!m) {
    const parts = url.replace(/\/$/, "").split("/");
    const slug = parts[parts.length - 1] || parts[parts.length - 2] || "Event";
    return slugToTitle(slug);
  }
  return slugToTitle(m[1]);
}

export function slugToTitle(slug: string): string {
  return slug.replace(/-/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
}

export function buildStartTime(dateStr: string): string {
  // Zouk events start at 22:00 SGT (+08:00)
  return new Date(`${dateStr}T22:00:00+08:00`).toISOString();
}

export async function scrapeZouk(): Promise<{ found: number; created: number; updated: number }> {
  let html: string;

  try {
    const res = await fetch(EVENTS_PAGE, { headers: BROWSER_HEADERS });
    if (!res.ok) {
      console.warn(`[zouk] HTTP ${res.status} — skipping`);
      return { found: 0, created: 0, updated: 0 };
    }
    html = await res.text();
  } catch (err) {
    console.error(`[zouk] Fetch error: ${err}`);
    return { found: 0, created: 0, updated: 0 };
  }

  // Extract event links
  const links: string[] = [];
  const seenLinks = new Set<string>();
  for (const m of html.matchAll(LINK_RE)) {
    const url = m[1].replace(/\/$/, ""); // normalise trailing slash
    if (!seenLinks.has(url)) {
      seenLinks.add(url);
      links.push(url);
    }
  }

  // Extract images in order of appearance
  const images: string[] = [];
  for (const m of html.matchAll(IMAGE_RE)) {
    images.push(m[1]);
  }

  console.log(`[zouk] Found ${links.length} event links, ${images.length} images`);

  if (links.length === 0) {
    return { found: 0, created: 0, updated: 0 };
  }

  const inserts: EventInsert[] = [];

  for (let i = 0; i < links.length; i++) {
    const url = links[i];
    const dateStr = parseDateFromEveId(url);
    if (!dateStr) {
      console.warn(`[zouk] Could not parse date from URL: ${url}`);
      continue;
    }

    const title = parseEventName(url);
    const venue = parseVenue(url);

    // Extract source_id from URL slug (the part after /event/EVE...)
    const slugMatch = url.match(/\/event\/(EVE[^/]+)(?:\/(.+))?$/);
    const eveId = slugMatch?.[1] ?? "";
    const namePart = slugMatch?.[2] ?? "";
    const sourceId = namePart ? `${eveId}-${namePart}` : eveId;

    const imageUrl = images[i] ?? null;

    inserts.push({
      title,
      description: `${title} at ${venue}. Doors open 10pm.`,
      start_time: buildStartTime(dateStr),
      end_time: null,
      category: categorizeEvent(title, "nightclub dj music zouk club"),
      is_free: false,
      is_sold_out: false,
      ticket_url: url,
      image_url: imageUrl,
      source: "zouk",
      raw_date_text: null,
      source_id: sourceId || eveId,
      source_url: url,
    } satisfies EventInsert);
  }

  if (inserts.length === 0) {
    return { found: 0, created: 0, updated: 0 };
  }

  const { created, updated } = await upsertEvents(inserts);
  return { found: inserts.length, created, updated };
}
