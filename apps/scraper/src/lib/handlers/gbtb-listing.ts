/**
 * The calendar of Gardens by the Bay as its API answers it, and the row that one of its
 * events becomes. No I/O: `sources/gardens-by-the-bay.ts` reads the pages, and
 * `handlers/gbtb.ts` reads the dates.
 */
import type { ScraperEvent } from "@sg-today/types";
import { FREE_WORD_RE } from "./_price-base.js";
import { type GbtbDateResult, showsAhead } from "./gbtb.js";

export const GBTB_SITE = "https://www.gardensbythebay.com.sg";

export interface GBTBItem {
  title?: string;
  detail?: string;
  info?: string; // HTML with date, hours, location spans
  imagePath16x9?: string;
  imagePath1x1?: string;
  image?: string;
  url?: string;
  note?: string;
  categoryLabel?: string;
}

export interface GBTBResponse {
  items?: GBTBItem[];
  searchResults?: GBTBItem[];
  totalPages?: number;
  currentPageNum?: number;
  resultTotal?: number;
}

/** The date, the hours and the place of an event, without the HTML around them. */
export function gbtbInfoText(item: GBTBItem): string {
  // info format: <span class="gbb-event">Fri, 13 Mar - Wed, 15 Apr 2026</span>
  //              <span class="gbb-hours">9.00am - 9.00pm</span>
  //              <span class="gbb-location">Flower Dome</span>
  return (
    (item.info ?? "")
      .replace(/<[^>]+>/g, " ")
      // No date pattern reads a non-breaking space (#620).
      .replace(/&nbsp;|\u00a0/g, " ")
      .trim()
  );
}

/**
 * The identity of the stored row: the last part of a page path like
 * "/en/things-to-do/calendar-of-events/sakura.html", or the title without a page.
 */
export function gbtbSourceId({ url, title = "" }: GBTBItem): string {
  if (!url) {
    return title
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .slice(0, 80);
  }
  return (
    url
      .replace(/\.html$/, "")
      .split("/")
      .filter(Boolean)
      .pop() ?? url.replace(/[^a-z0-9]+/gi, "-").slice(0, 80)
  );
}

function imageUrl({ imagePath16x9, imagePath1x1, image }: GBTBItem): string | null {
  const path = imagePath16x9 || imagePath1x1;
  if (path) return `${GBTB_SITE}${path}`;
  if (!image) return null;
  return image.startsWith("http") ? image : `${GBTB_SITE}${image}`;
}

/** Shows that are free without the calendar saying so. */
const FREE_TITLE = /\b(rhapsody|hiit|borealis|sustainability|nature.*tour|autism)\b/i;

/** The row of an event of the calendar, before its price and its sessions. */
export function gbtbItemToEvent(
  item: GBTBItem & { title: string },
  times: { start: string; end: string | null } & Pick<GbtbDateResult, "weekdays">,
): ScraperEvent {
  const { title } = item;
  const description = item.note?.slice(0, 500) ?? null;
  const infoText = gbtbInfoText(item);
  const sourceUrl = item.url ? `${GBTB_SITE}${item.url}` : null;
  return {
    title,
    description,
    start_time: times.start,
    end_time: times.end,
    is_free: FREE_WORD_RE.test(`${infoText} ${description ?? ""}`) || FREE_TITLE.test(title),
    is_sold_out: false,
    ticket_url: sourceUrl,
    image_url: imageUrl(item),
    source: "gbtb",
    raw_date_text: infoText,
    source_id: gbtbSourceId(item),
    source_url: sourceUrl,
    ...(times.weekdays && showsAhead(infoText, times.weekdays, title)),
  };
}
