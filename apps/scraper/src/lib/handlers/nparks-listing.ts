/**
 * The NParks event listing (`EventList/`): its cards, the row each card describes,
 * and its page count.
 */
import type { ScraperEvent } from "@sg-today/types";
import { sgtDate } from "../dates/sgt-time.js";
import { decodeEntities } from "../fetch/html-utils.js";
import { extractNparksCostPrice } from "./nparks-price.js";
import { parseDateRange } from "./nparks.js";

export const BASE_URL = "https://www.nparks.gov.sg";

const TYPE_HEAD_MAP: Record<string, string> = {
  exhibitions: "Exhibition",
  exhibition: "Exhibition",
  "guided tours": "Guided Tour",
  "guided tour": "Guided Tour",
  performances: "Performance",
  performance: "Performance",
  workshops: "Workshop",
  workshop: "Workshop",
  festivals: "Festival",
  festival: "Festival",
  competitions: "Competition",
  competition: "Competition",
  "lectures/talks": "Lecture / Talk",
  "lecture/talk": "Lecture / Talk",
  lectures: "Lecture",
  lecture: "Lecture",
  talks: "Talk",
  talk: "Talk",
};

export function normalizeEventType(raw: string): string | null {
  const stripped = raw
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .replace(/\s+(Free|Paid|\$\S*)\s*$/i, "")
    .trim();
  if (!stripped) return null;
  const segments = stripped
    .split("|")
    .map((s) => s.trim())
    .filter(Boolean);
  if (segments.length === 0) return stripped;
  const head = segments[0].toLowerCase();
  const normalizedHead = TYPE_HEAD_MAP[head] ?? toTitleCase(segments[0]);
  const tail = segments.slice(1).map(toTitleCase);
  return [normalizedHead, ...tail].join(" | ");
}

function toTitleCase(s: string): string {
  return s.toLowerCase().replace(/(^|[\s-/])([a-z])/g, (_, sep, ch) => sep + ch.toUpperCase());
}

export function slugFromPath(href: string, title: string): string {
  const parts = href.split("/").filter(Boolean);
  const last = parts.pop();
  if (last && last.length > 2) return last.slice(0, 120);
  return title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 120);
}

/**
 * The listing's page count, from the pager's "last page" item
 * (`<li class="page-item next-last" data-pagerindex="16">` on 2026-12-20);
 * null when the page has no pager.
 */
export function parseLastPage(html: string): number | null {
  const m = /class="[^"]*\bnext-last\b[^"]*"[^>]*\bdata-pagerindex="(\d+)"/i.exec(html);
  return m ? Number(m[1]) : null;
}

/**
 * A card's title link, and the HTML around it that holds the rest of the card. All of
 * it is as the page writes it, entities included ("Coco &amp; Friends Programme").
 */
interface NparksCardLink {
  href: string;
  title: string;
  context: string;
}

export function parseEventCards(html: string): ScraperEvent[] {
  return findNparksCardLinks(html).flatMap((link) => nparksCardToEvent(link) ?? []);
}

function findNparksCardLinks(html: string): NparksCardLink[] {
  const wrapperCount = (html.match(/card-wrapper/gi) || []).length;
  const titleCount = (html.match(/event-card-title/gi) || []).length;
  console.log(
    `[nparks] HTML length: ${html.length}, wrappers: ${wrapperCount}, titles: ${titleCount}`,
  );
  // Debug: show first title match area
  const firstTitle = html.indexOf("event-card-title");
  if (firstTitle > -1) {
    console.log(`[nparks] First title context: ${html.slice(firstTitle, firstTitle + 200)}`);
  }

  // Find all event-card-title links — each represents one event

  // Check for non-ASCII quotes
  const q = html.charAt(html.indexOf("event-card-title") - 1);
  console.log(`[nparks] Quote before event-card-title: charCode=${q.charCodeAt(0)} char='${q}'`);

  // Replace curly/special quotes with straight quotes
  const cleanHtml = html
    .replace(/[\u201C\u201D\u201E\u201F\u2033\u2036]/g, '"')
    .replace(/[\u2018\u2019\u201A\u201B\u2032\u2035]/g, "'");

  // Use indexOf to find all event cards
  const links: NparksCardLink[] = [];
  let searchFrom = 0;
  while (true) {
    const idx = cleanHtml.indexOf("event-card-title", searchFrom);
    if (idx === -1) break;
    searchFrom = idx + 20;

    const start = Math.max(0, idx - 1200); // image is ~913 chars before title in NParks cards
    const end = Math.min(cleanHtml.length, idx + 500);
    const context = cleanHtml.slice(start, end);

    // Use a very loose match
    const hrefMatch = context.match(/href=.([^"'\s>]+)/);
    // From the page as it is: in `cleanHtml` a ’ or ” of the title itself is a straight
    // quote, which the loose match takes for the end of the attribute (#659).
    const titleMatch =
      html.slice(start, end).match(/title="([^"]+)"/) ?? context.match(/title=.([^"'>]+)/);
    if (hrefMatch && titleMatch && titleMatch[1].length > 3) {
      links.push({ href: hrefMatch[1], title: titleMatch[1], context });
    } else {
      console.log(`[nparks] Failed to match in context: href=${!!hrefMatch} title=${!!titleMatch}`);
      if (!hrefMatch) console.log(`[nparks] No href near: ${context.slice(0, 100)}`);
    }
  }
  console.log(`[nparks] Found ${links.length} events via indexOf`);
  return links;
}

function nparksCardToEvent(link: NparksCardLink): ScraperEvent | null {
  const wrapper = link.context;
  const href = link.href;
  const rawTitle = link.title.trim();
  const title = decodeEntities(rawTitle).trim();
  if (!title) return null;

  const sourceUrl = href.startsWith("http")
    ? href
    : `${BASE_URL}${href.startsWith("/") ? "" : "/"}${href}`;
  // From the title as the page writes it: a stored id must not change (#636).
  const sourceId = slugFromPath(href, rawTitle);

  // Image
  const imgMatch = wrapper.match(/<img[^>]+src="([^"]+)"/i);
  const rawSrc = imgMatch ? decodeEntities(imgMatch[1]) : "";
  const imageUrl = rawSrc
    ? rawSrc.startsWith("http")
      ? rawSrc
      : `${BASE_URL}${rawSrc.startsWith("/") ? "" : "/"}${rawSrc}`
    : null;

  // Event type + cost label, e.g. "EXHIBITIONS | LIMITED PERIOD", "GUIDED TOURS | RECURRING $10".
  // NParks listing cards expose this via `event-card-type-cost`. The cost text may sit
  // inside a `<p>`, a `<span>`, a nested `<div>`, or directly as the element's text node —
  // anchor on the outer element's own tag (\1 backreference) so the inner wrapping is
  // irrelevant. The strip-tags fallback below then flattens whatever HTML survives.
  const typeMatch = wrapper.match(
    /<(\w+)[^>]*class="[^"]*event-card-type-cost[^"]*"[^>]*>([\s\S]*?)<\/\1>/i,
  );
  const rawTypeCost = typeMatch ? typeMatch[2].replace(/<[^>]+>/g, " ").trim() : "";
  const eventType = typeMatch ? normalizeEventType(typeMatch[2]) : null;

  // Price — when the pill carries a $ amount (e.g. "$55.05"), preserve it
  // before normalizeEventType strips it off. Free events have no $ and
  // already get is_free=true from the existing /Free</ check below.
  const price = rawTypeCost ? extractNparksCostPrice(rawTypeCost) : null;

  // Date: event-card-particular — the element may contain date + time on separate lines:
  //   "Sat, 04 Apr 2026\n09:00AM - 10:00AM"
  const dateBlockMatch = wrapper.match(/event-card-particular[^>]*>([\s\S]*?)(?:<\/|$)/i);
  const dateBlockRaw = dateBlockMatch ? dateBlockMatch[1] : "";
  // Strip inner tags and normalise whitespace to a single string we can search
  const dateBlockText = dateBlockRaw
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();

  // Extract just the date portion (first part, before any time)
  const dateText = dateBlockText.split(/\s{2,}|\n/)[0].trim() || dateBlockText;
  // A date the parser can't read holds the row on today's SGT date until
  // applyDateAutoFix answers, at UTC midnight like the parser's dates. The
  // UTC date is yesterday at the 03:00 SGT scrape (#271).
  const [startDate, endDate] = dateText
    ? (parseDateRange(dateText, title) ?? [
        `${sgtDate(new Date().toISOString())}T00:00:00.000Z`,
        null,
      ])
    : [new Date().toISOString(), null];
  const [startTime, endTime] = resolveNparksCardTimes(dateBlockText, startDate, endDate);

  // Free
  // Audit 2026-06-21 (P2a Pattern A): NParks "Plant-A-Tree" donation cards
  // expose a "$300.00" cost pill on the listing but the event itself is
  // free to attend — the $300 is a tax-deductible donation per tree planted,
  // not an admission fee. The event-detail page tags these as "Free
  // Admission". Detect the "Donation of $X" / "$X per tree" / "$X per
  // donation" idiom in the title and force `is_free=true`; we still preserve
  // `price_min`/`price_max` from the cost pill above so the UI can render
  // the suggested donation amount ("Donate $300") if it chooses.
  const cardSaysFree = />\s*Free\s*</i.test(wrapper);
  const titleSaysDonation =
    /\bdonation of\s*\$\s*\d/i.test(title) ||
    /\$\s*\d[\d.,]*\s*per\s*(?:tree|donation|contribution)\b/i.test(title);
  const isFree = cardSaysFree || titleSaysDonation;

  return {
    title,
    description: eventType,
    start_time: startTime,
    end_time: endTime,
    is_free: isFree,
    is_sold_out: false,
    ticket_url: sourceUrl,
    image_url: imageUrl,
    source: "nparks",
    raw_date_text: dateBlockText || null,
    source_id: sourceId,
    source_url: sourceUrl,
    ...(price ? { price_min: price.min, price_max: price.max, currency: price.currency } : {}),
  } satisfies ScraperEvent;
}

/** "07:30", "PM" as "19:30". */
function to24Hour(hhmm: string, mer: string): string {
  const [hh, mm] = hhmm.split(":").map(Number);
  let h = hh;
  // Guard against 24-hour values already having PM applied (e.g., "18:00PM" → 30)
  if (h <= 12) {
    if (mer.toUpperCase() === "PM" && h !== 12) h += 12;
    if (mer.toUpperCase() === "AM" && h === 12) h = 0;
  }
  // Final clamp: NParks listings occasionally surface malformed times
  // like "30:00PM" verbatim. Postgres rejects T30:00:00, so clip to a
  // valid range. Better to pin to 23:59 than fail the entire batch.
  if (h > 23) h = 23;
  if (h < 0) h = 0;
  return `${String(h).padStart(2, "0")}:${String(mm).padStart(2, "0")}`;
}

/**
 * Put the times of a date block ("09:00AM - 06:00PM") on the card's days, which are
 * UTC midnights: the opening time on the first day, the closing time on the last.
 * A single time is the opening one. A block with no time leaves the days as they are.
 */
export function resolveNparksCardTimes(
  dateBlockText: string,
  start: string,
  end: string | null,
): [string, string | null] {
  const at = (day: string, hhmm: string, mer: string) =>
    `${new Date(day).toISOString().slice(0, 10)}T${to24Hour(hhmm, mer)}:00+08:00`;

  const range = dateBlockText.match(
    /(\d{1,2}:\d{2})\s*(AM|PM)\s*[-–]\s*(\d{1,2}:\d{2})\s*(AM|PM)/i,
  );
  if (range) {
    const [, openHHMM, openMer, closeHHMM, closeMer] = range;
    return [at(start, openHHMM, openMer), end && at(end, closeHHMM, closeMer)];
  }
  const single = dateBlockText.match(/(\d{1,2}:\d{2})\s*(AM|PM)/i);
  return [single ? at(start, single[1], single[2]) : start, end];
}
