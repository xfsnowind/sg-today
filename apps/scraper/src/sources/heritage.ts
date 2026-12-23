/**
 * heritage.sg scraper — two sources sharing one origin/infrastructure:
 *
 *   scrapeHeritageMuseum() → source "heritage-museum"
 *     Ongoing museum exhibitions across NHB museum sub-sites
 *     (changichapelmuseum / reflectionsatbukitchandu / brasbasahbugis).
 *     These carry NO dates → treated as all-day exhibitions (NO_TIME_SOURCES).
 *
 *   scrapeHeritageFest() → source "heritage-fest"
 *     Singapore HeritageFest dated programmes (/sgheritagefest/programmes,
 *     paginated ?page=N). Detail JSON-LD dates are placeholders (0001-01-01);
 *     real schedule is parsed from prose by lib/handlers/heritage-fest-date.ts.
 *
 * Tech: Next.js SSR — server HTML emits all card/detail links directly, no
 * browser/JS needed. No sitemap.xml. Image host www.heritage.sg (Sitecore
 * `-/media/` handler).
 *
 * Legal: robots.txt fully open; no ToS page (only a privacy notice); no
 * anti-scraping clause. Tier 🟢 LOW. See docs/legal-compliance-audit.md.
 */
import { categorizeEvent } from "../lib/category/categorize.js";
import { upsertEvents } from "../lib/store/upsert.js";
import { persistPendingOccurrences } from "../lib/occurrences/persist-occurrences.js";
import { SGTODAY_UA } from "../lib/fetch/fetch.js";
import {
  parseHeritageFestDate,
  looksLikeHeritagePlaceholder,
} from "../lib/handlers/heritage-fest-date.js";
import type { EventInsert, ScraperEvent, OccurrenceInsert } from "@sg-today/types";
import { recordFetchFailure } from "../lib/health/fetch-failure-stats.js";

const ORIGIN = "https://www.heritage.sg";
const FETCH_TIMEOUT_MS = 15_000;
const MAX_FEST_PAGES = 20;

const BROWSER_HEADERS: Record<string, string> = {
  "User-Agent": SGTODAY_UA,
  Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
  "Accept-Language": "en-US,en;q=0.9",
};

/** Museum sub-sites with a /whats-on/exhibitions listing + their venue label. */
const MUSEUMS: Array<{ slug: string; venue: string }> = [
  { slug: "changichapelmuseum", venue: "Changi Chapel Museum" },
  { slug: "reflectionsatbukitchandu", venue: "Reflections at Bukit Chandu" },
  { slug: "brasbasahbugis", venue: "Bras Basah.Bugis" },
];

/** Normalise a Sitecore -/media URL: relative → absolute, http → https. */
export function normalizeMediaUrl(url: string | null | undefined): string | null {
  if (!url) return null;
  let u = url.trim();
  if (!u) return null;
  if (u.startsWith("http://")) u = "https://" + u.slice("http://".length);
  if (u.startsWith("/")) u = ORIGIN + u;
  return u;
}

/**
 * Fetch a heritage.sg page.
 *
 * Returning `null` on failure is kept (callers treat it as "no content"), but
 * the failure is now RECORDED rather than swallowed. heritage.sg sits behind
 * CloudFront and returns HTTP 403 to our CI egress IP while serving 200 to a
 * Singapore IP, and the previous bare `catch { return null }` made that
 * indistinguishable from an empty listing — the source reported 0 events with
 * `status: "success"` for 41 days. A parse break and an access block need
 * opposite fixes, so the digest has to be able to tell them apart.
 */
async function fetchHtml(
  url: string,
  fetchFn: typeof fetch,
  source = "heritage",
): Promise<string | null> {
  try {
    const res = await fetchFn(url, {
      headers: BROWSER_HEADERS,
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });
    if (!res.ok) {
      console.warn(`[${source}] HTTP ${res.status} for ${url}`);
      recordFetchFailure({ source, url, status: res.status });
      return null;
    }
    return await res.text();
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.warn(`[${source}] fetch error for ${url}: ${message}`);
    recordFetchFailure({ source, url, error: message });
    return null;
  }
}

// ----- Museum exhibitions --------------------------------------------------

export interface MuseumCard {
  title: string;
  detailPath: string;
  image: string | null;
  description: string | null;
}

/**
 * Parse museum exhibition cards from a /whats-on/exhibitions listing.
 * Card shape: `div.card__desc > a.title` (title + href), `div.card__image img`
 * (data-desktop|src), `p.text` (description). Attributes may be single- or
 * double-quoted (Changi vs Reflections templates differ).
 */
export function parseMuseumCards(html: string, _museum: string): MuseumCard[] {
  const cards: MuseumCard[] = [];
  // Match each <a class=title href=...>title</a> with optional trailing <p class=text>.
  const re =
    /<a\s+class=['"]title['"]\s+href=['"]([^'"]+)['"]\s*>([^<]*)<\/a>\s*(?:<p\s+class=['"]text['"]\s*>([^<]*)<\/p>)?/gi;
  // Track the most recent image seen before each anchor so cards stay paired.
  const imgRe = /<img[^>]*?(?:data-desktop|src)=['"]([^'"]+)['"][^>]*>/gi;
  const images: Array<{ index: number; url: string }> = [];
  let im: RegExpExecArray | null;
  while ((im = imgRe.exec(html))) images.push({ index: im.index, url: im[1] });

  let m: RegExpExecArray | null;
  while ((m = re.exec(html))) {
    const detailPath = m[1].trim();
    const title = m[2].trim();
    if (!detailPath.includes("/exhibitions/") || !title) continue;
    // nearest preceding image
    let image: string | null = null;
    for (let i = images.length - 1; i >= 0; i--) {
      if (images[i].index < m.index) {
        image = normalizeMediaUrl(images[i].url);
        break;
      }
    }
    cards.push({
      title,
      detailPath,
      image,
      description: m[3] ? m[3].trim() : null,
    });
  }
  return cards;
}

function slugFromPath(path: string): string {
  return path.split("/").filter(Boolean).pop() ?? path;
}

/** SGT-midnight ISO for "today" — the all-day exhibition start placeholder. */
function todaySgtMidnightIso(now: Date): string {
  // Shift to SGT, take the calendar date, anchor at 00:00:00+08:00.
  const sgt = new Date(now.getTime() + 8 * 3600 * 1000);
  const ymd = sgt.toISOString().slice(0, 10);
  return new Date(`${ymd}T00:00:00+08:00`).toISOString();
}

function museumCardToEvent(card: MuseumCard, venue: string, now: Date): EventInsert {
  const isFree = true; // NHB museum exhibitions are free admission.
  return {
    title: card.title,
    description: card.description,
    start_time: todaySgtMidnightIso(now),
    end_time: null,
    category: categorizeEvent(card.title, card.description, isFree, "heritage-museum"),
    price_min: null,
    price_max: null,
    currency: "SGD",
    is_free: isFree,
    is_sold_out: false,
    ticket_url: ORIGIN + card.detailPath,
    image_url: card.image,
    source: "heritage-museum",
    source_id: `${venue}::${slugFromPath(card.detailPath)}`,
    source_url: ORIGIN + card.detailPath,
    raw_date_text: null,
  };
}

export async function scrapeHeritageMuseum(
  fetchFn: typeof fetch = fetch,
  now: Date = new Date(),
): Promise<{ found: number; created: number; updated: number }> {
  const all: ScraperEvent[] = [];
  for (const { slug, venue } of MUSEUMS) {
    const html = await fetchHtml(
      `${ORIGIN}/${slug}/whats-on/exhibitions`,
      fetchFn,
      "heritage-museum",
    );
    if (!html) continue;
    const cards = parseMuseumCards(html, slug);
    for (const c of cards) all.push(museumCardToEvent(c, venue, now));
  }
  console.log(`[heritage-museum] Found ${all.length} exhibitions`);
  if (all.length === 0) return { found: 0, created: 0, updated: 0 };
  const { created, updated } = await upsertEvents(all);
  return { found: all.length, created, updated };
}

// ----- Festival programmes -------------------------------------------------

export interface FestCard {
  title: string;
  dateProse: string;
  description: string | null;
  detailPath: string;
}

/** Highest `?page=N` advertised by the pagination block (defaults to 1). */
export function maxFestPage(html: string): number {
  let max = 1;
  const re = /[?&]page=(\d+)/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(html))) {
    const n = Number.parseInt(m[1], 10);
    if (Number.isFinite(n) && n > max) max = n;
  }
  return max;
}

/**
 * Parse festival programme cards. Card shape: `div.card-body > h4` (title;
 * strip trailing <i> star), `p > strong` (date prose, e.g. "9, 16, 23 May •
 * 03:30pm"), `p.line-clamp-4` (description), `a.btn[href^="/sgheritagefest/
 * programmes/"]` (detail link).
 */
export function parseFestCards(html: string): FestCard[] {
  const cards: FestCard[] = [];
  // Slice each card-body from its opening tag to the next card-body (or EOF).
  // We don't rely on balanced </div></div> because the markup nests deeper
  // than a simple two-level close.
  const segments = html.split(/<div class="card-body">/i).slice(1);
  for (const body of segments) {
    const titleM = body.match(/<h4>([\s\S]*?)(?:<i[^>]*>[\s\S]*?<\/i>)?<\/h4>/i);
    const title = titleM ? titleM[1].replace(/<[^>]+>/g, "").trim() : "";
    const dateM = body.match(/<strong>([\s\S]*?)<\/strong>/i);
    const dateProse = dateM
      ? dateM[1]
          .replace(/<[^>]+>/g, "")
          .replace(/\s+/g, " ")
          .trim()
      : "";
    const descM = body.match(/<p[^>]*class="[^"]*line-clamp-4[^"]*"[^>]*>([\s\S]*?)<\/p>/i);
    const description = descM ? descM[1].replace(/<[^>]+>/g, "").trim() : null;
    const linkM = body.match(/href="(\/sgheritagefest\/programmes\/[^"]+)"/i);
    const detailPath = linkM ? linkM[1] : "";
    if (!title || !detailPath) continue;
    cards.push({ title, dateProse, description, detailPath });
  }
  return cards;
}

function festCardToEvent(card: FestCard, now: Date): ScraperEvent {
  const isFree = false;
  const ev: ScraperEvent = {
    title: card.title,
    description: card.description,
    start_time: todaySgtMidnightIso(now),
    end_time: null,
    category: categorizeEvent(card.title, card.description, isFree, "heritage-fest"),
    price_min: null,
    price_max: null,
    currency: "SGD",
    is_free: isFree,
    is_sold_out: false,
    ticket_url: ORIGIN + card.detailPath,
    image_url: null,
    source: "heritage-fest",
    source_id: slugFromPath(card.detailPath),
    source_url: ORIGIN + card.detailPath,
    raw_date_text: card.dateProse || null,
  };

  // Drive dates off the prose (JSON-LD startDate is a 0001-01-01 placeholder).
  const parsed = parseHeritageFestDate(card.dateProse, now);
  if (parsed) {
    ev.start_time = parsed.start_time;
    ev.end_time = parsed.end_time;
    ev.raw_date_text = parsed.raw_date_text;
    if (parsed.is_recurring && parsed.occurrences?.length) {
      ev.is_recurring = true;
      ev.recurrence_pattern = parsed.raw_date_text;
      ev._pendingOccurrences = parsed.occurrences as OccurrenceInsert[];
    }
  }
  // If prose was a range/unparseable, raw_date_text stays set and the generic
  // applyDateAutoFix (DeepSeek) backstop in upsertEvents takes over.
  return ev;
}

export async function scrapeHeritageFest(
  fetchFn: typeof fetch = fetch,
  now: Date = new Date(),
): Promise<{ found: number; created: number; updated: number }> {
  const base = `${ORIGIN}/sgheritagefest/programmes`;
  const firstHtml = await fetchHtml(base, fetchFn, "heritage-fest");
  if (!firstHtml) return { found: 0, created: 0, updated: 0 };

  const lastPage = Math.min(maxFestPage(firstHtml), MAX_FEST_PAGES);
  const seen = new Set<string>();
  const all: ScraperEvent[] = [];

  const ingest = (html: string) => {
    for (const card of parseFestCards(html)) {
      const id = slugFromPath(card.detailPath);
      if (seen.has(id)) continue;
      seen.add(id);
      all.push(festCardToEvent(card, now));
    }
  };
  ingest(firstHtml);
  for (let page = 2; page <= lastPage; page++) {
    const html = await fetchHtml(`${base}?page=${page}`, fetchFn, "heritage-fest");
    if (html) ingest(html);
  }

  console.log(`[heritage-fest] Found ${all.length} programmes across ${lastPage} page(s)`);
  if (all.length === 0) return { found: 0, created: 0, updated: 0 };

  // Persist occurrences for recurring events (fault-tolerant per event — H5).
  const { created, updated } = await upsertEvents(all, {
    afterWrite: (written) => persistPendingOccurrences("heritage-fest", written),
  });

  return { found: all.length, created, updated };
}

export { looksLikeHeritagePlaceholder };
