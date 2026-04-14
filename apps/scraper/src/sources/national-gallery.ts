import { categorizeEvent } from "../lib/categorize.js";
import { upsertEvents } from "../lib/upsert.js";
import { extractDateTime, scheduleToISO } from "../lib/date-handler.js";
import { parseDateString } from "../lib/handlers/natgallery.js";
import type { EventInsert } from "@sg-today/types";

const BASE_URL = "https://www.nationalgallery.sg";
const API_URL = `${BASE_URL}/content/nationalgallerysg/sg/en/whats-on/jcr:content/root/main/container/listing.ngs.json?category=all&page={PAGE}`;
const PAGE_SIZE = 20; // approximate — server decides actual count

interface NGSItem {
  title?: string;
  description?: string;
  date?: string;
  time?: string;
  imgUrl?: string;
  categories?: string[];
  redirectUrl?: string;
}

interface NGSResponse {
  events?: NGSItem[];
  activities?: NGSItem[];
  total?: number;
}

/** Derive a source_id slug from a URL or title. */
export function slugFromRedirectUrl(url: string, fallback: string): string {
  try {
    const pathname = new URL(url).pathname;
    const slug = pathname.split("/").filter(Boolean).pop();
    if (slug) return slug.slice(0, 120);
  } catch {
    // not a valid URL
  }
  return fallback
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 120);
}

export async function scrapeNatGallery(): Promise<{
  found: number;
  created: number;
  updated: number;
}> {
  const inserts: EventInsert[] = [];
  const seen = new Set<string>();
  let page = 1;

  while (true) {
    const url = API_URL.replace("{PAGE}", String(page));
    let data: NGSResponse;

    try {
      const res = await fetch(url, {
        headers: {
          "User-Agent":
            "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36",
          Accept: "application/json, */*",
        },
      });
      if (!res.ok) {
        console.warn(`[natgallery] HTTP ${res.status} on page ${page}`);
        break;
      }
      data = (await res.json()) as NGSResponse;
    } catch (err) {
      console.error(`[natgallery] Fetch error on page ${page}: ${err}`);
      break;
    }

    const items: NGSItem[] = [...(data.events ?? []), ...(data.activities ?? [])];
    console.log(
      `[natgallery] Page ${page}: ${items.length} items (total reported: ${data.total ?? "?"})`,
    );

    if (items.length === 0) break;

    for (const item of items) {
      if (!item.title) continue;

      const title = item.title;
      const description = item.description?.slice(0, 500) ?? null;

      if (!item.date) {
        console.warn(`[natgallery] No date for "${title}" — skipping`);
        continue;
      }

      // Try extractDateTime pipeline (DB rules → shared parsers → source handler)
      const extracted = await extractDateTime(item.date, "national-gallery");
      const fromPipeline = extracted ? scheduleToISO(extracted) : null;

      let startTime: string | null;
      let endTime: string | null;
      if (fromPipeline) {
        [startTime, endTime] = fromPipeline;
      } else {
        [startTime, endTime] = parseDateString(item.date);
      }

      if (!startTime) {
        console.warn(`[natgallery] Could not parse date "${item.date}" for "${title}" — skipping`);
        continue;
      }

      const imageUrl = item.imgUrl
        ? item.imgUrl.startsWith("http")
          ? item.imgUrl
          : `${BASE_URL}${item.imgUrl}`
        : null;

      const sourceUrl = item.redirectUrl ?? null;
      const sourceId = slugFromRedirectUrl(sourceUrl ?? "", title);

      if (seen.has(sourceId)) continue;
      seen.add(sourceId);

      // Category: prefer first element of categories array, augmented by categorizeEvent
      const categoryHint = (item.categories?.[0] ?? "") + " " + title;

      inserts.push({
        title,
        description,
        start_time: startTime,
        end_time: endTime,
        category: categorizeEvent(categoryHint, description),
        is_free: /\bfree\b|\bcomplimentary\b|\bno charge\b/i.test(`${title} ${description ?? ""}`),
        is_sold_out: false,
        ticket_url: sourceUrl,
        image_url: imageUrl,
        source: "natgallery",
        raw_date_text: item.date ?? null,
        source_id: sourceId,
        source_url: sourceUrl,
      } satisfies EventInsert);
    }

    // Stop if we fetched fewer items than a full page, or exceeded total
    const total = data.total ?? 0;
    if (items.length < PAGE_SIZE || inserts.length >= total) break;

    page++;
  }

  if (inserts.length === 0) {
    return { found: 0, created: 0, updated: 0 };
  }

  const { created, updated } = await upsertEvents(inserts);
  return { found: inserts.length, created, updated };
}
